"use client";

// apps/web/src/app/(cap)/dashboard/_billing/_hooks/use-billing.ts
// Story 14-4 (ADR-0010). Orchestration boundary between billing UI components
// and Server Actions.

import { useActionMutation, useActionQuery } from "@zapaction/query";
import { billingKeys, billingTags } from "@/lib/zapaction/keys";
import {
  cancelSubscription,
  createBillingPortalSession,
  createCheckoutSession,
  getBillingEntitlement,
} from "../_actions/billing-actions";

export function useBillingEntitlement() {
  return useActionQuery(getBillingEntitlement, {
    input: undefined,
    queryKey: billingKeys.entitlement(),
    readPolicy: "read-only",
    staleTime: 15_000,
  });
}

export function useCreateCheckoutSession() {
  return useActionMutation(createCheckoutSession, {});
}

export function useCreateBillingPortalSession() {
  return useActionMutation(createBillingPortalSession, {});
}

export function useCancelSubscription() {
  return useActionMutation(cancelSubscription, {
    invalidateWithTags: [billingTags.entitlement()],
  });
}
