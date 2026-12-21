// apps/api/src/modules/billing/services/stripe-webhook-envelope.ts
// Story 14-4 (ADR-0021, ADR-0022). Extracts a strictly non-PII minimal envelope
// and a replay-resistant `dedupKey` (`evt:<stripe_event_id>`) from a verified
// Stripe webhook body.
//
// Lesson 2026-05-30: only actionable subscription/checkout/invoice event types
// are enqueued; all other Stripe events return `null` (204 no-op, zero DB writes).
// No customer emails, names, addresses, or payment details ever enter `webhook_inbox`.

import { BILLING_CHECKOUT_PLANS, type BillingCheckoutPlan } from "@pekulo/validators";
import type { EnqueueWebhookInput } from "../../../platform/webhooks";

export const STRIPE_ACTIONABLE_EVENTS = [
  "checkout.session.completed",
  "checkout.session.expired",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
  "invoice.paid",
] as const;

export type StripeActionableEventType = (typeof STRIPE_ACTIONABLE_EVENTS)[number];

const ACTIONABLE_EVENT_SET: ReadonlySet<string> = new Set<string>(STRIPE_ACTIONABLE_EVENTS);
const CHECKOUT_PLAN_SET: ReadonlySet<string> = new Set<string>(BILLING_CHECKOUT_PLANS);

export interface StripeWebhookMinimalPayload {
  eventId: string;
  eventType: StripeActionableEventType;
  eventCreatedSec: number;
  subscriptionId: string | null;
  customerId: string | null;
  checkoutSessionId: string | null;
  userId: string | null;
  plan: BillingCheckoutPlan | null;
  isFounder: boolean | null;
  reservationId: string | null;
  withdrawalWaivedAt: string | null;
  stripeStatus: string | null;
  cancelAtPeriodEnd: boolean | null;
  currentPeriodEndSec: number | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readIdOrObjectId(value: unknown): string | null {
  const direct = readString(value);
  if (direct) return direct;
  const obj = asRecord(value);
  return obj ? readString(obj.id) : null;
}

function readFiniteInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function readPlan(value: unknown): BillingCheckoutPlan | null {
  const str = readString(value);
  return str && CHECKOUT_PLAN_SET.has(str) ? (str as BillingCheckoutPlan) : null;
}

function readBoolString(value: unknown): boolean | null {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return null;
}

function readCurrentPeriodEndSec(obj: Record<string, unknown>): number | null {
  const top = readFiniteInt(obj.current_period_end);
  if (top !== null) return top;
  // Stripe 2025+ API places current_period_end on subscription items.
  const items = asRecord(obj.items);
  const data = Array.isArray(items?.data) ? items.data : null;
  const firstItem = data && data.length > 0 ? asRecord(data[0]) : null;
  if (firstItem) {
    const itemEnd = readFiniteInt(firstItem.current_period_end);
    if (itemEnd !== null) return itemEnd;
  }
  // Invoices carry period_end on lines.data[0].period.end.
  const lines = asRecord(obj.lines);
  const lineData = Array.isArray(lines?.data) ? lines.data : null;
  const firstLine = lineData && lineData.length > 0 ? asRecord(lineData[0]) : null;
  const period = asRecord(firstLine?.period);
  return period ? readFiniteInt(period.end) : null;
}

function resolveInvoiceSubscriptionDetails(obj: Record<string, unknown>): {
  subscriptionId: string | null;
  metadata: Record<string, unknown> | null;
} {
  const parent = asRecord(obj.parent);
  const subDetails = asRecord(parent?.subscription_details);
  const legacySubDetails = asRecord(obj.subscription_details);
  const subscriptionId =
    readIdOrObjectId(obj.subscription) ??
    readIdOrObjectId(subDetails?.subscription) ??
    readIdOrObjectId(legacySubDetails?.subscription);
  const metadata =
    asRecord(subDetails?.metadata) ??
    asRecord(legacySubDetails?.metadata) ??
    asRecord(obj.metadata);
  return { subscriptionId, metadata };
}

export function parseStripeWebhookEnvelope(event: unknown): EnqueueWebhookInput | null {
  const root = asRecord(event);
  if (!root) return null;

  const eventId = readString(root.id);
  const rawType = readString(root.type);
  const eventCreatedSec = readFiniteInt(root.created);
  if (!eventId || !rawType || !ACTIONABLE_EVENT_SET.has(rawType) || eventCreatedSec === null) {
    return null;
  }

  const eventType = rawType as StripeActionableEventType;
  const data = asRecord(root.data);
  const obj = asRecord(data?.object);
  if (!obj) return null;

  let subscriptionId: string | null = null;
  let customerId: string | null = readIdOrObjectId(obj.customer);
  let checkoutSessionId: string | null = null;
  let metadata: Record<string, unknown> | null = asRecord(obj.metadata);
  let stripeStatus: string | null = null;
  let cancelAtPeriodEnd: boolean | null = null;
  let currentPeriodEndSec: number | null = null;

  if (eventType === "checkout.session.completed" || eventType === "checkout.session.expired") {
    if (obj.mode !== "subscription") return null;
    checkoutSessionId = readString(obj.id);
    subscriptionId = readIdOrObjectId(obj.subscription);
    if (eventType === "checkout.session.completed" && !subscriptionId) return null;
    if (eventType === "checkout.session.expired" && !checkoutSessionId) return null;
    stripeStatus = eventType === "checkout.session.completed" ? "active" : "expired";
    cancelAtPeriodEnd = false;
  } else if (
    eventType === "customer.subscription.created" ||
    eventType === "customer.subscription.updated" ||
    eventType === "customer.subscription.deleted"
  ) {
    subscriptionId = readString(obj.id);
    if (!subscriptionId) return null;
    stripeStatus =
      eventType === "customer.subscription.deleted" ? "canceled" : (readString(obj.status) ?? null);
    cancelAtPeriodEnd =
      typeof obj.cancel_at_period_end === "boolean" ? obj.cancel_at_period_end : null;
    currentPeriodEndSec = readCurrentPeriodEndSec(obj);
  } else {
    // invoice.payment_failed | invoice.paid
    const resolved = resolveInvoiceSubscriptionDetails(obj);
    subscriptionId = resolved.subscriptionId;
    metadata = resolved.metadata;
    if (!subscriptionId) return null;
    stripeStatus = eventType === "invoice.payment_failed" ? "past_due" : "active";
    currentPeriodEndSec = readCurrentPeriodEndSec(obj);
  }

  const userId = readString(metadata?.user_id) ?? readString(obj.client_reference_id);
  const plan = readPlan(metadata?.plan);
  const isFounder = readBoolString(metadata?.is_founder) ?? (plan === "founder" ? true : null);
  const reservationId = readString(metadata?.reservation_id);
  const withdrawalWaivedAt = readString(metadata?.withdrawal_waived_at);

  const resourceKey = subscriptionId ?? checkoutSessionId ?? eventId;
  const payloadMinimal: StripeWebhookMinimalPayload = {
    eventId,
    eventType,
    eventCreatedSec,
    subscriptionId,
    customerId,
    checkoutSessionId,
    userId,
    plan,
    isFounder,
    reservationId,
    withdrawalWaivedAt,
    stripeStatus,
    cancelAtPeriodEnd,
    currentPeriodEndSec,
  };

  return {
    provider: "stripe",
    dedupKey: `evt:${eventId}`,
    eventType,
    resourceKey,
    payloadMinimal: payloadMinimal as unknown as Record<string, unknown>,
  };
}
