// Story 13-3 (ADR-0022) — AC-2: route → bucket resolution and hashed userId
// logging on 429 inside mountOrpc.
// AC-2 (verbatim from story 13-3-api-cors-and-rate-limiting:24-25):
//   Given an authenticated user exceeding their per-minute quota on /rpc/v1/*
//   (120/60s), GET /v1/export (5/60s), /rpc/v1/advisory/* (10/60s),
//   /rpc/v1/bankaggregator/refreshConnection (10/60s), or POST
//   /internal/llm/attest (60/60s), When the next request arrives, Then apps/api
//   returns HTTP 429 with a Retry-After header (and canonical oRPC error body
//   code: "RATE_LIMITED" on oRPC / /v1/export) without throttling other users
//   sharing the same Vercel egress IP.
//   (c) structured oRPC request logs emit the 16-hex hashed user ID (never the
//   raw UUID and never "anonymous") on authenticated 429 responses (NFR-25).
import { describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { implement } from "@orpc/server";
import { advisoryContract, bankAggregatorContract, hypothesisContract } from "@pekulo/contracts";
import { hashUserId } from "../../common/security-primitives/hash-user-id";
import type { JwtVerifier } from "../security";
import { mapErrorToOrpcResponse } from "./error-mapper";
import { mountOrpc, resolveRpcRateLimitBucket, type PekuloRpcRouter } from "./orpc-mount";
import { RateLimitedError, createUserRateLimiter } from "./rate-limit";

describe("resolveRpcRateLimitBucket", () => {
  test("maps sensitive procedures to tighter buckets and others to default", () => {
    expect(resolveRpcRateLimitBucket("bankaggregator.refreshConnection")).toBe("bank_refresh");
    expect(resolveRpcRateLimitBucket("advisory.generateAnalysis")).toBe("advisory");
    expect(resolveRpcRateLimitBucket("advisory.snapshot")).toBe("advisory");
    expect(resolveRpcRateLimitBucket("hypothesis.get")).toBe("default");
    expect(resolveRpcRateLimitBucket("bankaggregator.listConnections")).toBe("default");
  });
});

describe("mountOrpc rate limiting (story 13-3 / AC-2)", () => {
  test("returns 429 + Retry-After for user A while user B passes, and logs hashed userId", async () => {
    const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    const jwtVerifier: JwtVerifier = {
      verify: async (token) => ({
        sub: token === "tok-a" ? USER_A : USER_B,
        email: `${token}@pekulo.app`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    };

    const hypImpl = implement(hypothesisContract).$context<{
      userId: string;
      email: string | null;
    }>();
    const advImpl = implement(advisoryContract).$context<{
      userId: string;
      email: string | null;
    }>();
    const bankImpl = implement(bankAggregatorContract).$context<{
      userId: string;
      email: string | null;
    }>();

    const orpcRouter: PekuloRpcRouter = {
      hypothesis: hypImpl.router({
        get: hypImpl.get.handler(async () => {
          throw new Error("unused");
        }),
        save: hypImpl.save.handler(async () => {
          throw new Error("unused");
        }),
        recordProjection: hypImpl.recordProjection.handler(async () => {
          throw new Error("unused");
        }),
        getProjection: hypImpl.getProjection.handler(async () => {
          throw new Error("unused");
        }),
      }),
      advisory: advImpl.router({
        status: advImpl.status.handler(async () => ({
          access: "active" as const,
          owner: false,
        })),
        grant: advImpl.grant.handler(async () => {
          throw new Error("unused");
        }),
        ban: advImpl.ban.handler(async () => {
          throw new Error("unused");
        }),
        list: advImpl.list.handler(async () => []),
        snapshot: advImpl.snapshot.handler(async () => {
          throw new Error("unused");
        }),
        generateAnalysis: advImpl.generateAnalysis.handler(async () => {
          throw new Error("unused");
        }),
        getLatestSession: advImpl.getLatestSession.handler(async () => null),
        listSessions: advImpl.listSessions.handler(async () => ({ sessions: [], totalCount: 0 })),
      }),
      bankaggregator: bankImpl.router({
        initiateConnection: bankImpl.initiateConnection.handler(async () => {
          throw new Error("unused");
        }),
        completeConnection: bankImpl.completeConnection.handler(async () => {
          throw new Error("unused");
        }),
        listConnections: bankImpl.listConnections.handler(async () => []),
        refreshConnection: bankImpl.refreshConnection.handler(async () => ({
          fetched: 0,
          persisted: 0,
          skipped: 0,
          lastRefreshedAt: new Date().toISOString(),
        })),
        renameConnection: bankImpl.renameConnection.handler(async () => {
          throw new Error("unused");
        }),
        revokeConnection: bankImpl.revokeConnection.handler(async () => ({ ok: true as const })),
        reconnectConnection: bankImpl.reconnectConnection.handler(async () => ({
          connectUrl: "https://example.com",
        })),
      }),
    };

    const userRateLimiter = createUserRateLimiter({
      budgets: {
        default: { maxRequests: 10, windowMs: 60_000 },
        advisory: { maxRequests: 1, windowMs: 60_000 },
      },
    });

    const app = new Elysia().onError(({ error, set }) => {
      const mapped = mapErrorToOrpcResponse(error, "req-test");
      if (error instanceof RateLimitedError) {
        set.headers["retry-after"] = String(error.retryAfterSeconds);
      }
      set.status = mapped.status;
      return mapped.body;
    });
    mountOrpc(app, { jwtVerifier, orpcRouter, userRateLimiter });

    const logs: string[] = [];
    const realLog = console.log;
    console.log = (...args: unknown[]) => void logs.push(args.map(String).join(" "));
    try {
      const firstA = await app.handle(
        new Request("http://localhost/rpc/v1/advisory/status", {
          method: "POST",
          headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(firstA.status).toBe(200);

      const secondA = await app.handle(
        new Request("http://localhost/rpc/v1/advisory/status", {
          method: "POST",
          headers: { authorization: "Bearer tok-a", "content-type": "application/json" },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(secondA.status).toBe(429);
      expect(Number(secondA.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
      const body429 = (await secondA.json()) as { code: string; status: number };
      expect(body429.code).toBe("RATE_LIMITED");
      expect(body429.status).toBe(429);

      // User B on the same IP is unaffected.
      const firstB = await app.handle(
        new Request("http://localhost/rpc/v1/advisory/status", {
          method: "POST",
          headers: { authorization: "Bearer tok-b", "content-type": "application/json" },
          body: JSON.stringify({ json: {} }),
        }),
      );
      expect(firstB.status).toBe(200);
    } finally {
      console.log = realLog;
    }

    const log429 = logs
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .find((entry) => entry?.status === 429);
    expect(log429).toBeDefined();
    expect(log429?.errorCode).toBe("RATE_LIMITED");
    expect(log429?.userId).toBe(hashUserId(USER_A));
    expect(JSON.stringify(log429)).not.toContain(USER_A);
  });
});
