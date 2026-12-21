// apps/api/src/modules/billing/billing.repository.ts
// Story 14-4 (ADR-0021). Prisma repository for `subscription_grants` and
// `founder_reservations`.
//
// Invariants:
//   - Every user-scoped Prisma delegate call carries `where: { userId }`
//     (enforced by pekulo/no-prisma-query-without-user-id).
//   - Atomic Founder 100-spot cap uses `pg_advisory_xact_lock(1404, 100)`
//     inside a single Postgres transaction (automatically released on commit/rollback).
//   - All `create` calls flow through Prisma so the prefixed-ids extension
//     injects `subg_<base62>` and `fndr_<base62>`.

import {
  BILLING_CHECKOUT_PLANS,
  BILLING_PROVIDERS,
  FOUNDER_SPOT_CAP,
  SUBSCRIPTION_GRANT_STATUSES,
  type BillingCheckoutPlan,
  type BillingProvider,
  type FounderReservationStatus,
  type SubscriptionGrantStatus,
} from "@pekulo/validators";
import type { ExtendedPrismaClient, PrismaService } from "../../database";
import type { GrantRecord } from "./billing.entitlement";

export const FOUNDER_ADVISORY_LOCK_NS = 1404;
export const FOUNDER_ADVISORY_LOCK_KEY = 100;

export interface FounderReservationRecord {
  id: string;
  userId: string;
  stripeSessionId: string | null;
  status: FounderReservationStatus;
  withdrawalWaivedAt: Date;
  expiresAt: Date;
}

export type ReserveFounderSpotResult =
  | { outcome: "reserved"; reservation: FounderReservationRecord }
  | { outcome: "sold_out" }
  | { outcome: "already_active" };

export interface UpsertGrantInput {
  userId: string;
  provider: BillingProvider;
  externalSubscriptionId: string;
  externalCustomerId: string | null;
  plan: BillingCheckoutPlan;
  status: SubscriptionGrantStatus;
  isFounder: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
  withdrawalWaivedAt: Date | null;
  providerEventAt: Date | null;
  lastProviderEventId: string | null;
}

export interface BillingRepository {
  listGrantsForUser(userId: string): Promise<GrantRecord[]>;
  findGrantByProviderSub(
    provider: BillingProvider,
    externalSubscriptionId: string,
  ): Promise<GrantRecord | null>;
  countOccupiedFounderSpots(now: Date): Promise<number>;
  reserveFounderSpot(input: {
    userId: string;
    withdrawalWaivedAt: Date;
    expiresAt: Date;
    now: Date;
  }): Promise<ReserveFounderSpotResult>;
  attachStripeSessionToReservation(
    userId: string,
    reservationId: string,
    stripeSessionId: string,
  ): Promise<void>;
  releaseFounderReservation(userId: string, reservationId: string): Promise<void>;
  markFounderReservationConverted(opts: {
    reservationId?: string | null;
    stripeSessionId?: string | null;
  }): Promise<void>;
  markFounderReservationExpiredBySession(opts: {
    reservationId?: string | null;
    stripeSessionId?: string | null;
  }): Promise<void>;
  sweepExpiredFounderReservations(now: Date): Promise<number>;
  upsertGrant(input: UpsertGrantInput): Promise<GrantRecord>;
  updateGrantCancellationForUser(input: {
    userId: string;
    externalSubscriptionId: string;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd?: Date | null;
  }): Promise<GrantRecord | null>;
}

const PROVIDER_SET: ReadonlySet<string> = new Set(BILLING_PROVIDERS);
const PLAN_SET: ReadonlySet<string> = new Set(BILLING_CHECKOUT_PLANS);
const STATUS_SET: ReadonlySet<string> = new Set(SUBSCRIPTION_GRANT_STATUSES);

function toProvider(value: string): BillingProvider {
  return PROVIDER_SET.has(value) ? (value as BillingProvider) : "stripe";
}

function toPlan(value: string): BillingCheckoutPlan {
  return PLAN_SET.has(value) ? (value as BillingCheckoutPlan) : "plus_annual";
}

