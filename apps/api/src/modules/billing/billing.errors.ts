import { PekuloError } from "../../common/errors";

export function billingNotConfigured(reason: string): PekuloError {
  return new PekuloError("BILLING_NOT_CONFIGURED", `billing not configured: ${reason}`);
}

export function billingProviderUnavailable(reason: string, cause?: unknown): PekuloError {
  return new PekuloError(
    "BILLING_PROVIDER_UNAVAILABLE",
    `billing provider unavailable: ${reason}`,
    cause !== undefined ? { cause } : undefined,
  );
}

export function founderSoldOut(): PekuloError {
  return new PekuloError("FOUNDER_SOLD_OUT", "all 100 Founder spots are currently claimed");
}

export function subscriptionAlreadyActive(): PekuloError {
  return new PekuloError("SUBSCRIPTION_ALREADY_ACTIVE", "user already has an active subscription");
}

export function subscriptionNotFound(): PekuloError {
  return new PekuloError("SUBSCRIPTION_NOT_FOUND", "no active Stripe subscription found");
}
