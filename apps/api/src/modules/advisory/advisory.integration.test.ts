// oRPC HTTP-boundary proof for the private advisory access gate (story 12-1,
// ADR-0016 §4). Boots a real Elysia app with the real mountOrpc + RPCHandler
// + jose HS256 verifier + the real advisory router and service, pointed at
// an in-memory repository.
//
// Why a fake repository (no real DB): the repo's integration-test convention
// is a boundary test; the repository's `where: { userId }` guard is enforced
// by pekulo/no-prisma-query-without-user-id and RLS is asserted by the live
// db:rls-audit probe. What this catches that the unit tests do not:
//   - the gate runs before every handler (AC-1, AC-3)
//   - the ban is effective on the NEXT request, with no cached pass (AC-3)
//   - the JWT subject reaches the service (AC-2, AC-4)
//   - each error crosses the RPC envelope as a typed 403/400
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Elysia } from "elysia";
import { SignJWT } from "jose";
import type { AdvisorySnapshot } from "@pekulo/types";
import type { AdvisoryAccessEntry } from "@pekulo/validators";
import { extractRequestId, PekuloError } from "../../common/errors";
import { mapErrorToOrpcResponse } from "../../platform/http/error-mapper";
import { mountOrpc, type PekuloRpcRouter } from "../../platform/http/orpc-mount";
import { createJwtVerifier } from "../../platform/security";
import type { AdvisoryAccessRepository } from "./advisory.repository";
import { createAdvisoryRouter } from "./advisory.routes";
import { createAdvisoryService } from "./advisory.service";
import type { AdvisoryAnalysisService } from "./advisory-analysis.service";
import type { AdvisoryLlmService } from "./advisory-llm.service";
import { advisorySnapshotFixture } from "./advisory.test-fixtures";

const SECRET = "integration-secret-at-least-32-chars-long-aaaa";
const ISSUER = "https://integration.supabase.co/auth/v1";
const AUDIENCE = "authenticated";
// RFC 4122 v4 — version nibble `4`, variant nibble `8`.
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_ACTIVE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER_BANNED = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER_MEMBER = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const USER_UNKNOWN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
// PORT_BASE picked clear of sibling suites (hypothesis 13900, accounts 14160,
// llm 14360, holdings 14500, compass 14700, milestones 14900, settings 15100,
// settings export 15300).
const PORT_BASE = 15500;

function entry(userId: string, status: "active" | "banned"): AdvisoryAccessEntry {
  const stamp = "2026-10-27T10:00:00.000Z";
  return {
    userId,
    status,
    grantedBy: status === "active" ? OWNER : null,
    grantedAt: status === "active" ? stamp : null,
    bannedAt: status === "banned" ? stamp : null,
    updatedAt: stamp,
  };
}

class InMemoryAdvisoryRepository implements AdvisoryAccessRepository {
  readonly rows = new Map<string, AdvisoryAccessEntry>();
  statusReads = 0;

  async getAccessStatus(userId: string): Promise<"active" | "banned" | null> {
    this.statusReads += 1;
    return this.rows.get(userId)?.status ?? null;
  }

  async getEntry(userId: string): Promise<AdvisoryAccessEntry | null> {
    return this.rows.get(userId) ?? null;
  }

  async list(): Promise<AdvisoryAccessEntry[]> {
    return [...this.rows.values()];
  }

  async grant(userId: string, grantedBy: string): Promise<AdvisoryAccessEntry> {
    const base = entry(userId, "active");
    const row = { ...base, grantedBy, grantedAt: base.updatedAt };
    this.rows.set(userId, row);
    return row;
  }

  async ban(userId: string): Promise<AdvisoryAccessEntry> {
    const previous = this.rows.get(userId);
    const row = {
      ...entry(userId, "banned"),
      grantedBy: previous?.grantedBy ?? null,
      grantedAt: previous?.grantedAt ?? null,
    };
    this.rows.set(userId, row);
    return row;
  }
}

const repository = new InMemoryAdvisoryRepository();
let snapshotReads = 0;
const analysis: AdvisoryAnalysisService = {
  async getSnapshot() {
    snapshotReads += 1;
    return advisorySnapshotFixture();
  },
};

let llmCalls = 0;
let nextLlmError: PekuloError | null = null;
const llm: AdvisoryLlmService = {
  async generateAnalysis(userId) {
    if (nextLlmError) {
      const err = nextLlmError;
      nextLlmError = null;
      throw err;
    }
    llmCalls += 1;
    return {
      id: "advs_integ_1",
      userId,
      snapshotVersion: 1,
      model: "mistral-small",
      provider: "mistral",
      createdAt: "2026-10-27T10:00:00.000Z",
      updatedAt: "2026-10-27T10:00:00.000Z",
      sessionData: {
        snapshot: advisorySnapshotFixture(),
        analysis: {
          overview: "Integ overview",
          strengths: ["Strength 1"],
          risks: ["Risk 1"],
          allocationAdvice: "Advice",
          recommendations: [],
        },
        generatedAt: "2026-10-27T10:00:00.000Z",
      },
    };
  },
  async getLatestSession() {
    return null;
  },
  async listSessions() {
    return { sessions: [], totalCount: 0 };
  },
};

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

