// apps/api/src/modules/billing/billing.service.ts
// Story 14-4 (ADR-0021, ADR-0022). Orchestrates:
//   - Server-authoritative multi-grant entitlement reads (< 2 ms, zero Stripe calls).
//   - Stripe Checkout session creation with atomic Founder 100-spot lock + Art. L.221-28 waiver.
//   - Stripe Billing Portal session creation.
//   - Dedicated ≤ 3-click Settings cancellation (`cancel_at_period_end: true`).
//   - Monotonic Stripe webhook processing with 7–14 d `past_due` 3DS grace window.
//   - FR-50 Step 1 immediate Stripe subscription cancellation bounded within NFR-7 (< 60 s).

import {
  FOUNDER_RESERVATION_TTL_MINUTES,
  FOUNDER_SPOT_CAP,
  type BillingEntitlement,
  type CancelSubscriptionResult,
  type CreateBillingPortalSessionResult,
  type CreateCheckoutSessionInput,
  type CreateCheckoutSessionResult,
  type SubscriptionGrantStatus,
} from "@pekulo/validators";
import { hashUserId } from "../../common/security-primitives/hash-user-id";
import { deriveEntitlement, isGrantEffective, type GrantRecord } from "./billing.entitlement";
import {
  billingNotConfigured,
  billingProviderUnavailable,
  founderSoldOut,
  subscriptionAlreadyActive,
  subscriptionNotFound,
} from "./billing.errors";
import type { BillingRepository } from "./billing.repository";
import type { StripeClient } from "./services/stripe-client";
import type { StripeWebhookMinimalPayload } from "./services/stripe-webhook-envelope";

/**
 * Wall-clock ceiling for FR-50 Step 1 Stripe cancellation during account deletion.
 * Exported and summed in `settings.deletion-budget.test.ts` (NFR-7 < 60 s).
 */
export const BILLING_ERASURE_BUDGET_MS = 6_000;

export interface BillingService {
  hasPlus(userId: string): Promise<boolean>;
  getEntitlement(userId: string): Promise<BillingEntitlement>;
  createCheckoutSession(
    userId: string,
    email: string | null,
    input: CreateCheckoutSessionInput,
  ): Promise<CreateCheckoutSessionResult>;
  createPortalSession(userId: string): Promise<CreateBillingPortalSessionResult>;
  cancelSubscription(userId: string): Promise<CancelSubscriptionResult>;
  handleStripeWebhookEvent(payload: StripeWebhookMinimalPayload): Promise<void>;
  cancelAllActiveForUser(userId: string): Promise<void>;
  sweepExpiredFounderReservations(): Promise<number>;
}

function mapStripeStatusToGrantStatus(stripeStatus: string | null): SubscriptionGrantStatus | null {
  switch (stripeStatus) {
    case "active":
    case "trialing":
      return "active";
    case "past_due":
      return "past_due";
    case "canceled":
      return "canceled";
    case "unpaid":
    case "incomplete_expired":
    case "paused":
      return "expired";
    default:
      return null;
  }
}

function isStaleEvent(
  existing: GrantRecord,
  eventId: string,
  eventCreatedAt: Date,
  nextStatus: SubscriptionGrantStatus,
): boolean {
  if (existing.lastProviderEventId === eventId) return true;
  if (!existing.providerEventAt) return false;
  const existingMs = existing.providerEventAt.getTime();
  const incomingMs = eventCreatedAt.getTime();
  if (incomingMs < existingMs) return true;
  if (
    incomingMs === existingMs &&
    (existing.status === "canceled" || existing.status === "expired") &&
    nextStatus !== "active"
  ) {
    return true;
  }
  return false;
}

