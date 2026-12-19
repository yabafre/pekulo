// apps/api/src/modules/hypothesis/hypothesis.integration.test.ts
// End-to-end wiring proof for the oRPC bridge — boots a real Elysia app
// with the real mountOrpc, real RPCHandler, real requireUserContext, real
// jwt-verifier (jose HS256), and the real hypothesis routes pointed at a
// stubbed in-memory service. The Prisma layer is unit-tested separately
// (hypothesis.service.test.ts); this file proves the HTTP boundary.
//
// What this catches that unit tests don't:
// - JWT verification + audience/issuer enforcement (AC-3 success branch)
// - Structured log shape for both success (200) and failure (401) paths (AC-1)
// - Wire body shape on UNAUTHORIZED (AC-3)
// - Round-trip type-safety: contract Zod runs on both ingress (input) and
//   egress (output), so a service returning a malformed payload is caught
// - requestId correlation: mount-side log + wire body share the same id

import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import { defaultHypotheses, type Hypotheses, type RecordProjectionInput } from "@pekulo/validators";
import { mapErrorToOrpcResponse } from "../../platform/http/error-mapper";
import { mountOrpc, type PekuloRpcRouter } from "../../platform/http/orpc-mount";
import { createJwtVerifier } from "../../platform/security";
import { extractRequestId } from "../../common/errors";
import { hashUserId } from "../../common/security-primitives/hash-user-id";
import { computeProjection } from "@pekulo/finance";
import { createHypothesisRouter } from "./hypothesis.routes";
import type { HypothesisService } from "./hypothesis.service";
import type { HypothesisProjection } from "@pekulo/types";

const SECRET = "integration-secret-at-least-32-chars-long-aaaa";
const ISSUER = "https://integration.supabase.co/auth/v1";
const AUDIENCE = "authenticated";
const USER_ID = "11111111-1111-1111-1111-111111111111";
const PORT_BASE = 13900;

