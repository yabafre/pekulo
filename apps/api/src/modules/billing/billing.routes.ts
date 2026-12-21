// apps/api/src/modules/billing/billing.routes.ts
// oRPC handlers for /rpc/v1/billing/* (Story 14-4, ADR-0009, ADR-0021).
import { implement } from "@orpc/server";
import { billingContract } from "@pekulo/contracts";
import { isPekuloError, PekuloError } from "../../common/errors";
import type { BillingService } from "./billing.service";

const impl = implement(billingContract).$context<{
  userId: string;
  email: string | null;
}>();

function requireUserId(userId: string | undefined): asserts userId is string {
  if (!userId || !userId.trim()) {
    throw new PekuloError("UNAUTHORIZED", "user context missing");
  }
}

export function createBillingRouter(deps: { service: BillingService }) {
  return impl.router({
    getEntitlement: impl.getEntitlement.handler(async ({ context }) => {
      requireUserId(context.userId);
      return deps.service.getEntitlement(context.userId);
    }),

    createCheckoutSession: impl.createCheckoutSession.handler(
      async ({ context, input, errors }) => {
        requireUserId(context.userId);
        try {
          return await deps.service.createCheckoutSession(context.userId, context.email, input);
        } catch (err) {
          if (isPekuloError(err)) {
            if (err.code === "BAD_REQUEST") throw errors.BAD_REQUEST({ message: err.message });
            if (err.code === "BILLING_NOT_CONFIGURED") {
              throw errors.BILLING_NOT_CONFIGURED({ message: err.message });
            }
            if (err.code === "BILLING_PROVIDER_UNAVAILABLE") {
              throw errors.BILLING_PROVIDER_UNAVAILABLE({ message: err.message });
            }
            if (err.code === "FOUNDER_SOLD_OUT") {
              throw errors.FOUNDER_SOLD_OUT({ message: err.message });
            }
            if (err.code === "SUBSCRIPTION_ALREADY_ACTIVE") {
              throw errors.SUBSCRIPTION_ALREADY_ACTIVE({ message: err.message });
            }
          }
          throw err;
        }
      },
    ),

    createPortalSession: impl.createPortalSession.handler(async ({ context, errors }) => {
      requireUserId(context.userId);
      try {
        return await deps.service.createPortalSession(context.userId);
      } catch (err) {
        if (isPekuloError(err)) {
          if (err.code === "BILLING_NOT_CONFIGURED") {
            throw errors.BILLING_NOT_CONFIGURED({ message: err.message });
          }
          if (err.code === "BILLING_PROVIDER_UNAVAILABLE") {
            throw errors.BILLING_PROVIDER_UNAVAILABLE({ message: err.message });
          }
          if (err.code === "SUBSCRIPTION_NOT_FOUND") {
            throw errors.SUBSCRIPTION_NOT_FOUND({ message: err.message });
          }
        }
        throw err;
      }
    }),

    cancelSubscription: impl.cancelSubscription.handler(async ({ context, errors }) => {
      requireUserId(context.userId);
      try {
        return await deps.service.cancelSubscription(context.userId);
      } catch (err) {
        if (isPekuloError(err)) {
          if (err.code === "BILLING_NOT_CONFIGURED") {
            throw errors.BILLING_NOT_CONFIGURED({ message: err.message });
          }
          if (err.code === "BILLING_PROVIDER_UNAVAILABLE") {
            throw errors.BILLING_PROVIDER_UNAVAILABLE({ message: err.message });
          }
          if (err.code === "SUBSCRIPTION_NOT_FOUND") {
            throw errors.SUBSCRIPTION_NOT_FOUND({ message: err.message });
          }
        }
        throw err;
      }
    }),
  });
}