let appHandle: { stop: () => Promise<void> } | undefined;
let baseUrl = "";

async function call(method: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${baseUrl}/rpc/v1/advisory/${method}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ json: body }),
  });
}

beforeAll(async () => {
  repository.rows.set(USER_ACTIVE, entry(USER_ACTIVE, "active"));
  repository.rows.set(USER_MEMBER, entry(USER_MEMBER, "active"));
  repository.rows.set(USER_BANNED, entry(USER_BANNED, "banned"));

  const jwtVerifier = createJwtVerifier({ secret: SECRET, issuer: ISSUER, audience: AUDIENCE });
  const service = createAdvisoryService({
    repository,
    ownerUserIds: new Set([OWNER]),
  });
  const router = createAdvisoryRouter({ service, analysis, llm });
  const orpcRouter: PekuloRpcRouter = { advisory: router };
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
  appHandle = { stop: async () => void (await app.stop()) };
});

afterAll(async () => {
  await appHandle?.stop();
  appHandle = undefined;
});

describe("advisory /rpc/v1/advisory HTTP boundary (story 12-1)", () => {
  test("AC-1 — non-allowlisted caller is 403 in < 100 ms and the handler never runs", async () => {
    const token = await signFor(USER_UNKNOWN);
    const before = repository.statusReads;
    const started = performance.now();
    const res = await call("status", {}, token);
    const elapsed = performance.now() - started;

    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
    expect(elapsed).toBeLessThan(100);
    // One read is the gate. A second read would mean getStatus ran and the
    // request computed access data after the gate had already said no.
    expect(repository.statusReads - before).toBe(1);
  });

  test("AC-2 — an active allowlisted caller passes the gate", async () => {
    const res = await call("status", {}, await signFor(USER_ACTIVE));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { json: { access: string; owner: boolean } };
    expect(body.json).toEqual({ access: "active", owner: false });
  });

  test("AC-3 — a ban rejects the very next request with the same token", async () => {
    const token = await signFor(USER_ACTIVE);
    const allowed = await call("status", {}, token);
    expect(allowed.status).toBe(200);

    const banned = await call("ban", { userId: USER_ACTIVE }, await signFor(OWNER));
    expect(banned.status).toBe(200);

    const denied = await call("status", {}, token);
    expect(denied.status).toBe(403);
    const body = (await denied.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
  });

  test("AC-4 — re-granting restores access on the next request", async () => {
    const token = await signFor(USER_BANNED);
    const denied = await call("status", {}, token);
    expect(denied.status).toBe(403);

    const granted = await call("grant", { userId: USER_BANNED }, await signFor(OWNER));
    expect(granted.status).toBe(200);

    const restored = await call("status", {}, token);
    expect(restored.status).toBe(200);
    const body = (await restored.json()) as { json: { access: string; owner: boolean } };
    expect(body.json).toEqual({ access: "active", owner: false });
  });

  test("AC-8 — the owner is implicitly allowed and sees their own status", async () => {
    const res = await call("status", {}, await signFor(OWNER));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { json: { access: string; owner: boolean } };
    expect(body.json).toEqual({ access: "active", owner: true });
  });

  test("AC-8 — the owner can list the allowlist", async () => {
    const res = await call("list", {}, await signFor(OWNER));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { json: AdvisoryAccessEntry[] };
    expect(body.json.map((row) => row.userId)).toContain(USER_MEMBER);
  });

  test("AC-8 — an active non-owner cannot list or grant", async () => {
    const token = await signFor(USER_MEMBER);
    const list = await call("list", {}, token);
    expect(list.status).toBe(403);
    expect(((await list.json()) as { json: { code: string } }).json.code).toBe("FORBIDDEN");

    const grant = await call("grant", { userId: USER_UNKNOWN }, token);
    expect(grant.status).toBe(403);
  });

  test("AC-8 — the owner cannot grant or ban another owner", async () => {
    const res = await call("ban", { userId: OWNER }, await signFor(OWNER));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { json: { code: string } }).json.code).toBe("BAD_REQUEST");
  });

  test("AC-8 — no JWT is 401 before the gate reads anything", async () => {
    const before = repository.statusReads;
    const res = await call("status", {});
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe("UNAUTHORIZED");
    expect(repository.statusReads).toBe(before);
  });
});