async function signValid(): Promise<string> {
  return new SignJWT({ email: "alex@pekulo.app" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(USER_ID)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function inMemoryHypothesisService(): HypothesisService {
  const store = new Map<string, Hypotheses>();
  const projectionStore = new Map<string, RecordProjectionInput>();
  return {
    async get(userId: string) {
      return store.get(userId) ?? defaultHypotheses;
    },
    async save(userId: string, input: Hypotheses) {
      store.set(userId, input);
      return input;
    },
    async recordProjection(userId: string, input: RecordProjectionInput) {
      projectionStore.set(userId, input);
      return input;
    },
    async getProjection(userId: string, currentWealthEur: number) {
      // Mirrors the real service's fallback: no recorded projection → 0
      // contribution + the default rate/horizon (the curve never reads a clock).
      const p = projectionStore.get(userId);
      return computeProjection({
        currentWealthEur,
        monthlyContribution: p?.monthlyContribution ?? 0,
        annualRate: p?.perfEtfAnnuelle ?? defaultHypotheses.perfEtfAnnuelle,
        annualFeeDrag: p?.annualFeeDrag,
        inflationRate: p?.inflationRate,
        scenarioSpread: p?.scenarioSpread,
        horizonYears: p?.horizonYears ?? defaultHypotheses.horizonYears,
        displayMode: p?.displayMode,
      });
    },
  };
}

function captureStdout() {
  const original = console.log;
  const lines: string[] = [];
  console.log = (...args: unknown[]) => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  return {
    lines,
    restore: () => {
      console.log = original;
    },
  };
}

let appHandle: { stop: () => Promise<void> } | undefined;
let baseUrl = "";
let stdoutCapture: ReturnType<typeof captureStdout>;

beforeAll(async () => {
  stdoutCapture = captureStdout();
  const service = inMemoryHypothesisService();
  const router = createHypothesisRouter({ service });
  const orpcRouter: PekuloRpcRouter = { hypothesis: router };
  const jwtVerifier = createJwtVerifier({
    secret: SECRET,
    issuer: ISSUER,
    audience: AUDIENCE,
  });

  const port = PORT_BASE + Math.floor(Math.random() * 200);
  const app = new Elysia().onError(({ error, set }) => {
    const requestId = extractRequestId(error) ?? crypto.randomUUID();
    const mapped = mapErrorToOrpcResponse(error, requestId);
    set.status = mapped.status;
    return mapped.body;
  });
  mountOrpc(app, { jwtVerifier, orpcRouter });
  await new Promise<void>((resolve) => {
    app.listen({ port, hostname: "127.0.0.1" }, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${port}`;
  appHandle = {
    stop: async () => {
      await app.stop();
    },
  };
});

afterAll(async () => {
  await appHandle?.stop();
  stdoutCapture.restore();
});

describe("hypothesis bridge (integration)", () => {
  test("AC-3: missing Authorization → 401 + UNAUTHORIZED wire body + structured log", async () => {
    stdoutCapture.lines.length = 0;
    const res = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, { method: "POST" });
    expect(res.status).toBe(401);
    const body = (await res.json()) as { code: string; data: { requestId: string } };
    expect(body.code).toBe("UNAUTHORIZED");
    expect(body.data.requestId).toMatch(/^[0-9a-f-]{36}$/);
    // Mount-side log captured the same requestId that hits the wire.
    const log = stdoutCapture.lines
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .find((p) => p && p.event === "rpc.request");
    expect(log).toBeDefined();
    expect(log.requestId).toBe(body.data.requestId);
    expect(log.status).toBe(401);
    expect(log.errorCode).toBe("UNAUTHORIZED");
    expect(log.userId).toBe("anonymous");
    expect(log.route).toBe("hypothesis.get");
  });

  test("AC-3: malformed scheme → 401", async () => {
    const res = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, {
      method: "POST",
      headers: { Authorization: "not-a-bearer xyz" },
    });
    expect(res.status).toBe(401);
  });

  test("AC-3: garbled JWT → 401", async () => {
    const res = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, {
      method: "POST",
      headers: { Authorization: "Bearer eyInvalid.eyInvalid.eyInvalid" },
    });
    expect(res.status).toBe(401);
  });

  test("AC-3: wrong audience → 401 (defense-in-depth)", async () => {
    const wrongAudToken = await new SignJWT({ email: "alex@pekulo.app" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(USER_ID)
      .setIssuer(ISSUER)
      .setAudience("service_role")
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
      .sign(new TextEncoder().encode(SECRET));
    const res = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, {
      method: "POST",
      headers: { Authorization: `Bearer ${wrongAudToken}` },
    });
    expect(res.status).toBe(401);
  });

  test("AC-1 + AC-4: round-trip get → save → get persists, structured log carries 200", async () => {
    const token = await signValid();
    const headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    // oRPC RPC protocol wraps payloads in { "json": <data> } on both ingress
    // and egress. Unwrap responses + wrap mutation inputs accordingly.
    const unwrap = async (r: Response): Promise<Hypotheses> => {
      const body = (await r.json()) as { json: Hypotheses };
      return body.json;
    };

    // Initial GET → defaults (no row yet for this user in the in-memory store).
    const r1 = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, { method: "POST", headers });
    expect(r1.status).toBe(200);
    const got = await unwrap(r1);
    expect(got.objectif).toBe(defaultHypotheses.objectif);

    // SAVE bumped objectif.
    stdoutCapture.lines.length = 0;
    const updated: Hypotheses = { ...defaultHypotheses, objectif: 100001 };
    const r2 = await fetch(`${baseUrl}/rpc/v1/hypothesis/save`, {
      method: "POST",
      headers,
      body: JSON.stringify({ json: updated }),
    });
    expect(r2.status).toBe(200);
    const saved = await unwrap(r2);
    expect(saved.objectif).toBe(100001);

    // Mount-side structured log for the save: 200, route key, hashed userId
    // (NFR-25, story 13-2 — the raw UUID never reaches stdout).
    const saveLog = stdoutCapture.lines
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .find((p) => p && p.event === "rpc.request");
    expect(saveLog).toBeDefined();
    expect(saveLog.status).toBe(200);
    expect(saveLog.route).toBe("hypothesis.save");
    expect(saveLog.userId).toBe(hashUserId(USER_ID));
    expect(typeof saveLog.durationMs).toBe("number");
    expect(saveLog.durationMs).toBeGreaterThanOrEqual(0);
    // Success path emits no errorCode/reasonClass.
    expect(saveLog.errorCode).toBeUndefined();
    expect(saveLog.reasonClass).toBeUndefined();

    // Re-GET reflects the new objectif.
    const r3 = await fetch(`${baseUrl}/rpc/v1/hypothesis/get`, { method: "POST", headers });
    expect(r3.status).toBe(200);
    const reread = await unwrap(r3);
    expect(reread.objectif).toBe(100001);
  });

  test("AC-5 + AC-6: recordProjection → getProjection round-trips through the router", async () => {
    const headers = {
      Authorization: `Bearer ${await signValid()}`,
      "Content-Type": "application/json",
    };
    const projectionInput = {
      objectif: 800_000,
      horizonYears: 30,
      monthlyContribution: 1_000,
      perfEtfAnnuelle: 0.05,
    };
    // AC-6: a legacy 4-field write is accepted; the schema applies the real-euros
    // defaults, and the echo is a strict superset of the old shape.
    const expectedRecorded = {
      ...projectionInput,
      annualFeeDrag: 0,
      inflationRate: 0.02,
      scenarioSpread: 0.02,
      displayMode: "real",
    };

    // FR-57: record the four projection inputs — the write echoes them back.
    const recRes = await fetch(`${baseUrl}/rpc/v1/hypothesis/recordProjection`, {
      method: "POST",
      headers,
      body: JSON.stringify({ json: projectionInput }),
    });
    expect(recRes.status).toBe(200);
    const recorded = (await recRes.json()) as { json: typeof expectedRecorded };
    expect(recorded.json).toEqual(expectedRecorded);

    // FR-58: project the curve from current wealth + the recorded inputs. The
    // egress hypothesisProjectionSchema validates the payload on the way out.
    const projRes = await fetch(`${baseUrl}/rpc/v1/hypothesis/getProjection`, {
      method: "POST",
      headers,
      body: JSON.stringify({ json: { currentWealthEur: 60_000 } }),
    });
    expect(projRes.status).toBe(200);
    const projection = (await projRes.json()) as { json: HypothesisProjection };
    expect(projection.json.horizonYears).toBe(30);
    expect(projection.json.monthlyContribution).toBe(1_000);
    expect(projection.json.annualRate).toBe(0.05);
    expect(projection.json.points).toHaveLength(31);
    expect(projection.json.points[0]!.eur).toBe(60_000);
    expect(projection.json.finalEur).toBe(projection.json.points[30]!.eur);
  });

  test("AC-5 + AC-9: non-default real-euros fields round-trip through recordProjection → getProjection", async () => {
    const headers = {
      Authorization: `Bearer ${await signValid()}`,
      "Content-Type": "application/json",
    };
    const projectionInput = {
      objectif: 800_000,
      horizonYears: 20,
      monthlyContribution: 500,
      perfEtfAnnuelle: 0.06,
      annualFeeDrag: 0.005,
      inflationRate: 0.025,
      scenarioSpread: 0.015,
      displayMode: "nominal" as const,
    };

    const recRes = await fetch(`${baseUrl}/rpc/v1/hypothesis/recordProjection`, {
      method: "POST",
      headers,
      body: JSON.stringify({ json: projectionInput }),
    });
    expect(recRes.status).toBe(200);

    const projRes = await fetch(`${baseUrl}/rpc/v1/hypothesis/getProjection`, {
      method: "POST",
      headers,
      body: JSON.stringify({ json: { currentWealthEur: 100_000 } }),
    });
    expect(projRes.status).toBe(200);
    const projection = (await projRes.json()) as { json: HypothesisProjection };
    expect(projection.json.annualFeeDrag).toBe(0.005);
    expect(projection.json.inflationRate).toBe(0.025);
    expect(projection.json.scenarioSpread).toBe(0.015);
    expect(projection.json.displayMode).toBe("nominal");
    expect(projection.json.netRate).toBeCloseTo(0.055, 12);
    expect(projection.json.realRate).toBeCloseTo(1.055 / 1.025 - 1, 12);
    expect(projection.json.scenarios.pessimistic.annualRate).toBeCloseTo(0.045, 12);
    expect(projection.json.scenarios.pessimistic.netRate).toBeCloseTo(0.04, 12);
    expect(projection.json.scenarios.pessimistic.realRate).toBeCloseTo(1.04 / 1.025 - 1, 12);
    expect(projection.json.scenarios.realistic.annualRate).toBeCloseTo(0.06, 12);
    expect(projection.json.scenarios.realistic.netRate).toBeCloseTo(0.055, 12);
    expect(projection.json.scenarios.realistic.realRate).toBeCloseTo(1.055 / 1.025 - 1, 12);
    expect(projection.json.scenarios.optimistic.annualRate).toBeCloseTo(0.075, 12);
    expect(projection.json.scenarios.optimistic.netRate).toBeCloseTo(0.07, 12);
    expect(projection.json.scenarios.optimistic.realRate).toBeCloseTo(1.07 / 1.025 - 1, 12);
  });

  test("isolated stores: two parallel users don't bleed userIds across requests", async () => {
    const otherUserId = "22222222-2222-2222-2222-222222222222";
    const tokenA = await signValid();
    const tokenB = await new SignJWT({ email: "other@pekulo.app" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(otherUserId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 3600)
      .sign(new TextEncoder().encode(SECRET));

    stdoutCapture.lines.length = 0;
    const [respA, respB] = await Promise.all([
      fetch(`${baseUrl}/rpc/v1/hypothesis/get`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenA}` },
      }),
      fetch(`${baseUrl}/rpc/v1/hypothesis/get`, {
        method: "POST",
        headers: { Authorization: `Bearer ${tokenB}` },
      }),
    ]);
    expect(respA.status).toBe(200);
    expect(respB.status).toBe(200);

    const userIdsLogged = stdoutCapture.lines
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter((p) => p && p.event === "rpc.request")
      .map((p) => p.userId)
      .sort();
    expect(userIdsLogged).toEqual([hashUserId(USER_ID), hashUserId(otherUserId)].sort());
  });
});
