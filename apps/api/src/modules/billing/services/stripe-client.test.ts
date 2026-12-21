import { describe, expect, test } from "bun:test";
import type { Env } from "../../../config/env";
import { isPekuloError } from "../../../common/errors";
import { createStripeClient } from "./stripe-client";

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function configuredEnv(): Env {
  return {
    NODE_ENV: "test",
    STRIPE_SECRET_KEY: "test_stripe_key_value",
    STRIPE_API_BASE: "https://api.stripe.test",
    STRIPE_PRICE_FOUNDER_ANNUAL: "price_founder_49",
    STRIPE_PRICE_PLUS_ANNUAL: "price_plus_69",
    STRIPE_PRICE_PLUS_MONTHLY: "price_plus_799",
    STRIPE_APP_BASE_URL: "https://pekulo.app",
  } as unknown as Env;
}

describe("createStripeClient (story 14-4)", () => {
  test("creates a Checkout session with subscription metadata, Art. L.221-28 waiver, and idempotency key", async () => {
    let seenUrl = "";
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";

    const client = createStripeClient({
      env: configuredEnv(),
      fetchImpl: async (input, init) => {
        seenUrl = String(input);
        seenHeaders = (init?.headers ?? {}) as Record<string, string>;
        seenBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    });

    const result = await client.createCheckoutSession({
      userId: USER_A,
      email: "alex@pekulo.app",
      plan: "founder",
      withdrawalWaivedAt: "2026-12-20T18:00:00.000Z",
      reservationId: "fndr_1",
      expiresAtSec: 1_797_791_800,
      idempotencyKey: "checkout-fndr_1",
    });

    expect(result).toEqual({
      id: "cs_test_1",
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
    });
    expect(seenUrl).toBe("https://api.stripe.test/v1/checkout/sessions");
    expect(seenHeaders["Idempotency-Key"]).toBe("checkout-fndr_1");
    expect(seenHeaders["Authorization"]).toBe("Bearer test_stripe_key_value");
    const params = new URLSearchParams(seenBody);
    expect(params.get("mode")).toBe("subscription");
    expect(params.get("line_items[0][price]")).toBe("price_founder_49");
    expect(params.get("client_reference_id")).toBe(USER_A);
    expect(params.get("metadata[is_founder]")).toBe("true");
    expect(params.get("metadata[withdrawal_waived_at]")).toBe("2026-12-20T18:00:00.000Z");
    expect(params.get("subscription_data[metadata][user_id]")).toBe(USER_A);
    expect(params.get("subscription_data[metadata][plan]")).toBe("founder");
    expect(params.get("success_url")).toBe(
      "https://pekulo.app/dashboard/parametres?billing=success",
    );
    expect(params.get("cancel_url")).toBe("https://pekulo.app/dashboard/parametres?billing=cancel");
    // Dynamic payment methods — never hardcode payment_method_types
    expect(params.get("payment_method_types[0]")).toBeNull();
  });

  test("cancels at period end for Settings 3-click cancel and treats 404 as idempotent on FR-50 immediate cancel", async () => {
    const calls: Array<{ url: string; method: string; body: string }> = [];
    const client = createStripeClient({
      env: configuredEnv(),
      fetchImpl: async (input, init) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = String(init?.body ?? "");
        calls.push({ url, method, body });
        if (method === "POST" && url.endsWith("/v1/subscriptions/sub_1")) {
          return new Response(
            JSON.stringify({
              id: "sub_1",
              status: "active",
              cancel_at_period_end: true,
              current_period_end: 1_829_326_000,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (method === "DELETE" && url.endsWith("/v1/subscriptions/sub_gone")) {
          return new Response(JSON.stringify({ error: { code: "resource_missing" } }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("{}", { status: 500 });
      },
    });

    const canceled = await client.cancelSubscriptionAtPeriodEnd("sub_1");
    expect(canceled.cancelAtPeriodEnd).toBe(true);
    expect(canceled.currentPeriodEnd?.toISOString()).toBe(
      new Date(1_829_326_000 * 1000).toISOString(),
    );

    // Idempotent 404 on immediate cancel during FR-50 retry
    await expect(client.cancelSubscriptionImmediately("sub_gone")).resolves.toBeUndefined();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST https://api.stripe.test/v1/subscriptions/sub_1",
      "DELETE https://api.stripe.test/v1/subscriptions/sub_gone",
    ]);
  });

  test("throws typed BILLING_NOT_CONFIGURED when STRIPE_SECRET_KEY is unset and BILLING_PROVIDER_UNAVAILABLE on 5xx", async () => {
    const unconfigured = createStripeClient({
      env: { NODE_ENV: "test", STRIPE_API_BASE: "https://api.stripe.test" } as unknown as Env,
    });
    expect(unconfigured.isConfigured()).toBe(false);
    try {
      await unconfigured.createBillingPortalSession("cus_1");
      throw new Error("expected throw");
    } catch (err) {
      expect(isPekuloError(err) && err.code).toBe("BILLING_NOT_CONFIGURED");
    }

    const failing = createStripeClient({
      env: configuredEnv(),
      fetchImpl: async () => new Response("upstream down", { status: 503 }),
    });
    try {
      await failing.createBillingPortalSession("cus_1");
      throw new Error("expected throw");
    } catch (err) {
      expect(isPekuloError(err) && err.code).toBe("BILLING_PROVIDER_UNAVAILABLE");
    }
  });
});
