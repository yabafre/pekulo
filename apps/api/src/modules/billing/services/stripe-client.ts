// apps/api/src/modules/billing/services/stripe-client.ts
// Story 14-4 (ADR-0021). Outbound Stripe REST API v1 client over native fetch.
//
// Security & operational invariants:
//   - STRIPE_SECRET_KEY lives only in Dokploy env (apps/api), never logged.
//   - Every call uses AbortSignal.timeout(STRIPE_FETCH_TIMEOUT_MS) so FR-50
//     deletion stays bounded within NFR-7 (< 60 s).
//   - Error messages carry method + safe path + status only — never response
//     bodies or card/PII fields.
//   - Redirect URLs derive strictly from server-configured STRIPE_APP_BASE_URL
//     (zero client-controlled redirect URLs / open-redirect surface).
//   - Never hardcodes payment_method_types (Stripe dynamic payment methods).

import type { BillingCheckoutPlan } from "@pekulo/validators";
import type { Env } from "../../../config/env";
import { billingNotConfigured, billingProviderUnavailable } from "../billing.errors";

/** Per-request timeout for Stripe REST API calls (consumed by FR-50 deletion budget). */
export const STRIPE_FETCH_TIMEOUT_MS = 5_000;
const STRIPE_API_VERSION = "2025-02-24.acacia";

export interface CreateStripeCheckoutParams {
  userId: string;
  email: string | null;
  customerId?: string | null;
  plan: BillingCheckoutPlan;
  withdrawalWaivedAt: string;
  reservationId?: string | null;
  expiresAtSec?: number | null;
  idempotencyKey: string;
}

export interface StripeCheckoutSessionResponse {
  id: string;
  url: string;
}

export interface StripeBillingPortalSessionResponse {
  url: string;
}

export interface StripeCancelAtPeriodEndResponse {
  id: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: Date | null;
}

export interface StripeClient {
  isConfigured(): boolean;
  createCheckoutSession(params: CreateStripeCheckoutParams): Promise<StripeCheckoutSessionResponse>;
  createBillingPortalSession(customerId: string): Promise<StripeBillingPortalSessionResponse>;
  cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<StripeCancelAtPeriodEndResponse>;
  cancelSubscriptionImmediately(subscriptionId: string): Promise<void>;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function resolvePriceId(env: Env, plan: BillingCheckoutPlan): string {
  const map: Record<BillingCheckoutPlan, string | undefined> = {
    founder: env.STRIPE_PRICE_FOUNDER_ANNUAL,
    plus_annual: env.STRIPE_PRICE_PLUS_ANNUAL,
    plus_monthly: env.STRIPE_PRICE_PLUS_MONTHLY,
  };
  const priceId = map[plan];
  if (!priceId) {
    throw billingNotConfigured(`Stripe price ID missing for plan "${plan}"`);
  }
  return priceId;
}

function resolveAppBaseUrl(env: Env): string {
  if (env.STRIPE_APP_BASE_URL) {
    return env.STRIPE_APP_BASE_URL.replace(/\/$/, "");
  }
  if (env.NODE_ENV === "production") {
    throw billingNotConfigured("STRIPE_APP_BASE_URL is required in production");
  }
  return "http://localhost:3002";
}

function parsePeriodEnd(raw: unknown): Date | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return new Date(raw * 1000);
  }
  return null;
}

