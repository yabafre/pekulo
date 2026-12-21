import { describe, expect, test } from "bun:test";
import { parseStripeWebhookEnvelope } from "./stripe-webhook-envelope";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("parseStripeWebhookEnvelope (story 14-4, ADR-0022)", () => {
  test("extracts strictly non-PII checkout.session.completed envelope keyed by evt:<id>", () => {
    const envelope = parseStripeWebhookEnvelope({
      id: "evt_cs_1",
      type: "checkout.session.completed",
      created: 1_797_790_000,
      data: {
        object: {
          id: "cs_test_1",
          mode: "subscription",
          subscription: "sub_123",
          customer: "cus_123",
          customer_email: "alex@pekulo.app",
          customer_details: { name: "Alex Secret", email: "alex@pekulo.app" },
          client_reference_id: USER_A,
          metadata: {
            user_id: USER_A,
            plan: "founder",
            is_founder: "true",
            reservation_id: "fndr_1",
            withdrawal_waived_at: "2026-12-20T18:00:00.000Z",
          },
        },
      },
    });

    expect(envelope).not.toBeNull();
    expect(envelope!.provider).toBe("stripe");
    expect(envelope!.dedupKey).toBe("evt:evt_cs_1");
    expect(envelope!.resourceKey).toBe("sub_123");
    expect(envelope!.eventType).toBe("checkout.session.completed");
    // Zero PII in stored envelope
    const serialized = JSON.stringify(envelope!.payloadMinimal);
    expect(serialized).not.toContain("alex@pekulo.app");
    expect(serialized).not.toContain("Alex Secret");
    expect(envelope!.payloadMinimal).toEqual({
      eventId: "evt_cs_1",
      eventType: "checkout.session.completed",
      eventCreatedSec: 1_797_790_000,
      subscriptionId: "sub_123",
      customerId: "cus_123",
      checkoutSessionId: "cs_test_1",
      userId: USER_A,
      plan: "founder",
      isFounder: true,
      reservationId: "fndr_1",
      withdrawalWaivedAt: "2026-12-20T18:00:00.000Z",
      stripeStatus: "active",
      cancelAtPeriodEnd: false,
      currentPeriodEndSec: null,
    });
  });

  test("extracts invoice.payment_failed and customer.subscription.deleted envelopes", () => {
    const failed = parseStripeWebhookEnvelope({
      id: "evt_inv_fail_1",
      type: "invoice.payment_failed",
      created: 1_797_791_000,
      data: {
        object: {
          id: "in_123",
          subscription: "sub_123",
          customer: "cus_123",
          customer_email: "alex@pekulo.app",
          parent: {
            subscription_details: {
              subscription: "sub_123",
              metadata: { user_id: USER_A, plan: "founder", is_founder: "true" },
            },
          },
        },
      },
    });
    expect(failed!.dedupKey).toBe("evt:evt_inv_fail_1");
    expect(failed!.resourceKey).toBe("sub_123");
    expect(failed!.payloadMinimal.subscriptionId).toBe("sub_123");
    expect(JSON.stringify(failed!.payloadMinimal)).not.toContain("alex@pekulo.app");

    const deleted = parseStripeWebhookEnvelope({
      id: "evt_sub_del_1",
      type: "customer.subscription.deleted",
      created: 1_797_792_000,
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          status: "canceled",
          cancel_at_period_end: false,
          current_period_end: 1_829_326_000,
          metadata: { user_id: USER_A, plan: "founder", is_founder: "true" },
        },
      },
    });
    expect(deleted!.resourceKey).toBe("sub_123");
    expect(deleted!.payloadMinimal.stripeStatus).toBe("canceled");
    expect(deleted!.payloadMinimal.currentPeriodEndSec).toBe(1_829_326_000);
  });

  test("ignores non-actionable Stripe event types and malformed payloads (lesson 2026-05-30)", () => {
    expect(
      parseStripeWebhookEnvelope({
        id: "evt_other_1",
        type: "charge.succeeded",
        created: 1_797_790_000,
        data: { object: { id: "ch_1" } },
      }),
    ).toBeNull();

    expect(
      parseStripeWebhookEnvelope({
        id: "evt_bad_1",
        type: "checkout.session.completed",
        created: 1_797_790_000,
        data: { object: { id: "cs_1", mode: "payment" } },
      }),
    ).toBeNull();
  });
});
