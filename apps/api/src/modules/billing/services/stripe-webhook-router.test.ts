import { describe, expect, mock, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Env } from "../../../config/env";
import type { EnqueueWebhookInput, WebhookInboxEnqueuer } from "../../../platform/webhooks";
import { createStripeWebhookRouter } from "./stripe-webhook-router";

const SECRET = "stripe-router-test-secret-14-4";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function signBody(body: string, tsSec = Math.floor(Date.now() / 1000)): string {
  const sig = createHmac("sha256", SECRET).update(`${tsSec}.${body}`).digest("hex");
  return `t=${tsSec},v1=${sig}`;
}

describe("createStripeWebhookRouter (story 14-4, AC-2 / NFR-33)", () => {
  test("returns 401 with zero DB writes on invalid or missing signature", async () => {
    const enqueue = mock(async (_input: EnqueueWebhookInput) => ({ inserted: true, id: "whk_1" }));
    const onEnqueued = mock(() => {});
    const router = createStripeWebhookRouter({
      env: { STRIPE_WEBHOOK_SECRET: SECRET } as unknown as Env,
      inbox: { enqueue } as WebhookInboxEnqueuer,
      onEnqueued,
    });

    const body = JSON.stringify({
      id: "evt_1",
      type: "customer.subscription.deleted",
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "sub_1", status: "canceled" } },
    });

    const res = await router.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": `t=${Math.floor(Date.now() / 1000)},v1=${"0".repeat(64)}`,
        },
        body,
      }),
    );

    expect(res.status).toBe(401);
    expect(enqueue).not.toHaveBeenCalled();
    expect(onEnqueued).not.toHaveBeenCalled();
  });

  test("returns 413 on bodies exceeding 256 KB before HMAC verification", async () => {
    const enqueue = mock(async (_input: EnqueueWebhookInput) => ({ inserted: true, id: "whk_1" }));
    const router = createStripeWebhookRouter({
      env: { STRIPE_WEBHOOK_SECRET: SECRET } as unknown as Env,
      inbox: { enqueue } as WebhookInboxEnqueuer,
    });

    const oversized = "x".repeat(260_000);
    const res = await router.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: oversized,
      }),
    );

    expect(res.status).toBe(413);
    expect(enqueue).not.toHaveBeenCalled();
  });

  test("persists verified actionable event to webhook_inbox before returning 204 and kicks drainer", async () => {
    const captured: EnqueueWebhookInput[] = [];
    const onEnqueued = mock(() => {});
    const router = createStripeWebhookRouter({
      env: { STRIPE_WEBHOOK_SECRET: SECRET } as unknown as Env,
      inbox: {
        enqueue: async (input) => {
          captured.push(input);
          return { inserted: true, id: "whk_1" };
        },
      },
      onEnqueued,
    });

    const body = JSON.stringify({
      id: "evt_sub_1",
      type: "checkout.session.completed",
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: "cs_1",
          mode: "subscription",
          subscription: "sub_1",
          customer: "cus_1",
          metadata: { user_id: USER_A, plan: "founder", is_founder: "true" },
        },
      },
    });

    const res = await router.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": signBody(body),
        },
        body,
      }),
    );

    expect(res.status).toBe(204);
    expect(captured).toHaveLength(1);
    expect(captured[0]!.provider).toBe("stripe");
    expect(captured[0]!.dedupKey).toBe("evt:evt_sub_1");
    expect(onEnqueued).toHaveBeenCalledTimes(1);
  });

  test("returns 503 when webhook_inbox persistence fails so Stripe retries", async () => {
    const router = createStripeWebhookRouter({
      env: { STRIPE_WEBHOOK_SECRET: SECRET } as unknown as Env,
      inbox: {
        enqueue: async () => {
          throw new Error("db down");
        },
      },
    });

    const body = JSON.stringify({
      id: "evt_sub_fail",
      type: "customer.subscription.deleted",
      created: Math.floor(Date.now() / 1000),
      data: { object: { id: "sub_1", status: "canceled" } },
    });

    const res = await router.handle(
      new Request("http://localhost/internal/stripe/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": signBody(body),
        },
        body,
      }),
    );

    expect(res.status).toBe(503);
  });
});