function toStatus(value: string): SubscriptionGrantStatus {
  return STATUS_SET.has(value) ? (value as SubscriptionGrantStatus) : "expired";
}

interface RawGrantRow {
  id: string;
  user_id: string;
  provider: string;
  external_subscription_id: string;
  external_customer_id: string | null;
  plan: string;
  status: string;
  is_founder: boolean;
  cancel_at_period_end: boolean;
  current_period_end: Date | null;
  grace_until: Date | null;
  withdrawal_waived_at: Date | null;
  provider_event_at: Date | null;
  last_provider_event_id: string | null;
}

function mapPrismaGrant(row: {
  id: string;
  userId: string;
  provider: string;
  externalSubscriptionId: string;
  externalCustomerId: string | null;
  plan: string;
  status: string;
  isFounder: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
  withdrawalWaivedAt: Date | null;
  providerEventAt: Date | null;
  lastProviderEventId: string | null;
}): GrantRecord {
  return {
    id: row.id,
    userId: row.userId,
    provider: toProvider(row.provider),
    externalSubscriptionId: row.externalSubscriptionId,
    externalCustomerId: row.externalCustomerId,
    plan: toPlan(row.plan),
    status: toStatus(row.status),
    isFounder: row.isFounder,
    cancelAtPeriodEnd: row.cancelAtPeriodEnd,
    currentPeriodEnd: row.currentPeriodEnd,
    graceUntil: row.graceUntil,
    withdrawalWaivedAt: row.withdrawalWaivedAt,
    providerEventAt: row.providerEventAt,
    lastProviderEventId: row.lastProviderEventId,
  };
}

function mapRawGrant(row: RawGrantRow): GrantRecord {
  return {
    id: row.id,
    userId: row.user_id,
    provider: toProvider(row.provider),
    externalSubscriptionId: row.external_subscription_id,
    externalCustomerId: row.external_customer_id,
    plan: toPlan(row.plan),
    status: toStatus(row.status),
    isFounder: row.is_founder,
    cancelAtPeriodEnd: row.cancel_at_period_end,
    currentPeriodEnd: row.current_period_end,
    graceUntil: row.grace_until,
    withdrawalWaivedAt: row.withdrawal_waived_at,
    providerEventAt: row.provider_event_at,
    lastProviderEventId: row.last_provider_event_id,
  };
}

async function queryOccupiedFounderSpots(client: ExtendedPrismaClient, now: Date): Promise<number> {
  const rows = await client.$queryRaw<Array<{ occupied: number }>>`
    SELECT COUNT(DISTINCT user_id)::int AS occupied
    FROM (
      SELECT user_id
      FROM "subscription_grants"
      WHERE is_founder = true
        AND (
          status = 'active'
          OR (status = 'past_due' AND grace_until IS NOT NULL AND grace_until > ${now})
        )
      UNION
      SELECT user_id
      FROM "founder_reservations"
      WHERE status = 'reserved'
        AND expires_at > ${now}
    ) occupied_founders
  `;
  return rows[0]?.occupied ?? 0;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === "P2002"
  );
}

