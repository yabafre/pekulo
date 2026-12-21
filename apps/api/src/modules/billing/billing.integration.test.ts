import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import { extractRequestId } from "../../common/errors";
import { mapErrorToOrpcResponse } from "../../platform/http/error-mapper";
import { mountOrpc, type PekuloRpcRouter } from "../../platform/http/orpc-mount";
import { createJwtVerifier } from "../../platform/security";
import { createBillingRouter } from "./billing.routes";
import { createBillingService, type BillingService } from "./billing.service";
import type { BillingRepository } from "./billing.repository";
import type { GrantRecord } from "./billing.entitlement";
import type { StripeClient } from "./services/stripe-client";

const SECRET = "billing-integration-secret-at-least-32-chars";
const ISSUER = "https://integration.supabase.co/auth/v1";
const AUDIENCE = "authenticated";
const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const PORT = 15240;

async function signFor(userId: string): Promise<string> {
  return new SignJWT({ email: `${userId}@pekulo.local` })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function makeStubBillingService(): BillingService {
  const grants: GrantRecord[] = [
    {
      id: "subg_a",
      userId: USER_A,
      provider: "stripe",
      externalSubscriptionId: "sub_user_a",
      externalCustomerId: "cus_user_a",
      plan: "founder",
      status: "active",
      isFounder: true,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
      graceUntil: null,
      withdrawalWaivedAt: new Date("2026-12-20T18:00:00.000Z"),
      providerEventAt: new Date("2026-12-20T18:00:00.000Z"),
      lastProviderEventId: "evt_a",
    },
  ];
  const repo: BillingRepository = {
    async listGrantsForUser(userId) {
      return grants.filter((g) => g.userId === userId);
    },
    async findGrantByProviderSub(provider, extSubId) {
      return (
        grants.find((g) => g.provider === provider && g.externalSubscriptionId === extSubId) ?? null
      );
    },
    async countOccupiedFounderSpots() {
      return grants.filter((g) => g.isFounder && g.status === "active").length;
    },
    async reserveFounderSpot(input) {
      return {
        outcome: "reserved",
        reservation: {
          id: "fndr_b",
          userId: input.userId,
          stripeSessionId: null,
          status: "reserved",
          withdrawalWaivedAt: input.withdrawalWaivedAt,
          expiresAt: input.expiresAt,
        },
      };
    },
    async attachStripeSessionToReservation() {},
    async releaseFounderReservation() {},
    async markFounderReservationConverted() {},
    async markFounderReservationExpiredBySession() {},
    async sweepExpiredFounderReservations() {
      return 0;
    },
    async upsertGrant(input) {
      const g: GrantRecord = { id: "subg_new", ...input };
      grants.push(g);
      return g;
    },
    async updateGrantCancellationForUser(input) {
      const g = grants.find(
        (row) =>
          row.userId === input.userId &&
          row.externalSubscriptionId === input.externalSubscriptionId,
      );
      if (!g) return null;
      g.cancelAtPeriodEnd = input.cancelAtPeriodEnd;
      return g;
    },
  };
  const stripeClient: StripeClient = {
    isConfigured: () => true,
    createCheckoutSession: async () => ({
      id: "cs_b_1",
      url: "https://checkout.stripe.com/c/pay/cs_b_1",
    }),
    createBillingPortalSession: async (customerId) => ({
      url: `https://billing.stripe.com/p/session/${customerId}`,
    }),
    cancelSubscriptionAtPeriodEnd: async (subId) => ({
      id: subId,
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date("2027-12-20T18:00:00.000Z"),
    }),
    cancelSubscriptionImmediately: async () => undefined,
  };
  return createBillingService({ repository: repo, stripeClient, pastDueGraceDays: 10 });
}

let handle: { stop: () => Promise<void> } | undefined;
let baseUrl = "";

async function rpc(method: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${baseUrl}/rpc/v1/billing/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ json: body }),
  });
}

beforeAll(async () => {
  const jwtVerifier = createJwtVerifier({ secret: SECRET, issuer: ISSUER, audience: AUDIENCE });
  const router = createBillingRouter({ service: makeStubBillingService() });
  const app = new Elysia().onError(({ error, set }) => {
    const mapped = mapErrorToOrpcResponse(error, extractRequestId(error) ?? crypto.randomUUID());
    set.status = mapped.status;
    return mapped.body;
  });
  mountOrpc(app, { jwtVerifier, orpcRouter: { billing: router } as PekuloRpcRouter });
  app.listen({ port: PORT, hostname: "127.0.0.1" });
  handle = {
    stop: async () => {
      await app.stop();
    },
  };
  baseUrl = `http://127.0.0.1:${PORT}`;
});

afterAll(async () => {
  await handle?.stop();
});

describe("/rpc/v1/billing HTTP boundary & multi-tenant isolation (story 14-4, AC-5)", () => {
  test("rejects unauthenticated requests with 401", async () => {
    const res = await rpc("getEntitlement", undefined);
    expect(res.status).toBe(401);
  });

  test("isolates entitlements, portal, and cancellation between User A and User B", async () => {
    const tokA = await signFor(USER_A);
    const tokB = await signFor(USER_B);

    const entA = (await (await rpc("getEntitlement", undefined, tokA)).json()) as {
      json: { hasPlus: boolean; isFounder: boolean; activeGrant: unknown };
    };
    const entB = (await (await rpc("getEntitlement", undefined, tokB)).json()) as {
      json: { hasPlus: boolean; isFounder: boolean; activeGrant: unknown };
    };
    expect(entA.json.hasPlus).toBe(true);
    expect(entA.json.isFounder).toBe(true);
    expect(entB.json.hasPlus).toBe(false);
    expect(entB.json.activeGrant).toBeNull();

    // User B cannot open portal or cancel User A's subscription -> typed 404 SUBSCRIPTION_NOT_FOUND
    const { isORPCErrorJson } = await import("@orpc/client");
    const portalB = await rpc("createPortalSession", undefined, tokB);
    expect(portalB.status).toBe(404);
    const portalBInner = ((await portalB.json()) as { json: unknown }).json;
    expect(isORPCErrorJson(portalBInner)).toBe(true);
    expect((portalBInner as { code: string }).code).toBe("SUBSCRIPTION_NOT_FOUND");

    const cancelB = await rpc("cancelSubscription", undefined, tokB);
    expect(cancelB.status).toBe(404);
    const cancelBInner = ((await cancelB.json()) as { json: unknown }).json;
    expect(isORPCErrorJson(cancelBInner)).toBe(true);
    expect((cancelBInner as { code: string }).code).toBe("SUBSCRIPTION_NOT_FOUND");

    // User A cannot start a duplicate checkout -> typed 409 SUBSCRIPTION_ALREADY_ACTIVE
    const dupA = await rpc(
      "createCheckoutSession",
      { plan: "founder", withdrawalWaiverAccepted: true },
      tokA,
    );
    expect(dupA.status).toBe(409);
    const dupAInner = ((await dupA.json()) as { json: unknown }).json;
    expect(isORPCErrorJson(dupAInner)).toBe(true);
    expect((dupAInner as { code: string }).code).toBe("SUBSCRIPTION_ALREADY_ACTIVE");

    // User A cancels their own subscription cleanly
    const cancelA = await rpc("cancelSubscription", undefined, tokA);
    expect(cancelA.status).toBe(200);
    const cancelAJson = (await cancelA.json()) as {
      json: { canceled: boolean; cancelAtPeriodEnd: boolean };
    };
    expect(cancelAJson.json.canceled).toBe(true);
    expect(cancelAJson.json.cancelAtPeriodEnd).toBe(true);
  });
});
