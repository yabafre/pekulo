export {
  BILLING_CHECKOUT_PLANS,
  BILLING_PLANS,
  BILLING_PROVIDERS,
  FOUNDER_RESERVATION_STATUSES,
  FOUNDER_RESERVATION_TTL_MINUTES,
  FOUNDER_SPOT_CAP,
  FREE_MILESTONES_CAP,
  PAST_DUE_GRACE_DAYS,
  PLUS_FEATURES,
  SUBSCRIPTION_GRANT_STATUSES,
} from "@pekulo/validators";
export type {
  BillingCheckoutPlan,
  BillingEntitlement,
  BillingGrant,
  BillingPlan,
  BillingProvider,
  CancelSubscriptionResult,
  CreateBillingPortalSessionResult,
  CreateCheckoutSessionInput,
  CreateCheckoutSessionResult,
  FounderReservationStatus,
  PlusFeature,
  SubscriptionGrantStatus,
} from "@pekulo/validators";

/**
 * Narrow server-side entitlement port (Story 14-5, ADR-0021).
 * Implemented by `BillingService` and injected into Plus-gated API modules so
 * feature services stay decoupled from billing repositories and Stripe clients.
 */
export interface PlusEntitlementReader {
  hasPlus(userId: string): Promise<boolean>;
}