function parseIsoOrNull(raw: string | null): Date | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function createBillingService(deps: {
  repository: BillingRepository;
  stripeClient: StripeClient;
  pastDueGraceDays: number;
  clock?: () => Date;
  erasureBudgetMs?: number;
}): BillingService {
  const clock = deps.clock ?? (() => new Date());
  const graceMs = deps.pastDueGraceDays * 86_400_000;
  const erasureBudgetMs = deps.erasureBudgetMs ?? BILLING_ERASURE_BUDGET_MS;

  function findActiveStripeGrant(grants: readonly GrantRecord[], now: Date): GrantRecord | null {
    const stripeEffective = grants.filter(
      (g) => g.provider === "stripe" && isGrantEffective(g, now),
    );
    stripeEffective.sort((a, b) => (a.status === "active" ? -1 : b.status === "active" ? 1 : 0));
    return stripeEffective[0] ?? null;
  }

  return {
    async hasPlus(userId) {
      const now = clock();
      const grants = await deps.repository.listGrantsForUser(userId);
      return grants.some((g) => isGrantEffective(g, now));
    },

    async getEntitlement(userId) {
      const now = clock();
      const [grants, occupiedSpots] = await Promise.all([
        deps.repository.listGrantsForUser(userId),
        deps.repository.countOccupiedFounderSpots(now),
      ]);
      return deriveEntitlement(grants, now, {
        founderSpotsRemaining: Math.max(0, FOUNDER_SPOT_CAP - occupiedSpots),
        stripeConfigured: deps.stripeClient.isConfigured(),
      });
    },

    async createCheckoutSession(userId, email, input) {
      if (!deps.stripeClient.isConfigured()) {
        throw billingNotConfigured("Stripe checkout is not configured");
      }

      const now = clock();
      const existingGrants = await deps.repository.listGrantsForUser(userId);
      if (existingGrants.some((g) => isGrantEffective(g, now))) {
        throw subscriptionAlreadyActive();
      }
      const existingCustomerId =
        existingGrants.find((g) => g.provider === "stripe" && g.externalCustomerId)
          ?.externalCustomerId ?? null;

      const withdrawalWaivedAtIso = now.toISOString();

      if (input.plan === "founder") {
        const expiresAt = new Date(now.getTime() + FOUNDER_RESERVATION_TTL_MINUTES * 60_000);
        const reserved = await deps.repository.reserveFounderSpot({
          userId,
          withdrawalWaivedAt: now,
          expiresAt,
          now,
        });

        if (reserved.outcome === "already_active") throw subscriptionAlreadyActive();
        if (reserved.outcome === "sold_out") throw founderSoldOut();

        const reservation = reserved.reservation;
        try {
          const session = await deps.stripeClient.createCheckoutSession({
            userId,
            email,
            customerId: existingCustomerId,
            plan: "founder",
            withdrawalWaivedAt: withdrawalWaivedAtIso,
            reservationId: reservation.id,
            expiresAtSec: Math.floor(expiresAt.getTime() / 1000),
            idempotencyKey: `checkout-${reservation.id}-${Math.floor(now.getTime() / 1000)}`,
          });

          await deps.repository.attachStripeSessionToReservation(
            userId,
            reservation.id,
            session.id,
          );

          return {
            url: session.url,
            sessionId: session.id,
            reservationExpiresAt: expiresAt.toISOString(),
          };
        } catch (err) {
          // Immediately free the reserved spot so transient Stripe errors never leak capacity.
          await deps.repository.releaseFounderReservation(userId, reservation.id).catch(() => {});
          throw err;
        }
      }

      const session = await deps.stripeClient.createCheckoutSession({
        userId,
        email,
        customerId: existingCustomerId,
        plan: input.plan,
        withdrawalWaivedAt: withdrawalWaivedAtIso,
        idempotencyKey: `checkout-${hashUserId(userId)}-${input.plan}-${Math.floor(now.getTime() / 1000)}`,
      });

      return {
        url: session.url,
        sessionId: session.id,
        reservationExpiresAt: null,
      };
    },

    async createPortalSession(userId) {
      if (!deps.stripeClient.isConfigured()) {
        throw billingNotConfigured("Stripe billing portal is not configured");
      }

      const now = clock();
      const grants = await deps.repository.listGrantsForUser(userId);
      const activeStripe =
        findActiveStripeGrant(grants, now) ??
        grants.find((g) => g.provider === "stripe" && g.externalCustomerId !== null) ??
        null;

      if (!activeStripe?.externalCustomerId) {
        throw subscriptionNotFound();
      }

      return deps.stripeClient.createBillingPortalSession(activeStripe.externalCustomerId);
    },

    async cancelSubscription(userId) {
      if (!deps.stripeClient.isConfigured()) {
        throw billingNotConfigured("Stripe subscription cancellation is not configured");
      }

      const now = clock();
      const grants = await deps.repository.listGrantsForUser(userId);
      const activeStripe = findActiveStripeGrant(grants, now);
      if (!activeStripe) {
        throw subscriptionNotFound();
      }

      const result = await deps.stripeClient.cancelSubscriptionAtPeriodEnd(
        activeStripe.externalSubscriptionId,
      );

      const updated = await deps.repository.updateGrantCancellationForUser({
        userId,
        externalSubscriptionId: activeStripe.externalSubscriptionId,
        cancelAtPeriodEnd: result.cancelAtPeriodEnd,
        ...(result.currentPeriodEnd ? { currentPeriodEnd: result.currentPeriodEnd } : {}),
      });

      return {
        canceled: true as const,
        cancelAtPeriodEnd: updated?.cancelAtPeriodEnd ?? result.cancelAtPeriodEnd,
        currentPeriodEnd:
          (updated?.currentPeriodEnd ?? result.currentPeriodEnd)?.toISOString() ?? null,
        externalSubscriptionId: activeStripe.externalSubscriptionId,
      };
    },

    async handleStripeWebhookEvent(payload) {
      const eventCreatedAt = new Date(payload.eventCreatedSec * 1000);

      if (payload.eventType === "checkout.session.expired") {
        await deps.repository.markFounderReservationExpiredBySession({
          reservationId: payload.reservationId,
          stripeSessionId: payload.checkoutSessionId,
        });
        return;
      }

      if (!payload.subscriptionId) return;
      const subscriptionId = payload.subscriptionId;

      const existing = await deps.repository.findGrantByProviderSub("stripe", subscriptionId);

      const upsertMonotonic = async (opts: {
        status: SubscriptionGrantStatus;
        cancelAtPeriodEnd: boolean;
        graceUntil: Date | null;
      }): Promise<boolean> => {
        if (existing && isStaleEvent(existing, payload.eventId, eventCreatedAt, opts.status)) {
          return false;
        }
        const userId = existing?.userId ?? payload.userId;
        if (!userId) return false;
        const plan = payload.plan ?? existing?.plan ?? "plus_annual";
        const isFounder = payload.isFounder ?? (existing?.isFounder || plan === "founder");

        await deps.repository.upsertGrant({
          userId,
          provider: "stripe",
          externalSubscriptionId: subscriptionId,
          externalCustomerId: payload.customerId ?? existing?.externalCustomerId ?? null,
          plan,
          status: opts.status,
          isFounder,
          cancelAtPeriodEnd: opts.cancelAtPeriodEnd,
          currentPeriodEnd:
            payload.currentPeriodEndSec !== null
              ? new Date(payload.currentPeriodEndSec * 1000)
              : (existing?.currentPeriodEnd ?? null),
          graceUntil: opts.graceUntil,
          withdrawalWaivedAt:
            parseIsoOrNull(payload.withdrawalWaivedAt) ?? existing?.withdrawalWaivedAt ?? null,
          providerEventAt: eventCreatedAt,
          lastProviderEventId: payload.eventId,
        });
        return true;
      };

      const nextGraceUntil = (): Date =>
        existing?.status === "past_due" && existing.graceUntil !== null
          ? existing.graceUntil
          : new Date(eventCreatedAt.getTime() + graceMs);

      if (payload.eventType === "checkout.session.completed") {
        const applied = await upsertMonotonic({
          status: "active",
          cancelAtPeriodEnd: false,
          graceUntil: null,
        });
        if (applied) {
          await deps.repository.markFounderReservationConverted({
            reservationId: payload.reservationId,
            stripeSessionId: payload.checkoutSessionId,
          });
        }
        return;
      }

      if (payload.eventType === "invoice.payment_failed") {
        await upsertMonotonic({
          status: "past_due",
          cancelAtPeriodEnd: existing?.cancelAtPeriodEnd ?? false,
          graceUntil: nextGraceUntil(),
        });
        return;
      }

      if (payload.eventType === "invoice.paid") {
        await upsertMonotonic({
          status: "active",
          cancelAtPeriodEnd: existing?.cancelAtPeriodEnd ?? false,
          graceUntil: null,
        });
        return;
      }

      if (payload.eventType === "customer.subscription.deleted") {
        // Persists tombstone even when `!existing` so an older delayed
        // `checkout.session.completed` cannot resurrect a canceled subscription.
        await upsertMonotonic({
          status: "canceled",
          cancelAtPeriodEnd: false,
          graceUntil: null,
        });
        return;
      }

      // customer.subscription.created | customer.subscription.updated
      const nextStatus = mapStripeStatusToGrantStatus(payload.stripeStatus);
      if (!nextStatus) return;

      const applied = await upsertMonotonic({
        status: nextStatus,
        cancelAtPeriodEnd: payload.cancelAtPeriodEnd ?? existing?.cancelAtPeriodEnd ?? false,
        graceUntil: nextStatus === "past_due" ? nextGraceUntil() : null,
      });

      if (applied && nextStatus === "active" && payload.reservationId) {
        await deps.repository.markFounderReservationConverted({
          reservationId: payload.reservationId,
        });
      }
    },

    async cancelAllActiveForUser(userId) {
      const grants = await deps.repository.listGrantsForUser(userId);
      const stripeActive = grants.filter(
        (g) => g.provider === "stripe" && (g.status === "active" || g.status === "past_due"),
      );
      if (stripeActive.length === 0) return;

      if (!deps.stripeClient.isConfigured()) {
        throw billingProviderUnavailable(
          "Stripe credentials missing while attempting to cancel active subscription for deletion",
        );
      }

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(
            stripeActive.map((g) =>
              deps.stripeClient.cancelSubscriptionImmediately(g.externalSubscriptionId),
            ),
          ),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              reject(
                billingProviderUnavailable(`Stripe erasure timed out after ${erasureBudgetMs}ms`),
              );
            }, erasureBudgetMs);
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    },

    async sweepExpiredFounderReservations() {
      return deps.repository.sweepExpiredFounderReservations(clock());
    },
  };
}
