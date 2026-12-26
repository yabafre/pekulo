import { describe, expect, mock, test } from "bun:test";
import { FOUNDER_SPOT_CAP } from "@pekulo/validators";
import { isPekuloError } from "../../common/errors";
import type { GrantRecord } from "./billing.entitlement";
import type { BillingRepository, FounderReservationRecord } from "./billing.repository";
import { createBillingService } from "./billing.service";
import type { StripeClient } from "./services/stripe-client";
import type { StripeWebhookMinimalPayload } from "./services/stripe-webhook-envelope";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function createInMemoryBillingRepo() {
  const grants = new Map<string, GrantRecord>();
  const reservations = new Map<string, FounderReservationRecord>();
  let resSeq = 0;
  let grantSeq = 0;

  const grantKey = (provider: string, extSubId: string) => `${provider}:${extSubId}`;

  function occupiedFounderUsers(now: Date): Set<string> {
    const users = new Set<string>();
    for (const g of grants.values()) {
      if (!g.isFounder) continue;
      if (
        g.status === "active" ||
        (g.status === "past_due" && g.graceUntil && g.graceUntil > now)
      ) {
        users.add(g.userId);
      }
    }
    for (const r of reservations.values()) {
      if (r.status === "reserved" && r.expiresAt > now) {
        users.add(r.userId);
      }
    }
    return users;
  }

  const repo: BillingRepository = {
    async listGrantsForUser(userId) {
      return [...grants.values()].filter((g) => g.userId === userId);
    },
    async findGrantByProviderSub(provider, externalSubscriptionId) {
      return grants.get(grantKey(provider, externalSubscriptionId)) ?? null;
    },
    async countOccupiedFounderSpots(now) {
      return occupiedFounderUsers(now).size;
    },
    async reserveFounderSpot(input) {
      // Simulate pg_advisory_xact_lock inline expiry + atomic check
      for (const r of reservations.values()) {
        if (r.status === "reserved" && r.expiresAt <= input.now) {
          r.status = "expired";
        }
      }
      const userGrants = [...grants.values()].filter((g) => g.userId === input.userId);
      const hasEffective = userGrants.some(
        (g) =>
          g.status === "active" ||
          (g.status === "past_due" && g.graceUntil !== null && g.graceUntil > input.now),
      );
      if (hasEffective) return { outcome: "already_active" };

      const existing = [...reservations.values()].find(
        (r) => r.userId === input.userId && r.status === "reserved" && r.expiresAt > input.now,
      );
      if (existing) {
        existing.expiresAt = input.expiresAt;
        existing.withdrawalWaivedAt = input.withdrawalWaivedAt;
        existing.stripeSessionId = null;
        return { outcome: "reserved", reservation: { ...existing } };
      }

      if (occupiedFounderUsers(input.now).size >= FOUNDER_SPOT_CAP) {
        return { outcome: "sold_out" };
      }

      resSeq += 1;
      const created: FounderReservationRecord = {
        id: `fndr_${resSeq}`,
        userId: input.userId,
        stripeSessionId: null,
        status: "reserved",
        withdrawalWaivedAt: input.withdrawalWaivedAt,
        expiresAt: input.expiresAt,
      };
      reservations.set(created.id, created);
      return { outcome: "reserved", reservation: { ...created } };
    },
    async attachStripeSessionToReservation(userId, reservationId, stripeSessionId) {
      const r = reservations.get(reservationId);
      if (r && r.userId === userId) r.stripeSessionId = stripeSessionId;
    },
    async releaseFounderReservation(userId, reservationId) {
      const r = reservations.get(reservationId);
      if (r && r.userId === userId && r.status === "reserved") r.status = "released";
    },
    async markFounderReservationConverted(opts) {
      for (const r of reservations.values()) {
        if (
          (opts.reservationId && r.id === opts.reservationId) ||
          (opts.stripeSessionId && r.stripeSessionId === opts.stripeSessionId)
        ) {
          r.status = "converted";
        }
      }
    },
    async markFounderReservationExpiredBySession(opts) {
      for (const r of reservations.values()) {
        if (
          r.status === "reserved" &&
          ((opts.reservationId && r.id === opts.reservationId) ||
            (opts.stripeSessionId && r.stripeSessionId === opts.stripeSessionId))
        ) {
          r.status = "expired";
        }
      }
    },
    async sweepExpiredFounderReservations(now) {
      let swept = 0;
      for (const r of reservations.values()) {
        if (r.status === "reserved" && r.expiresAt <= now) {
          r.status = "expired";
          swept += 1;
        }
      }
      return swept;
    },
    async upsertGrant(input) {
      const key = grantKey(input.provider, input.externalSubscriptionId);
      const existing = grants.get(key);
      if (existing) {
        const updated: GrantRecord = { ...existing, ...input, id: existing.id };
        grants.set(key, updated);
        return updated;
      }
      grantSeq += 1;
      const created: GrantRecord = {
        id: `subg_${grantSeq}`,
        ...input,
      };
      grants.set(key, created);
      return created;
    },
    async updateGrantCancellationForUser(input) {
      const key = grantKey("stripe", input.externalSubscriptionId);
      const existing = grants.get(key);
      if (!existing || existing.userId !== input.userId) return null;
      existing.cancelAtPeriodEnd = input.cancelAtPeriodEnd;
      if (input.currentPeriodEnd !== undefined) existing.currentPeriodEnd = input.currentPeriodEnd;
      return { ...existing };
    },
  };

  return { repo, grants, reservations };
}