export function createBillingRepository(deps: { prismaService: PrismaService }): BillingRepository {
  const client = deps.prismaService.client;

  return {
    async listGrantsForUser(userId) {
      const rows = await client.subscriptionGrant.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
      });
      return rows.map(mapPrismaGrant);
    },

    async findGrantByProviderSub(provider, externalSubscriptionId) {
      // Cross-user webhook resolution keyed strictly by (provider, external_subscription_id).
      const rows = await client.$queryRaw<RawGrantRow[]>`
        SELECT
          id,
          user_id,
          provider,
          external_subscription_id,
          external_customer_id,
          plan,
          status,
          is_founder,
          cancel_at_period_end,
          current_period_end,
          grace_until,
          withdrawal_waived_at,
          provider_event_at,
          last_provider_event_id
        FROM "subscription_grants"
        WHERE provider = ${provider}
          AND external_subscription_id = ${externalSubscriptionId}
        LIMIT 1
      `;
      return rows[0] ? mapRawGrant(rows[0]) : null;
    },

    async countOccupiedFounderSpots(now) {
      return queryOccupiedFounderSpots(client, now);
    },

    async reserveFounderSpot(input) {
      return client.$transaction(async (rawTx) => {
        const tx = rawTx as unknown as ExtendedPrismaClient;

        // Transaction-scoped advisory lock serializes concurrent Founder checkouts
        // across connections without leaving dangling locks on crash/rollback.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FOUNDER_ADVISORY_LOCK_NS}, ${FOUNDER_ADVISORY_LOCK_KEY})`;

        // Expire abandoned reservations before checking capacity.
        await tx.$executeRaw`
          UPDATE "founder_reservations"
          SET status = 'expired', updated_at = ${input.now}
          WHERE status = 'reserved' AND expires_at <= ${input.now}
        `;

        // Reject if caller already holds an active or grace-period subscription.
        const existingGrants = await tx.subscriptionGrant.findMany({
          where: { userId: input.userId },
        });
        const hasEffective = existingGrants.some(
          (g) =>
            g.status === "active" ||
            (g.status === "past_due" && g.graceUntil !== null && g.graceUntil > input.now),
        );
        if (hasEffective) {
          return { outcome: "already_active" as const };
        }

        // Reuse the user's own unexpired reservation if they retry checkout.
        const ownReserved = await tx.founderReservation.findFirst({
          where: {
            userId: input.userId,
            status: "reserved",
            expiresAt: { gt: input.now },
          },
          orderBy: { createdAt: "desc" },
        });
        if (ownReserved) {
          await tx.founderReservation.updateMany({
            where: { id: ownReserved.id, userId: input.userId },
            data: {
              expiresAt: input.expiresAt,
              withdrawalWaivedAt: input.withdrawalWaivedAt,
              stripeSessionId: null,
            },
          });
          return {
            outcome: "reserved" as const,
            reservation: {
              id: ownReserved.id,
              userId: input.userId,
              stripeSessionId: null,
              status: "reserved" as const,
              withdrawalWaivedAt: input.withdrawalWaivedAt,
              expiresAt: input.expiresAt,
            },
          };
        }

        const occupied = await queryOccupiedFounderSpots(tx, input.now);
        if (occupied >= FOUNDER_SPOT_CAP) {
          return { outcome: "sold_out" as const };
        }

        const created = await tx.founderReservation.create({
          // `id` is injected at runtime by the prefixed-ids Prisma extension ("fndr_<base62>").
          data: {
            userId: input.userId,
            status: "reserved",
            withdrawalWaivedAt: input.withdrawalWaivedAt,
            expiresAt: input.expiresAt,
          } as unknown as Parameters<typeof tx.founderReservation.create>[0]["data"],
        });

        return {
          outcome: "reserved" as const,
          reservation: {
            id: created.id,
            userId: created.userId,
            stripeSessionId: created.stripeSessionId,
            status: "reserved" as const,
            withdrawalWaivedAt: created.withdrawalWaivedAt,
            expiresAt: created.expiresAt,
          },
        };
      });
    },

    async attachStripeSessionToReservation(userId, reservationId, stripeSessionId) {
      await client.founderReservation.updateMany({
        where: { id: reservationId, userId, status: "reserved" },
        data: { stripeSessionId },
      });
    },

    async releaseFounderReservation(userId, reservationId) {
      await client.founderReservation.updateMany({
        where: { id: reservationId, userId, status: "reserved" },
        data: { status: "released" },
      });
    },

    async markFounderReservationConverted(opts) {
      const now = new Date();
      if (opts.reservationId) {
        await client.$executeRaw`
          UPDATE "founder_reservations"
          SET status = 'converted', updated_at = ${now}
          WHERE id = ${opts.reservationId} AND status = 'reserved'
        `;
      }
      if (opts.stripeSessionId) {
        await client.$executeRaw`
          UPDATE "founder_reservations"
          SET status = 'converted', updated_at = ${now}
          WHERE stripe_session_id = ${opts.stripeSessionId} AND status = 'reserved'
        `;
      }
    },

    async markFounderReservationExpiredBySession(opts) {
      const now = new Date();
      if (opts.reservationId) {
        await client.$executeRaw`
          UPDATE "founder_reservations"
          SET status = 'expired', updated_at = ${now}
          WHERE id = ${opts.reservationId} AND status = 'reserved'
        `;
      }
      if (opts.stripeSessionId) {
        await client.$executeRaw`
          UPDATE "founder_reservations"
          SET status = 'expired', updated_at = ${now}
          WHERE stripe_session_id = ${opts.stripeSessionId} AND status = 'reserved'
        `;
      }
    },

    async sweepExpiredFounderReservations(now) {
      return client.$executeRaw`
        UPDATE "founder_reservations"
        SET status = 'expired', updated_at = ${now}
        WHERE status = 'reserved' AND expires_at <= ${now}
      `;
    },

    async upsertGrant(input) {
      const existing = await client.subscriptionGrant.findFirst({
        where: {
          userId: input.userId,
          provider: input.provider,
          externalSubscriptionId: input.externalSubscriptionId,
        },
      });

      const updateData = {
        externalCustomerId: input.externalCustomerId,
        plan: input.plan,
        status: input.status,
        isFounder: input.isFounder,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        currentPeriodEnd: input.currentPeriodEnd,
        graceUntil: input.graceUntil,
        withdrawalWaivedAt: input.withdrawalWaivedAt,
        providerEventAt: input.providerEventAt,
        lastProviderEventId: input.lastProviderEventId,
      };

      if (existing) {
        await client.subscriptionGrant.updateMany({
          where: { id: existing.id, userId: input.userId },
          data: updateData,
        });
        return {
          id: existing.id,
          userId: input.userId,
          provider: input.provider,
          externalSubscriptionId: input.externalSubscriptionId,
          ...updateData,
        };
      }

      try {
        const created = await client.subscriptionGrant.create({
          // `id` is injected at runtime by the prefixed-ids Prisma extension ("subg_<base62>").
          data: {
            userId: input.userId,
            provider: input.provider,
            externalSubscriptionId: input.externalSubscriptionId,
            ...updateData,
          } as unknown as Parameters<typeof client.subscriptionGrant.create>[0]["data"],
        });
        return mapPrismaGrant(created);
      } catch (err) {
        if (!isUniqueConstraintError(err)) throw err;
        await client.subscriptionGrant.updateMany({
          where: {
            userId: input.userId,
            provider: input.provider,
            externalSubscriptionId: input.externalSubscriptionId,
          },
          data: updateData,
        });
        const raced = await client.subscriptionGrant.findFirst({
          where: {
            userId: input.userId,
            provider: input.provider,
            externalSubscriptionId: input.externalSubscriptionId,
          },
        });
        if (!raced) throw err;
        return mapPrismaGrant(raced);
      }
    },

    async updateGrantCancellationForUser(input) {
      const existing = await client.subscriptionGrant.findFirst({
        where: {
          userId: input.userId,
          provider: "stripe",
          externalSubscriptionId: input.externalSubscriptionId,
        },
      });
      if (!existing) return null;

      await client.subscriptionGrant.updateMany({
        where: { id: existing.id, userId: input.userId },
        data: {
          cancelAtPeriodEnd: input.cancelAtPeriodEnd,
          ...(input.currentPeriodEnd !== undefined
            ? { currentPeriodEnd: input.currentPeriodEnd }
            : {}),
        },
      });

      return mapPrismaGrant({
        ...existing,
        cancelAtPeriodEnd: input.cancelAtPeriodEnd,
        currentPeriodEnd:
          input.currentPeriodEnd !== undefined ? input.currentPeriodEnd : existing.currentPeriodEnd,
      });
    },
  };
}
