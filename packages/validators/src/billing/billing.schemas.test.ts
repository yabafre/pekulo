import { describe, expect, it } from "vitest";
import {
  BILLING_CHECKOUT_PLANS,
  BILLING_PLANS,
  BILLING_PROVIDERS,
  FOUNDER_RESERVATION_TTL_MINUTES,
  FOUNDER_SPOT_CAP,
  FREE_MILESTONES_CAP,
  PAST_DUE_GRACE_DAYS,
  PLUS_FEATURES,
  SUBSCRIPTION_GRANT_STATUSES,
  billingEntitlementSchema,
  cancelSubscriptionResultSchema,
  createBillingPortalSessionResultSchema,
  createCheckoutSessionInputSchema,
  createCheckoutSessionResultSchema,
} from "./billing.schemas";

describe("billing.schemas (story 14-4 & 14-5)", () => {
  it("pins domain constants per ADR-0021", () => {
    expect(BILLING_PROVIDERS).toEqual(["stripe", "apple", "google", "manual"]);
    expect(BILLING_PLANS).toEqual(["free", "founder", "plus_annual", "plus_monthly"]);
    expect(BILLING_CHECKOUT_PLANS).toEqual(["founder", "plus_annual", "plus_monthly"]);
    expect(SUBSCRIPTION_GRANT_STATUSES).toEqual(["active", "past_due", "canceled", "expired"]);
    expect(FOUNDER_SPOT_CAP).toBe(100);
    expect(FREE_MILESTONES_CAP).toBe(2);
    expect(PLUS_FEATURES).toEqual([
      "unlimited_milestones",
      "real_estate",
      "bank_sync",
      "monthly_signoff",
    ]);
    expect(PAST_DUE_GRACE_DAYS).toBeGreaterThanOrEqual(7);
    expect(PAST_DUE_GRACE_DAYS).toBeLessThanOrEqual(14);
    expect(FOUNDER_RESERVATION_TTL_MINUTES).toBe(30);
  });

  it("requires explicit Art. L.221-28 withdrawal waiver on checkout creation", () => {
    expect(
      createCheckoutSessionInputSchema.parse({
        plan: "founder",
        withdrawalWaiverAccepted: true,
      }),
    ).toEqual({
      plan: "founder",
      withdrawalWaiverAccepted: true,
    });

    expect(
      createCheckoutSessionInputSchema.safeParse({
        plan: "founder",
        withdrawalWaiverAccepted: false,
      }).success,
    ).toBe(false);

    expect(
      createCheckoutSessionInputSchema.safeParse({
        plan: "free",
        withdrawalWaiverAccepted: true,
      }).success,
    ).toBe(false);

    expect(
      createCheckoutSessionInputSchema.safeParse({
        plan: "plus_annual",
        withdrawalWaiverAccepted: true,
        successUrl: "https://evil.example",
      }).success,
    ).toBe(false);
  });

  it("parses checkout, portal, cancel, and entitlement responses", () => {
    expect(
      createCheckoutSessionResultSchema.parse({
        url: "https://checkout.stripe.com/c/pay/cs_test_123",
        sessionId: "cs_test_123",
        reservationExpiresAt: "2026-12-20T19:30:00.000Z",
      }),
    ).toEqual({
      url: "https://checkout.stripe.com/c/pay/cs_test_123",
      sessionId: "cs_test_123",
      reservationExpiresAt: "2026-12-20T19:30:00.000Z",
    });

    expect(
      createBillingPortalSessionResultSchema.parse({
        url: "https://billing.stripe.com/p/session/bps_test_123",
      }),
    ).toEqual({
      url: "https://billing.stripe.com/p/session/bps_test_123",
    });

    expect(
      cancelSubscriptionResultSchema.parse({
        canceled: true,
        cancelAtPeriodEnd: true,
        currentPeriodEnd: "2027-12-20T19:00:00.000Z",
        externalSubscriptionId: "sub_123",
      }),
    ).toEqual({
      canceled: true,
      cancelAtPeriodEnd: true,
      currentPeriodEnd: "2027-12-20T19:00:00.000Z",
      externalSubscriptionId: "sub_123",
    });

    const entitlement = billingEntitlementSchema.parse({
      hasPlus: true,
      isFounder: true,
      effectivePlan: "founder",
      activeGrant: {
        id: "subg_abc123",
        provider: "stripe",
        externalSubscriptionId: "sub_123",
        plan: "founder",
        status: "active",
        isFounder: true,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: "2027-12-20T19:00:00.000Z",
        graceUntil: null,
        withdrawalWaivedAt: "2026-12-20T19:00:00.000Z",
        providerEventAt: "2026-12-20T19:00:05.000Z",
      },
      founderSpotsTotal: 100,
      founderSpotsRemaining: 42,
      stripeConfigured: true,
    });
    expect(entitlement.hasPlus).toBe(true);
    expect(entitlement.founderSpotsRemaining).toBe(42);
  });
});
