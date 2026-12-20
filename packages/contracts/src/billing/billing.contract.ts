// packages/contracts/src/billing/billing.contract.ts
// Billing module oRPC contract (Story 14-4, ADR-0021). Four authenticated procedures:
//   - getEntitlement:        derive server-authoritative multi-grant entitlement + Founder spots remaining.
//   - createCheckoutSession: reserve Founder spot (if founder) & create Stripe Checkout session.
//   - createPortalSession:   create Stripe Billing Portal session for active Stripe customer.
//   - cancelSubscription:    dedicated ≤ 3-click Settings cancellation (cancel_at_period_end, Loi 2022-1158).
// See ADR-0009 (mount under /rpc/v1/billing).
import { oc } from "@orpc/contract";
import {
  billingEntitlementSchema,
  cancelSubscriptionResultSchema,
  createBillingPortalSessionResultSchema,
  createCheckoutSessionInputSchema,
  createCheckoutSessionResultSchema,
} from "@pekulo/validators";

const billingNotConfiguredError = {
  status: 503 as const,
  message: "billing provider is not configured",
};

const billingProviderUnavailableError = {
  status: 503 as const,
  message: "billing provider unavailable",
};

const founderSoldOutError = {
  status: 409 as const,
  message: "founder spots are sold out",
};

const subscriptionAlreadyActiveError = {
  status: 409 as const,
  message: "user already has an active subscription",
};

const subscriptionNotFoundError = {
  status: 404 as const,
  message: "no active Stripe subscription found",
};

const badRequestError = {
  status: 400 as const,
  message: "invalid billing request",
};

export const billingContractV1 = {
  getEntitlement: oc.output(billingEntitlementSchema),
  createCheckoutSession: oc
    .input(createCheckoutSessionInputSchema)
    .output(createCheckoutSessionResultSchema)
    .errors({
      BAD_REQUEST: badRequestError,
      BILLING_NOT_CONFIGURED: billingNotConfiguredError,
      BILLING_PROVIDER_UNAVAILABLE: billingProviderUnavailableError,
      FOUNDER_SOLD_OUT: founderSoldOutError,
      SUBSCRIPTION_ALREADY_ACTIVE: subscriptionAlreadyActiveError,
    }),
  createPortalSession: oc.output(createBillingPortalSessionResultSchema).errors({
    BILLING_NOT_CONFIGURED: billingNotConfiguredError,
    BILLING_PROVIDER_UNAVAILABLE: billingProviderUnavailableError,
    SUBSCRIPTION_NOT_FOUND: subscriptionNotFoundError,
  }),
  cancelSubscription: oc.output(cancelSubscriptionResultSchema).errors({
    BILLING_NOT_CONFIGURED: billingNotConfiguredError,
    BILLING_PROVIDER_UNAVAILABLE: billingProviderUnavailableError,
    SUBSCRIPTION_NOT_FOUND: subscriptionNotFoundError,
  }),
} as const;

export const billingContract = billingContractV1;
export const billingContractMeta = {
  moduleKey: "billing",
  mountPath: "/rpc/v1/billing",
  version: "v1",
} as const;
