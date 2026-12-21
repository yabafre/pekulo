import { describe, expect, test } from "bun:test";
import { deriveEntitlement, type GrantRecord } from "./billing.entitlement";

const NOW = new Date("2026-12-20T18:00:00.000Z");

function makeGrant(overrides: Partial<GrantRecord> = {}): GrantRecord {
  return {
    id: "subg_1",
    userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    provider: "stripe",
    externalSubscriptionId: "sub_1",
    externalCustomerId: "cus_1",
    plan: "plus_annual",
    status: "active",
    isFounder: false,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
    graceUntil: null,
    withdrawalWaivedAt: new Date("2026-12-20T17:55:00.000Z"),
    providerEventAt: new Date("2026-12-20T17:56:00.000Z"),
    lastProviderEventId: "evt_1",
    ...overrides,
  };
}

describe("deriveEntitlement (story 14-4, ADR-0021)", () => {
  test("returns free entitlement when user has no grants or only canceled/expired grants", () => {
    const empty = deriveEntitlement([], NOW, { founderSpotsRemaining: 80, stripeConfigured: true });
    expect(empty.hasPlus).toBe(false);
    expect(empty.isFounder).toBe(false);
    expect(empty.effectivePlan).toBe("free");
    expect(empty.activeGrant).toBeNull();
    expect(empty.founderSpotsRemaining).toBe(80);

    const canceled = deriveEntitlement([makeGrant({ status: "canceled" })], NOW, {
      founderSpotsRemaining: 80,
      stripeConfigured: true,
    });
    expect(canceled.hasPlus).toBe(false);
    expect(canceled.activeGrant).toBeNull();
  });

  test("honors past_due 3DS grace window while graceUntil > now and expires once elapsed", () => {
    const inGrace = deriveEntitlement(
      [
        makeGrant({
          plan: "founder",
          isFounder: true,
          status: "past_due",
          graceUntil: new Date("2026-12-30T18:00:00.000Z"),
        }),
      ],
      NOW,
      { founderSpotsRemaining: 50, stripeConfigured: true },
    );
    expect(inGrace.hasPlus).toBe(true);
    expect(inGrace.isFounder).toBe(true);
    expect(inGrace.effectivePlan).toBe("founder");

    const graceExpired = deriveEntitlement(
      [
        makeGrant({
          plan: "founder",
          isFounder: true,
          status: "past_due",
          graceUntil: new Date("2026-12-20T18:00:00.000Z"),
        }),
      ],
      NOW,
      { founderSpotsRemaining: 50, stripeConfigured: true },
    );
    expect(graceExpired.hasPlus).toBe(false);
    expect(graceExpired.isFounder).toBe(false);
    expect(graceExpired.effectivePlan).toBe("free");
  });

  test("preserves active multi-grant entitlement when another provider grant is canceled", () => {
    const result = deriveEntitlement(
      [
        makeGrant({
          id: "subg_apple",
          provider: "apple",
          externalSubscriptionId: "orig_tx_1",
          status: "canceled",
        }),
        makeGrant({
          id: "subg_stripe",
          provider: "stripe",
          externalSubscriptionId: "sub_stripe_1",
          plan: "founder",
          isFounder: true,
          status: "active",
        }),
      ],
      NOW,
      { founderSpotsRemaining: 10, stripeConfigured: true },
    );
    expect(result.hasPlus).toBe(true);
    expect(result.isFounder).toBe(true);
    expect(result.activeGrant?.id).toBe("subg_stripe");
  });
});