function makeStripeStub(overrides: Partial<StripeClient> = {}): StripeClient {
  let seq = 0;
  return {
    isConfigured: () => true,
    createCheckoutSession: async () => {
      seq += 1;
      return { id: `cs_${seq}`, url: `https://checkout.stripe.com/c/pay/cs_${seq}` };
    },
    createBillingPortalSession: async (customerId) => ({
      url: `https://billing.stripe.com/p/session/${customerId}`,
    }),
    cancelSubscriptionAtPeriodEnd: async (subId) => ({
      id: subId,
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
    }),
    cancelSubscriptionImmediately: async () => undefined,
    ...overrides,
  };
}

describe("billing.service (story 14-4)", () => {
  test("AC-1: enforces 100-spot Founder cap atomically, releases on Stripe failure, and frees expired reservations", async () => {
    const { repo, grants } = createInMemoryBillingRepo();
    let now = new Date("2026-12-20T18:00:00.000Z");

    // Pre-fill 99 active Founder grants
    for (let i = 1; i <= 99; i += 1) {
      grants.set(`stripe:sub_f_${i}`, {
        id: `subg_f_${i}`,
        userId: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
        provider: "stripe",
        externalSubscriptionId: `sub_f_${i}`,
        externalCustomerId: `cus_f_${i}`,
        plan: "founder",
        status: "active",
        isFounder: true,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
        graceUntil: null,
        withdrawalWaivedAt: now,
        providerEventAt: now,
        lastProviderEventId: `evt_${i}`,
      });
    }

    const service = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub(),
      pastDueGraceDays: 10,
      clock: () => now,
    });

    // User A takes the 100th spot
    const resA = await service.createCheckoutSession(USER_A, "a@pekulo.app", {
      plan: "founder",
      withdrawalWaiverAccepted: true,
    });
    expect(resA.sessionId).toBe("cs_1");
    expect(resA.reservationExpiresAt).not.toBeNull();

    // User B is rejected with FOUNDER_SOLD_OUT (409)
    try {
      await service.createCheckoutSession(USER_B, "b@pekulo.app", {
        plan: "founder",
        withdrawalWaiverAccepted: true,
      });
      throw new Error("expected FOUNDER_SOLD_OUT");
    } catch (err) {
      expect(isPekuloError(err) && err.code).toBe("FOUNDER_SOLD_OUT");
    }

    // Advance clock 31 minutes -> User A's abandoned reservation expires automatically
    now = new Date(now.getTime() + 31 * 60_000);
    const resB = await service.createCheckoutSession(USER_B, "b@pekulo.app", {
      plan: "founder",
      withdrawalWaiverAccepted: true,
    });
    expect(resB.sessionId).toBe("cs_2");

    // If Stripe checkout creation throws, spot is released immediately
    now = new Date(now.getTime() + 31 * 60_000);
    const failingService = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub({
        createCheckoutSession: async () => {
          throw new Error("stripe down");
        },
      }),
      pastDueGraceDays: 10,
      clock: () => now,
    });
    await expect(
      failingService.createCheckoutSession(USER_A, "a@pekulo.app", {
        plan: "founder",
        withdrawalWaiverAccepted: true,
      }),
    ).rejects.toThrow();

    const entitlement = await service.getEntitlement(USER_B);
    expect(entitlement.founderSpotsRemaining).toBe(1);
  });

  test("AC-2: processes webhooks monotonically, honors 10-day past_due 3DS grace, and ignores stale out-of-order events", async () => {
    const { repo } = createInMemoryBillingRepo();
    let now = new Date("2026-12-20T18:00:00.000Z");
    const service = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub(),
      pastDueGraceDays: 10,
      clock: () => now,
    });

    const t0 = Math.floor(now.getTime() / 1000);
    const completed: StripeWebhookMinimalPayload = {
      eventId: "evt_1",
      eventType: "checkout.session.completed",
      eventCreatedSec: t0,
      subscriptionId: "sub_founder_1",
      customerId: "cus_a",
      checkoutSessionId: "cs_a",
      userId: USER_A,
      plan: "founder",
      isFounder: true,
      reservationId: null,
      withdrawalWaivedAt: now.toISOString(),
      stripeStatus: "active",
      cancelAtPeriodEnd: false,
      currentPeriodEndSec: t0 + 365 * 86400,
    };
    await service.handleStripeWebhookEvent(completed);

    // Payment fails at t0 + 100 -> enters past_due with 10-day grace preserving Founder status
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_2",
      eventType: "invoice.payment_failed",
      eventCreatedSec: t0 + 100,
      stripeStatus: "past_due",
    });

    const duringGrace = await service.getEntitlement(USER_A);
    expect(duringGrace.hasPlus).toBe(true);
    expect(duringGrace.isFounder).toBe(true);
    expect(duringGrace.activeGrant?.status).toBe("past_due");
    expect(duringGrace.activeGrant?.graceUntil).toBe(
      new Date((t0 + 100) * 1000 + 10 * 86_400_000).toISOString(),
    );

    // Out-of-order older checkout.session.completed (t0) MUST NOT overwrite newer past_due (t0 + 100)
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_1_replay_other_id",
      eventCreatedSec: t0,
    });
    const stillPastDue = await service.getEntitlement(USER_A);
    expect(stillPastDue.activeGrant?.status).toBe("past_due");

    // Deletion at t0 + 200 cancels the grant
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_3",
      eventType: "customer.subscription.deleted",
      eventCreatedSec: t0 + 200,
      stripeStatus: "canceled",
    });
    const afterDelete = await service.getEntitlement(USER_A);
    expect(afterDelete.hasPlus).toBe(false);

    // Stale invoice.paid from t0 + 150 MUST NOT resurrect canceled subscription
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_stale_paid",
      eventType: "invoice.paid",
      eventCreatedSec: t0 + 150,
      stripeStatus: "active",
    });
    expect((await service.getEntitlement(USER_A)).hasPlus).toBe(false);

    // Out-of-order tombstone: subscription.deleted (t0 + 500) arrives BEFORE checkout.session.completed (t0 + 400)
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_del_first",
      eventType: "customer.subscription.deleted",
      eventCreatedSec: t0 + 500,
      subscriptionId: "sub_ooo_1",
      userId: USER_B,
      stripeStatus: "canceled",
    });
    await service.handleStripeWebhookEvent({
      ...completed,
      eventId: "evt_completed_late",
      eventType: "checkout.session.completed",
      eventCreatedSec: t0 + 400,
      subscriptionId: "sub_ooo_1",
      userId: USER_B,
      stripeStatus: "active",
    });
    expect((await service.getEntitlement(USER_B)).hasPlus).toBe(false);
  });

  test("AC-3 & AC-4: Settings cancel schedules period-end cancel; FR-50 cancels immediately fail-closed", async () => {
    const { repo } = createInMemoryBillingRepo();
    const cancelPeriodEnd = mock(async (subId: string) => ({
      id: subId,
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
    }));
    const cancelImmediate = mock(async (_subId: string) => undefined);

    const service = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub({
        cancelSubscriptionAtPeriodEnd: cancelPeriodEnd,
        cancelSubscriptionImmediately: cancelImmediate,
      }),
      pastDueGraceDays: 10,
    });

    await repo.upsertGrant({
      userId: USER_A,
      provider: "stripe",
      externalSubscriptionId: "sub_live_1",
      externalCustomerId: "cus_live_1",
      plan: "founder",
      status: "active",
      isFounder: true,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
      graceUntil: null,
      withdrawalWaivedAt: new Date("2026-12-20T18:00:00.000Z"),
      providerEventAt: new Date("2026-12-20T18:00:00.000Z"),
      lastProviderEventId: "evt_seed",
    });

    // Settings 3-click cancel
    const canceled = await service.cancelSubscription(USER_A);
    expect(canceled.canceled).toBe(true);
    expect(canceled.cancelAtPeriodEnd).toBe(true);
    expect(cancelPeriodEnd).toHaveBeenCalledWith("sub_live_1");

    // Portal session
    const portal = await service.createPortalSession(USER_A);
    expect(portal.url).toContain("cus_live_1");

    // FR-50 immediate cancel for account deletion
    await service.cancelAllActiveForUser(USER_A);
    expect(cancelImmediate).toHaveBeenCalledWith("sub_live_1");

    // Free user deletion makes zero Stripe calls even when Stripe is unconfigured
    const unconfiguredCancel = mock(async () => {
      throw new Error("should not be called");
    });
    const freeService = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub({
        isConfigured: () => false,
        cancelSubscriptionImmediately: unconfiguredCancel,
      }),
      pastDueGraceDays: 10,
    });
    await expect(freeService.cancelAllActiveForUser(USER_B)).resolves.toBeUndefined();
    expect(unconfiguredCancel).not.toHaveBeenCalled();
  });

  test("Story 14-5: hasPlus fast-path honors active + in-grace past_due grants without counting Founder spots", async () => {
    const { repo } = createInMemoryBillingRepo();
    let now = new Date("2026-12-25T10:00:00.000Z");
    const countSpy = mock(async () => 0);
    repo.countOccupiedFounderSpots = countSpy;

    const service = createBillingService({
      repository: repo,
      stripeClient: makeStripeStub(),
      pastDueGraceDays: 10,
      clock: () => now,
    });

    // Free user with no grants -> false
    expect(await service.hasPlus(USER_A)).toBe(false);
    expect(countSpy).not.toHaveBeenCalled();

    // Active grant -> true
    await repo.upsertGrant({
      userId: USER_A,
      provider: "stripe",
      externalSubscriptionId: "sub_fast_1",
      externalCustomerId: "cus_fast_1",
      plan: "plus_annual",
      status: "active",
      isFounder: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date("2027-12-25T10:00:00.000Z"),
      graceUntil: null,
      withdrawalWaivedAt: new Date("2026-12-25T10:00:00.000Z"),
      providerEventAt: new Date("2026-12-25T10:00:00.000Z"),
      lastProviderEventId: "evt_fast_1",
    });
    expect(await service.hasPlus(USER_A)).toBe(true);
    expect(countSpy).not.toHaveBeenCalled();

    // Past-due within grace window -> still true
    await repo.upsertGrant({
      userId: USER_A,
      provider: "stripe",
      externalSubscriptionId: "sub_fast_1",
      externalCustomerId: "cus_fast_1",
      plan: "plus_annual",
      status: "past_due",
      isFounder: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date("2027-12-25T10:00:00.000Z"),
      graceUntil: new Date("2027-01-04T10:00:00.000Z"),
      withdrawalWaivedAt: new Date("2026-12-25T10:00:00.000Z"),
      providerEventAt: new Date("2026-12-25T12:00:00.000Z"),
      lastProviderEventId: "evt_fast_2",
    });
    expect(await service.hasPlus(USER_A)).toBe(true);

    // Past-due AFTER grace window elapses -> false
    now = new Date("2027-01-05T10:00:00.000Z");
    expect(await service.hasPlus(USER_A)).toBe(false);

    // Canceled and expired grants -> false
    await repo.upsertGrant({
      userId: USER_B,
      provider: "stripe",
      externalSubscriptionId: "sub_canceled_1",
      externalCustomerId: "cus_b_1",
      plan: "plus_monthly",
      status: "canceled",
      isFounder: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null,
      graceUntil: null,
      withdrawalWaivedAt: null,
      providerEventAt: new Date("2026-12-25T12:00:00.000Z"),
      lastProviderEventId: "evt_b_canceled",
    });
    await repo.upsertGrant({
      userId: USER_B,
      provider: "stripe",
      externalSubscriptionId: "sub_expired_1",
      externalCustomerId: "cus_b_1",
      plan: "plus_annual",
      status: "expired",
      isFounder: false,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null,
      graceUntil: null,
      withdrawalWaivedAt: null,
      providerEventAt: new Date("2026-12-25T12:00:00.000Z"),
      lastProviderEventId: "evt_b_expired",
    });
    expect(await service.hasPlus(USER_B)).toBe(false);
    expect(countSpy).not.toHaveBeenCalled();
  });
});