export function createStripeClient(args: { env: Env; fetchImpl?: FetchLike }): StripeClient {
  const { env } = args;
  const fetchFn: FetchLike = args.fetchImpl ?? ((url, init) => fetch(url, init));
  const apiBase = env.STRIPE_API_BASE.replace(/\/$/, "");

  function requireSecretKey(): string {
    if (!env.STRIPE_SECRET_KEY) {
      throw billingNotConfigured("STRIPE_SECRET_KEY is not set");
    }
    return env.STRIPE_SECRET_KEY;
  }

  async function requestStripe<T>(
    method: "POST" | "DELETE" | "GET",
    path: string,
    opts: {
      form?: URLSearchParams;
      idempotencyKey?: string;
      allowNotFound?: boolean;
    } = {},
  ): Promise<{ status: number; data: T | null }> {
    const secretKey = requireSecretKey();
    const url = `${apiBase}${path}`;
    const safePath = path.split("?")[0] ?? path;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${secretKey}`,
      "Stripe-Version": STRIPE_API_VERSION,
      Accept: "application/json",
    };
    if (opts.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
    if (opts.idempotencyKey) {
      headers["Idempotency-Key"] = opts.idempotencyKey;
    }

    try {
      const response = await fetchFn(url, {
        method,
        headers,
        body: opts.form ? opts.form.toString() : undefined,
        signal: AbortSignal.timeout(STRIPE_FETCH_TIMEOUT_MS),
      });

      if (opts.allowNotFound && response.status === 404) {
        return { status: 404, data: null };
      }

      if (!response.ok) {
        throw billingProviderUnavailable(`stripe ${method} ${safePath} -> ${response.status}`);
      }

      const text = await response.text();
      if (!text) return { status: response.status, data: null };
      return { status: response.status, data: JSON.parse(text) as T };
    } catch (err) {
      if (err instanceof Error && err.name === "PekuloError") throw err;
      if (err instanceof Error && err.name === "TimeoutError") {
        throw billingProviderUnavailable(
          `stripe ${method} ${safePath} timed out after ${STRIPE_FETCH_TIMEOUT_MS}ms`,
          err,
        );
      }
      throw billingProviderUnavailable(`stripe ${method} ${safePath} failed`, err);
    }
  }

  return {
    isConfigured() {
      return Boolean(
        env.STRIPE_SECRET_KEY &&
        (env.STRIPE_PRICE_FOUNDER_ANNUAL ||
          env.STRIPE_PRICE_PLUS_ANNUAL ||
          env.STRIPE_PRICE_PLUS_MONTHLY),
      );
    },

    async createCheckoutSession(params) {
      const priceId = resolvePriceId(env, params.plan);
      const appBase = resolveAppBaseUrl(env);
      const isFounder = params.plan === "founder";

      const form = new URLSearchParams();
      form.set("mode", "subscription");
      form.set("line_items[0][price]", priceId);
      form.set("line_items[0][quantity]", "1");
      form.set("client_reference_id", params.userId);
      form.set("success_url", `${appBase}/dashboard/parametres?billing=success`);
      form.set("cancel_url", `${appBase}/dashboard/parametres?billing=cancel`);
      form.set("allow_promotion_codes", "false");

      if (params.customerId) {
        form.set("customer", params.customerId);
      } else if (params.email) {
        form.set("customer_email", params.email);
      }

      if (params.expiresAtSec) {
        form.set("expires_at", String(params.expiresAtSec));
      }

      const metadataEntries: Array<[string, string]> = [
        ["user_id", params.userId],
        ["plan", params.plan],
        ["is_founder", isFounder ? "true" : "false"],
        ["withdrawal_waived_at", params.withdrawalWaivedAt],
      ];
      if (params.reservationId) {
        metadataEntries.push(["reservation_id", params.reservationId]);
      }

      for (const [k, v] of metadataEntries) {
        form.set(`metadata[${k}]`, v);
        form.set(`subscription_data[metadata][${k}]`, v);
      }

      const { data } = await requestStripe<{ id?: unknown; url?: unknown }>(
        "POST",
        "/v1/checkout/sessions",
        { form, idempotencyKey: params.idempotencyKey },
      );

      if (!data || typeof data.id !== "string" || typeof data.url !== "string") {
        throw billingProviderUnavailable("stripe checkout session response missing id or url");
      }

      return { id: data.id, url: data.url };
    },

    async createBillingPortalSession(customerId) {
      const appBase = resolveAppBaseUrl(env);
      const form = new URLSearchParams();
      form.set("customer", customerId);
      form.set("return_url", `${appBase}/dashboard/parametres`);

      const { data } = await requestStripe<{ url?: unknown }>(
        "POST",
        "/v1/billing_portal/sessions",
        { form },
      );

      if (!data || typeof data.url !== "string") {
        throw billingProviderUnavailable("stripe portal session response missing url");
      }
      return { url: data.url };
    },

    async cancelSubscriptionAtPeriodEnd(subscriptionId) {
      const form = new URLSearchParams();
      form.set("cancel_at_period_end", "true");

      const { data } = await requestStripe<{
        id?: unknown;
        status?: unknown;
        cancel_at_period_end?: unknown;
        current_period_end?: unknown;
        items?: { data?: Array<{ current_period_end?: unknown }> };
      }>("POST", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, { form });

      if (!data || typeof data.id !== "string") {
        throw billingProviderUnavailable("stripe subscription cancel response missing id");
      }

      const periodEnd =
        parsePeriodEnd(data.current_period_end) ??
        parsePeriodEnd(data.items?.data?.[0]?.current_period_end);

      return {
        id: data.id,
        status: typeof data.status === "string" ? data.status : "active",
        cancelAtPeriodEnd: data.cancel_at_period_end === true,
        currentPeriodEnd: periodEnd,
      };
    },

    async cancelSubscriptionImmediately(subscriptionId) {
      await requestStripe("DELETE", `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        allowNotFound: true,
      });
    },
  };
}
