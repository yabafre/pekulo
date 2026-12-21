"use server";

// apps/web/src/app/(cap)/dashboard/_billing/_actions/billing-actions.ts
// Story 14-4 (ADR-0010, ADR-0021). Thin oRPC delegators for Stripe Checkout,
// Billing Portal, entitlement read, and dedicated ≤ 3-click Settings cancellation.
//
// Typed mutation failures travel as `{ ok: false, code, message }` envelopes
// (no `output:` slot per lesson 2026-05-20) so Next.js production error
// redaction never strips domain error codes (`FOUNDER_SOLD_OUT`,
// `BILLING_NOT_CONFIGURED`, `SUBSCRIPTION_ALREADY_ACTIVE`, etc.).

import { defineAction } from "@zapaction/core";
import { ORPCError } from "@orpc/client";
import { z } from "@pekulo/zod";
import {
  billingEntitlementSchema,
  createCheckoutSessionInputSchema,
  type BillingEntitlement,
  type CreateCheckoutSessionInput,
} from "@pekulo/validators";
import { billingClient } from "@/lib/orpc/modules";
import { ensureRequestContext } from "@/lib/orpc/request-context";
import { billingTags } from "@/lib/zapaction/keys";
import type { ActionContext } from "@/lib/zapaction/context";
import "@/lib/zapaction/context";

export type BillingActionErrorCode =
  | "BAD_REQUEST"
  | "BILLING_NOT_CONFIGURED"
  | "BILLING_PROVIDER_UNAVAILABLE"
  | "FOUNDER_SOLD_OUT"
  | "SUBSCRIPTION_ALREADY_ACTIVE"
  | "SUBSCRIPTION_NOT_FOUND";

const BILLING_ERROR_CODES: ReadonlySet<string> = new Set<BillingActionErrorCode>([
  "BAD_REQUEST",
  "BILLING_NOT_CONFIGURED",
  "BILLING_PROVIDER_UNAVAILABLE",
  "FOUNDER_SOLD_OUT",
  "SUBSCRIPTION_ALREADY_ACTIVE",
  "SUBSCRIPTION_NOT_FOUND",
]);

function mapBillingError(err: unknown): {
  ok: false;
  code: BillingActionErrorCode;
  message: string;
} | null {
  if (err instanceof ORPCError && BILLING_ERROR_CODES.has(err.code)) {
    return {
      ok: false as const,
      code: err.code as BillingActionErrorCode,
      message: err.message,
    };
  }
  return null;
}

export const getBillingEntitlement = defineAction<void, BillingEntitlement, ActionContext>({
  name: "getBillingEntitlement",
  input: z.void(),
  output: billingEntitlementSchema,
  handler: async () => {
    await ensureRequestContext();
    return billingClient.getEntitlement();
  },
});

export type CreateCheckoutActionResult =
  | {
      ok: true;
      url: string;
      sessionId: string;
      reservationExpiresAt: string | null;
    }
  | { ok: false; code: BillingActionErrorCode; message: string };

export const createCheckoutSession = defineAction<
  CreateCheckoutSessionInput,
  CreateCheckoutActionResult,
  ActionContext
>({
  name: "createCheckoutSession",
  input: createCheckoutSessionInputSchema,
  handler: async ({ input }) => {
    await ensureRequestContext();
    try {
      const result = await billingClient.createCheckoutSession(input);
      return { ok: true as const, ...result };
    } catch (err) {
      const mapped = mapBillingError(err);
      if (mapped) return mapped;
      throw err;
    }
  },
});

export type CreatePortalActionResult =
  | { ok: true; url: string }
  | { ok: false; code: BillingActionErrorCode; message: string };

export const createBillingPortalSession = defineAction<
  void,
  CreatePortalActionResult,
  ActionContext
>({
  name: "createBillingPortalSession",
  input: z.void(),
  handler: async () => {
    await ensureRequestContext();
    try {
      const result = await billingClient.createPortalSession();
      return { ok: true as const, url: result.url };
    } catch (err) {
      const mapped = mapBillingError(err);
      if (mapped) return mapped;
      throw err;
    }
  },
});

export type CancelSubscriptionActionResult =
  | {
      ok: true;
      cancelAtPeriodEnd: boolean;
      currentPeriodEnd: string | null;
      externalSubscriptionId: string;
    }
  | { ok: false; code: BillingActionErrorCode; message: string };

export const cancelSubscription = defineAction<void, CancelSubscriptionActionResult, ActionContext>(
  {
    name: "cancelSubscription",
    input: z.void(),
    tags: [billingTags.entitlement()],
    handler: async () => {
      await ensureRequestContext();
      try {
        const result = await billingClient.cancelSubscription();
        return {
          ok: true as const,
          cancelAtPeriodEnd: result.cancelAtPeriodEnd,
          currentPeriodEnd: result.currentPeriodEnd,
          externalSubscriptionId: result.externalSubscriptionId,
        };
      } catch (err) {
        const mapped = mapBillingError(err);
        if (mapped) return mapped;
        throw err;
      }
    },
  },
);
