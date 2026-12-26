import { z } from "@pekulo/zod";

/**
 * Shared billing & multi-grant entitlement schemas (Story 14-4, ADR-0021).
 *
 * Keeps Epic 12 private advisory strictly excluded from paid tiers (ADR-0016 §2).
 */
export const BILLING_PROVIDERS = ["stripe", "apple", "google", "manual"] as const;
export type BillingProvider = (typeof BILLING_PROVIDERS)[number];

export const BILLING_PLANS = ["free", "founder", "plus_annual", "plus_monthly"] as const;
export type BillingPlan = (typeof BILLING_PLANS)[number];

export const BILLING_CHECKOUT_PLANS = ["founder", "plus_annual", "plus_monthly"] as const;
export type BillingCheckoutPlan = (typeof BILLING_CHECKOUT_PLANS)[number];

export const SUBSCRIPTION_GRANT_STATUSES = ["active", "past_due", "canceled", "expired"] as const;
export type SubscriptionGrantStatus = (typeof SUBSCRIPTION_GRANT_STATUSES)[number];

export const FOUNDER_RESERVATION_STATUSES = [
  "reserved",
  "converted",
  "released",
  "expired",
] as const;
export type FounderReservationStatus = (typeof FOUNDER_RESERVATION_STATUSES)[number];

/** Maximum number of simultaneous active Founder grants + unexpired reservations (ADR-0021). */
export const FOUNDER_SPOT_CAP = 100;

/** Free-tier maximum number of milestones a user can create (Story 14-5, ADR-0021). */
export const FREE_MILESTONES_CAP = 2;

/** Server-enforced Plus-gated product capabilities (excludes Epic 12 advisory per ADR-0016 §2). */
export const PLUS_FEATURES = [
  "unlimited_milestones",
  "real_estate",
  "bank_sync",
  "monthly_signoff",
] as const;
export type PlusFeature = (typeof PLUS_FEATURES)[number];

/** Default EU PSD2/3DS renewal grace window in days (ADR-0021: 7–14 days). */
export const PAST_DUE_GRACE_DAYS = 10;

/** Default Founder checkout reservation TTL in minutes (matches Stripe Checkout 30m minimum). */
export const FOUNDER_RESERVATION_TTL_MINUTES = 30;

export const billingGrantSchema = z.object({
  id: z.string().min(1),
  provider: z.enum(BILLING_PROVIDERS),
  externalSubscriptionId: z.string().min(1),
  plan: z.enum(BILLING_CHECKOUT_PLANS),
  status: z.enum(SUBSCRIPTION_GRANT_STATUSES),
  isFounder: z.boolean(),
  cancelAtPeriodEnd: z.boolean(),
  currentPeriodEnd: z.string().datetime().nullable(),
  graceUntil: z.string().datetime().nullable(),
  withdrawalWaivedAt: z.string().datetime().nullable(),
  providerEventAt: z.string().datetime().nullable(),
});
export type BillingGrant = z.infer<typeof billingGrantSchema>;

export const billingEntitlementSchema = z.object({
  hasPlus: z.boolean(),
  isFounder: z.boolean(),
  effectivePlan: z.enum(BILLING_PLANS),
  activeGrant: billingGrantSchema.nullable(),
  founderSpotsTotal: z.number().int().positive(),
  founderSpotsRemaining: z.number().int().min(0),
  stripeConfigured: z.boolean(),
});
export type BillingEntitlement = z.infer<typeof billingEntitlementSchema>;

/**
 * Stripe Checkout session creation input.
 *
 * Strictly forbids client-controlled redirect URLs (server derives success/cancel
 * URLs from STRIPE_APP_BASE_URL) and requires explicit consent to waive the
 * 14-day withdrawal right for immediate digital access (Code de la consommation
 * Art. L.221-28).
 */
export const createCheckoutSessionInputSchema = z
  .object({
    plan: z.enum(BILLING_CHECKOUT_PLANS),
    withdrawalWaiverAccepted: z.literal(true),
  })
  .strict();
export type CreateCheckoutSessionInput = z.infer<typeof createCheckoutSessionInputSchema>;

export const createCheckoutSessionResultSchema = z.object({
  url: z.string().url(),
  sessionId: z.string().min(1),
  reservationExpiresAt: z.string().datetime().nullable(),
});
export type CreateCheckoutSessionResult = z.infer<typeof createCheckoutSessionResultSchema>;

export const createBillingPortalSessionResultSchema = z.object({
  url: z.string().url(),
});
export type CreateBillingPortalSessionResult = z.infer<
  typeof createBillingPortalSessionResultSchema
>;

export const cancelSubscriptionResultSchema = z.object({
  canceled: z.literal(true),
  cancelAtPeriodEnd: z.boolean(),
  currentPeriodEnd: z.string().datetime().nullable(),
  externalSubscriptionId: z.string().min(1),
});
export type CancelSubscriptionResult = z.infer<typeof cancelSubscriptionResultSchema>;
