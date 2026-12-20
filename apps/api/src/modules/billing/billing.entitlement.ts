import {
  FOUNDER_SPOT_CAP,
  type BillingCheckoutPlan,
  type BillingEntitlement,
  type BillingGrant,
  type BillingPlan,
  type BillingProvider,
  type SubscriptionGrantStatus,
} from "@pekulo/validators";

export interface GrantRecord {
  id: string;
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

export function isGrantEffective(grant: GrantRecord, now: Date): boolean {
  if (grant.status === "active") return true;
  if (grant.status === "past_due" && grant.graceUntil !== null) {
    return grant.graceUntil.getTime() > now.getTime();
  }
  return false;
}

function grantPriority(grant: GrantRecord): number {
  const statusWeight = grant.status === "active" ? 20 : 10;
  const founderWeight = grant.isFounder ? 4 : 0;
  const stripeWeight = grant.provider === "stripe" ? 2 : 0;
  return statusWeight + founderWeight + stripeWeight;
}

function toDtoGrant(grant: GrantRecord): BillingGrant {
  return {
    id: grant.id,
    provider: grant.provider,
    externalSubscriptionId: grant.externalSubscriptionId,
    plan: grant.plan,
    status: grant.status,
    isFounder: grant.isFounder,
    cancelAtPeriodEnd: grant.cancelAtPeriodEnd,
    currentPeriodEnd: grant.currentPeriodEnd ? grant.currentPeriodEnd.toISOString() : null,
    graceUntil: grant.graceUntil ? grant.graceUntil.toISOString() : null,
    withdrawalWaivedAt: grant.withdrawalWaivedAt ? grant.withdrawalWaivedAt.toISOString() : null,
    providerEventAt: grant.providerEventAt ? grant.providerEventAt.toISOString() : null,
  };
}

/**
 * Pure server-authoritative multi-grant entitlement derivation (ADR-0021).
 * Zero network I/O; runs in < 1 ms over the user's `subscription_grants` rows.
 */
export function deriveEntitlement(
  grants: readonly GrantRecord[],
  now: Date,
  meta: { founderSpotsRemaining: number; stripeConfigured: boolean },
): BillingEntitlement {
  const effective = grants.filter((g) => isGrantEffective(g, now));
  effective.sort((a, b) => grantPriority(b) - grantPriority(a));

  const primary = effective[0] ?? null;
  const hasPlus = primary !== null;
  const isFounder = effective.some((g) => g.isFounder);
  const effectivePlan: BillingPlan = primary ? (isFounder ? "founder" : primary.plan) : "free";

  return {
    hasPlus,
    isFounder,
    effectivePlan,
    activeGrant: primary ? toDtoGrant(primary) : null,
    founderSpotsTotal: FOUNDER_SPOT_CAP,
    founderSpotsRemaining: Math.max(0, Math.min(FOUNDER_SPOT_CAP, meta.founderSpotsRemaining)),
    stripeConfigured: meta.stripeConfigured,
  };
}