// AC-4 (verbatim from story 12-2-advisory-analysis-engine:20):
//   Given a caller who is neither an owner nor an active allowlisted user, When they
//   request the snapshot, Then the API answers 403 `FORBIDDEN` before any accounts,
//   holdings, equity, compass or monthly read and before any engine computation runs;
//   an active allowlisted caller receives 200.

describe("advisory snapshot /rpc/v1/advisory HTTP boundary (story 12-2)", () => {
  test("AC-4 — an unknown caller is 403 and the engine never runs", async () => {
    repository.rows.delete(USER_UNKNOWN);
    const before = snapshotReads;

    const res = await call("snapshot", {}, await signFor(USER_UNKNOWN));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
    expect(snapshotReads).toBe(before);
  });

  test("AC-4 — a banned caller is 403 and the engine never runs", async () => {
    repository.rows.set(USER_BANNED, entry(USER_BANNED, "banned"));
    const before = snapshotReads;

    const res = await call("snapshot", {}, await signFor(USER_BANNED));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
    expect(snapshotReads).toBe(before);
  });

  test("AC-1 — an active allowlisted caller receives the snapshot", async () => {
    repository.rows.set(USER_MEMBER, entry(USER_MEMBER, "active"));
    const before = snapshotReads;

    const res = await call("snapshot", {}, await signFor(USER_MEMBER));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { json: AdvisorySnapshot };
    expect(body.json.wealth.totalEur).toBe(276_000);
    expect(body.json.portfolio?.holdingsCount).toBe(1);
    expect(snapshotReads).toBe(before + 1);
  });
});

// AC-5 (verbatim from story 12-3:21):
//   Given the new advisory procedures (generateAnalysis, getLatestSession, listSessions),
//   When called via /rpc/v1/advisory, Then they inherit the access gate from story 12-1
//   (403 for non-allowlisted or banned users) before any snapshot or LLM call is triggered.

describe("advisory LLM procedures /rpc/v1/advisory HTTP boundary (story 12-3)", () => {
  test("AC-5 — an unknown caller is 403 on generateAnalysis and LLM never runs", async () => {
    repository.rows.delete(USER_UNKNOWN);
    const before = llmCalls;

    const res = await call("generateAnalysis", {}, await signFor(USER_UNKNOWN));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
    expect(llmCalls).toBe(before);
  });

  test("AC-5 — a banned caller is 403 on generateAnalysis and LLM never runs", async () => {
    repository.rows.set(USER_BANNED, entry(USER_BANNED, "banned"));
    const before = llmCalls;

    const res = await call("generateAnalysis", {}, await signFor(USER_BANNED));

    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("FORBIDDEN");
    expect(llmCalls).toBe(before);
  });

  test("AC-5 — an active allowlisted caller receives the analysis session", async () => {
    repository.rows.set(USER_MEMBER, entry(USER_MEMBER, "active"));
    const before = llmCalls;

    const res = await call("generateAnalysis", {}, await signFor(USER_MEMBER));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { json: { id: string } };
    expect(body.json.id).toBe("advs_integ_1");
    expect(llmCalls).toBe(before + 1);
  });

  test("AC-5 — getLatestSession and listSessions reject unauthenticated and unknown callers", async () => {
    const unauthLatest = await call("getLatestSession", {});
    expect(unauthLatest.status).toBe(401);

    const unknownLatest = await call("getLatestSession", {}, await signFor(USER_UNKNOWN));
    expect(unknownLatest.status).toBe(403);

    const unknownList = await call("listSessions", {}, await signFor(USER_UNKNOWN));
    expect(unknownList.status).toBe(403);
  });

  test("story 13-1 AC-3 — generateAnalysis maps LLM_OPT_IN_REQUIRED to HTTP 403 over oRPC", async () => {
    repository.rows.set(USER_MEMBER, entry(USER_MEMBER, "active"));
    nextLlmError = new PekuloError(
      "LLM_OPT_IN_REQUIRED",
      "advisory analysis requires explicit third-party LLM opt-in (NFR-13)",
    );

    const res = await call("generateAnalysis", { forceRefresh: true }, await signFor(USER_MEMBER));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { json: { code: string; message: string } };
    expect(body.json.code).toBe("LLM_OPT_IN_REQUIRED");
  });

  test("story 13-1 AC-2 — generateAnalysis maps posture BAD_REQUEST to HTTP 400 over oRPC", async () => {
    repository.rows.set(USER_MEMBER, entry(USER_MEMBER, "active"));
    nextLlmError = new PekuloError("BAD_REQUEST", "Advisory provider posture check failed");

    const res = await call("generateAnalysis", { forceRefresh: false }, await signFor(USER_MEMBER));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { json: { code: string } };
    expect(body.json.code).toBe("BAD_REQUEST");
  });
});
