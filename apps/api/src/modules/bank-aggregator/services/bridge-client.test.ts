// AC-1 / AC-2 / AC-5 (verbatim from story 5-6-bridge-connector):
//   AC-1 — completeConnection persists a BankConnection row from a valid Bridge
//          OAuth callback (?code + ?state). The provider exchangeCode delivers
//          the token pair + providerItemId.
//   AC-2 — refreshConnection fetches transactions via since=<ISO> dedup.
//   AC-5 — getItem returns the current item state for SCA-skip logic.
//
// Tests use a globalThis.fetch mock — no real Bridge calls. Synthetic env keys.

import { test, expect, beforeAll, afterAll, mock } from "bun:test";
import { hashUserId } from "../../../common/security-primitives/hash-user-id";
import type { Env } from "../../../config/env";
import { createBridgeProvider } from "./bridge-client";

const env = {
  BRIDGE_API_BASE: "https://api.bridgeapi.io",
  BRIDGE_API_VERSION: "2025-01-15",
  BRIDGE_CLIENT_ID: "fake-client",
  BRIDGE_CLIENT_SECRET: "fake-secret",
} as unknown as Env;

const originalFetch = globalThis.fetch;

const fetchMock = mock(async (url: string | URL | Request, init?: RequestInit) => {
  const u =
    typeof url === "string"
      ? new URL(url)
      : url instanceof URL
        ? url
        : new URL((url as Request).url);
  const path = u.pathname;
  if (path === "/v3/aggregation/connect-sessions") {
    return new Response(
      JSON.stringify({ id: "session-1", url: "https://connect.bridgeapi.io/session/1" }),
      { status: 200 },
    );
  }
  if (path === "/v3/aggregation/authorization/token") {
    return new Response(
      JSON.stringify({
        access_token: "a",
        refresh_token: "r",
        item_id: 42,
        expires_at: "2026-08-25T00:00:00Z",
      }),
      { status: 200 },
    );
  }
  if (path === "/v3/aggregation/accounts") {
    return new Response(
      JSON.stringify({
        resources: [
          {
            id: 11,
            name: "Compte courant SG",
            iban: "FR7630003035411234567890144",
            provider_id: 574,
            balance: 1234.56,
            type: "checking",
            currency_code: "EUR",
          },
          {
            id: 12,
            name: "Livret A",
            iban: "FR7630003035419876543210188",
            provider_id: 574,
            balance: 5000,
            type: "savings",
            currency_code: "EUR",
          },
        ],
      }),
      { status: 200 },
    );
  }
  if (path === "/v3/aggregation/users") {
    if (init?.method === "POST") {
      return new Response(
        JSON.stringify({ uuid: "bridge-uuid-fresh", external_user_id: "u-pekulo" }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        resources: [{ uuid: "bridge-uuid-existing", external_user_id: "u-pekulo" }],
      }),
      { status: 200 },
    );
  }
  // Items endpoint covers both GET (state) and DELETE (revoke).
  if (path.startsWith("/v3/aggregation/items/")) {
    if (init?.method === "DELETE") {
      return new Response("{}", { status: 200 });
    }
    return new Response(
      JSON.stringify({
        id: 42,
        status_code: 0,
        status_code_info: "ok",
        authentication_expires_at: "2026-08-25T00:00:00Z",
      }),
      { status: 200 },
    );
  }
  if (path.endsWith("/transactions")) {
    // account_id 11 belongs to the item (the /accounts mock returns 11 + 12),
    // so it survives listTransactions' account-set filter. No `pagination`
    // field → single page.
    return new Response(
      JSON.stringify({
        resources: [
          {
            id: 1,
            account_id: 11,
            amount: -25.5,
            clean_description: "CB Carrefour",
            provider_description: "PAIEMENT CB CARREFOUR 1234",
            category_id: 100,
            date: "2026-05-26",
            updated_at: "2026-05-26T10:00:00Z",
          },
        ],
      }),
      { status: 200 },
    );
  }
  return new Response("", { status: 404 });
});

beforeAll(() => {
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  fetchMock.mockClear();
});

test("createConnectSession returns connectUrl + sessionId", async () => {
  const p = createBridgeProvider({ env });
  const session = await p.createConnectSession({
    userUuid: "bridge-user-uuid-1",
    userEmail: "fred@x",
  });
  expect(session.connectUrl).toContain("connect.bridgeapi.io");
  expect(session.sessionId).toBe("session-1");
});

test("listTransactions mints user-Bearer + maps clean_description as label (incomplete-mock fix)", async () => {
  const p = createBridgeProvider({ env });
  const { transactions, latestUpdatedAt } = await p.listTransactions({
    userUuid: "bridge-user-uuid-1",
    providerItemId: "42",
    since: null,
  });
  expect(transactions.length).toBe(1);
  expect(transactions[0]?.amount).toBe(-25.5);
  // Post-review aped-review (anti-pattern 4 fix): asserts the v3 field name
  // is read, not the stale pre-v3 `description`.
  expect(transactions[0]?.label).toBe("CB Carrefour");
  expect(latestUpdatedAt?.toISOString()).toBe("2026-05-26T10:00:00.000Z");
});

// Regression — Bridge /transactions ignores item_id (confirmed live 2026-05-28).
// listTransactions MUST keep only rows whose account_id belongs to the queried
// item (resolved via /accounts, which honors item_id) — otherwise a 2-bank user
// gets item B's transactions when refreshing item A.
test("listTransactions filters out transactions from accounts that don't belong to the item", async () => {
  const localFetch = mock(async (url: string | URL | Request) => {
    const u = typeof url === "string" ? new URL(url) : new URL((url as Request).url);
    if (u.pathname === "/v3/aggregation/authorization/token") {
      return new Response(JSON.stringify({ access_token: "a", expires_at: null }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/accounts") {
      // Item 42 owns accounts 11 + 12 only.
      return new Response(JSON.stringify({ resources: [{ id: 11 }, { id: 12 }] }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/transactions") {
      // Bridge returns the FULL user set regardless of item_id: 11 (ours),
      // 999 (another item — must be dropped).
      return new Response(
        JSON.stringify({
          resources: [
            {
              id: 1,
              account_id: 11,
              amount: -10,
              clean_description: "Ours",
              category_id: null,
              date: "2026-05-26",
              updated_at: "2026-05-26T10:00:00Z",
            },
            {
              id: 2,
              account_id: 999,
              amount: -20,
              clean_description: "Other item",
              category_id: null,
              date: "2026-05-26",
              updated_at: "2026-05-26T11:00:00Z",
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response("", { status: 404 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const p = createBridgeProvider({ env });
    const { transactions, latestUpdatedAt } = await p.listTransactions({
      userUuid: "u",
      providerItemId: "42",
      since: null,
    });
    expect(transactions.map((t) => t.providerAccountId)).toEqual(["11"]);
    // latestUpdatedAt is over the FILTERED rows only — the 11:00 row (account
    // 999) must not leak into the connection's dedup cursor.
    expect(latestUpdatedAt?.toISOString()).toBe("2026-05-26T10:00:00.000Z");
  } finally {
    globalThis.fetch = prev;
  }
});

// Regression — the old client capped at limit=500 and ignored `next_uri`,
// silently dropping older transactions. listTransactions MUST follow the cursor.
test("listTransactions follows the next_uri cursor across pages", async () => {
  let transactionsCalls = 0;
  const localFetch = mock(async (url: string | URL | Request) => {
    const u = typeof url === "string" ? new URL(url) : new URL((url as Request).url);
    if (u.pathname === "/v3/aggregation/authorization/token") {
      return new Response(JSON.stringify({ access_token: "a", expires_at: null }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/accounts") {
      return new Response(JSON.stringify({ resources: [{ id: 11 }, { id: 12 }] }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/transactions") {
      transactionsCalls += 1;
      if (!u.searchParams.get("after")) {
        return new Response(
          JSON.stringify({
            resources: [
              {
                id: 1,
                account_id: 11,
                amount: -10,
                clean_description: "Page1",
                category_id: null,
                date: "2026-05-26",
                updated_at: "2026-05-26T10:00:00Z",
              },
            ],
            pagination: { next_uri: "/v3/aggregation/transactions?after=cursor1&limit=500" },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          resources: [
            {
              id: 2,
              account_id: 12,
              amount: -20,
              clean_description: "Page2",
              category_id: null,
              date: "2026-05-27",
              updated_at: "2026-05-27T10:00:00Z",
            },
          ],
          pagination: { next_uri: null },
        }),
        { status: 200 },
      );
    }
    return new Response("", { status: 404 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const p = createBridgeProvider({ env });
    const { transactions } = await p.listTransactions({
      userUuid: "u",
      providerItemId: "42",
      since: null,
    });
    expect(transactionsCalls).toBe(2); // followed the cursor exactly once
    expect(transactions.map((t) => t.providerTransactionId).sort()).toEqual(["1", "2"]);
  } finally {
    globalThis.fetch = prev;
  }
});

// Bug-fix 2026-06-12 — MAX_PAGES truncation must NOT be permanent loss.
// A history longer than the per-tick page cap (MAX_PAGES=100) used to warn +
// drop the unfetched (older) pages while the service still stamped the watermark
// at the NEWEST updated_at → the dropped pages were never re-windowed. The
// client now reports { truncated:true, oldestUpdatedAt } so the caller resumes
// the older slice with `until = oldestUpdatedAt`. This test proves:
//   (a) a >100-page history truncates with truncated:true + a correct floor;
//   (b) re-querying with until=oldestUpdatedAt fetches the remaining rows
//       with truncated:false → no transaction is permanently lost.
test("listTransactions reports truncated + oldestUpdatedAt past MAX_PAGES; resumes via `until` (no permanent loss)", async () => {
  const MAX_PAGES = 100;
  const PAGE_LIMIT = 500;
  const TOTAL_PAGES = MAX_PAGES + 5; // 5 pages beyond the per-tick cap.
  // Reverse-chronological by updated_at: page p (0-based) is newer than page
  // p+1. Build a deterministic descending clock: page 0 newest, last page
  // oldest. One row per page keeps the fixture light while still exercising the
  // cursor + cap. The row's updated_at decreases by the page index.
  const baseMs = Date.parse("2030-01-01T00:00:00.000Z");
  const pageUpdatedAt = (page: number) => new Date(baseMs - page * 60_000).toISOString();

  const untilSeen: Array<string | null> = [];
  const localFetch = mock(async (url: string | URL | Request) => {
    const u = typeof url === "string" ? new URL(url) : new URL((url as Request).url);
    if (u.pathname === "/v3/aggregation/authorization/token") {
      return new Response(JSON.stringify({ access_token: "a", expires_at: null }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/accounts") {
      return new Response(JSON.stringify({ resources: [{ id: 11 }] }), { status: 200 });
    }
    if (u.pathname === "/v3/aggregation/transactions") {
      const until = u.searchParams.get("until");
      untilSeen.push(until);
      // `after` carries the cursor page index inside one slice; absent on the
      // first page of a slice. The slice's first page is bounded above by
      // `until` (the caller's resume bound) — translate it into a starting
      // page index so the second slice continues below the first slice's floor.
      const sliceStartPage = until ? Math.round((baseMs - Date.parse(until)) / 60_000) + 1 : 0;
      const cursorOffset = u.searchParams.get("after") ? Number(u.searchParams.get("after")) : 0;
      const page = sliceStartPage + cursorOffset;
      if (page >= TOTAL_PAGES) {
        return new Response(JSON.stringify({ resources: [], pagination: { next_uri: null } }), {
          status: 200,
        });
      }
      const isLastEver = page === TOTAL_PAGES - 1;
      const next = isLastEver
        ? null
        : `/v3/aggregation/transactions?after=${cursorOffset + 1}&limit=${PAGE_LIMIT}${
            until ? `&until=${encodeURIComponent(until)}` : ""
          }`;
      return new Response(
        JSON.stringify({
          resources: [
            {
              id: page + 1,
              account_id: 11,
              amount: -1,
              clean_description: `Txn page ${page}`,
              category_id: null,
              date: "2030-01-01",
              updated_at: pageUpdatedAt(page),
            },
          ],
          pagination: { next_uri: next },
        }),
        { status: 200 },
      );
    }
    return new Response("", { status: 404 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const p = createBridgeProvider({ env });

    // Slice 1 — first tick, no `until`. Caps at MAX_PAGES, truncated:true.
    const slice1 = await p.listTransactions({ userUuid: "u", providerItemId: "42", since: null });
    expect(slice1.truncated).toBe(true);
    expect(slice1.transactions).toHaveLength(MAX_PAGES);
    // Floor reached this slice = the oldest of the 100 newest pages (page 99).
    expect(slice1.oldestUpdatedAt?.toISOString()).toBe(pageUpdatedAt(MAX_PAGES - 1));
    // Newest = page 0.
    expect(slice1.latestUpdatedAt?.toISOString()).toBe(pageUpdatedAt(0));

    // Slice 2 — resume with until = the slice-1 floor. Fetches the remaining 5
    // pages and finishes (truncated:false). No row from the tail was lost.
    const slice2 = await p.listTransactions({
      userUuid: "u",
      providerItemId: "42",
      since: null,
      until: slice1.oldestUpdatedAt,
    });
    // The resume slice sent `until = slice-1 floor` to Bridge.
    expect(untilSeen).toContain(slice1.oldestUpdatedAt!.toISOString());
    expect(slice2.truncated).toBe(false);
    expect(slice2.transactions).toHaveLength(TOTAL_PAGES - MAX_PAGES);

    // Completeness: the two slices together cover every page id with no gap.
    const ids = [...slice1.transactions, ...slice2.transactions]
      .map((t) => Number(t.providerTransactionId))
      .sort((a, b) => a - b);
    expect(ids).toEqual(Array.from({ length: TOTAL_PAGES }, (_v, i) => i + 1));
  } finally {
    globalThis.fetch = prev;
  }
});

test("listAccounts maps Bridge v3 flat-REST response → ProviderBankAccount[]", async () => {
  const p = createBridgeProvider({ env });
  const accounts = await p.listAccounts({
    userUuid: "bridge-user-uuid-1",
    providerItemId: "42",
  });
  expect(accounts).toHaveLength(2);
  expect(accounts[0]).toMatchObject({
    providerAccountId: "11",
    accountName: "Compte courant SG",
    kind: "checking",
    currency: "EUR",
    balance: 1234.56,
  });
  // Stable dedup key = IBAN (story 5-7 FIX 2026-05-28) — survives reconnects
  // where the volatile providerAccountId changes.
  expect(accounts[0]?.accountKey).toBe("iban:FR7630003035411234567890144");
  expect(accounts[1]?.kind).toBe("savings");
});

test("revokeItem fires DELETE against /v3/aggregation/items/<id>", async () => {
  const p = createBridgeProvider({ env });
  await p.revokeItem({ userUuid: "bridge-user-uuid-1", providerItemId: "42" });
  const seenUrls = fetchMock.mock.calls.map((c) => String(c[0]));
  expect(seenUrls.some((u) => u.endsWith("/v3/aggregation/items/42"))).toBe(true);
});

test("getItem returns status_code + authentication_expires_at for SCA decisions (AC-5)", async () => {
  const p = createBridgeProvider({ env });
  const state = await p.getItem({ userUuid: "bridge-user-uuid-1", providerItemId: "42" });
  expect(state.statusCode).toBe(0);
  expect(state.statusMessage).toBe("ok");
  expect(state.authenticationExpiresAt?.toISOString()).toBe("2026-08-25T00:00:00.000Z");
});

test("createUser is idempotent on Bridge HTTP 409 (existing user)", async () => {
  // Override the fetchMock just for this test — 409 path with list filter
  // fallback recovers the existing uuid.
  const localFetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    const u =
      typeof url === "string"
        ? new URL(url)
        : url instanceof URL
          ? url
          : new URL((url as Request).url);
    if (u.pathname === "/v3/aggregation/users") {
      if (init?.method === "POST") {
        return new Response(JSON.stringify({ message: "user already exists" }), { status: 409 });
      }
      return new Response(
        JSON.stringify({
          resources: [{ uuid: "bridge-uuid-existing", external_user_id: "u-pekulo" }],
        }),
        { status: 200 },
      );
    }
    return new Response("", { status: 404 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const p = createBridgeProvider({ env });
    const r = await p.createUser({ externalUserId: "u-pekulo" });
    expect(r.providerUserUuid).toBe("bridge-uuid-existing");
  } finally {
    globalThis.fetch = prev;
  }
});

test("createBridgeProvider throws bank-provider-unavailable when CLIENT_ID missing", async () => {
  const noEnv = { ...env, BRIDGE_CLIENT_ID: undefined } as unknown as Env;
  const p = createBridgeProvider({ env: noEnv });
  await expect(p.createConnectSession({ userUuid: "x", userEmail: "y@z" })).rejects.toThrow(
    /not configured/i,
  );
});

// Story 6-10 (FR-65, AC-2) — the bank/institution logo. Providers is app-level
// (Client-Id/Secret only, NO user Bearer) per docs/ressources/Bridge
// API.postman_collection.json → "Get a single provider" GET /v3/providers/:id,
// response { id, images: { logo } }. A 404 (unknown provider) → null so the
// caller negative-caches and falls through to the category icon.
test("getProviderLogo returns images.logo (app-level, no Bearer); 404 → null", async () => {
  const calls: string[] = [];
  const localFetch = mock(async (url: string | URL | Request) => {
    const u = typeof url === "string" ? url : (url as Request).url;
    calls.push(u);
    if (u.endsWith("/v3/providers/574")) {
      return new Response(JSON.stringify({ id: 574, images: { logo: "https://web/sg.png" } }), {
        status: 200,
      });
    }
    // Real Bridge 404 carries a JSON error envelope — `req` parses it.
    return new Response(JSON.stringify({ errors: [{ code: "not_found" }] }), { status: 404 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    expect(await provider.getProviderLogo("574")).toEqual({ logoUrl: "https://web/sg.png" });
    expect(await provider.getProviderLogo("999")).toEqual({ logoUrl: null });
    // App-level: no user-Bearer mint round-trip on the Providers path.
    expect(calls.some((u) => u.includes("/authorization/token"))).toBe(false);
  } finally {
    globalThis.fetch = prev;
  }
});

test("getProviderLogo: a 404 with an EMPTY body resolves to null (not a throw)", async () => {
  // Bridge can answer an unknown provider_id with a bodyless 404; `req` must not
  // call res.json() unconditionally (that would throw → bankProviderUnavailable
  // → the bank logo silently never caches). Defensive parse → { logoUrl: null }.
  const localFetch = mock(async () => new Response("", { status: 404 }));
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    expect(await provider.getProviderLogo("404empty")).toEqual({ logoUrl: null });
  } finally {
    globalThis.fetch = prev;
  }
});

// ───── Story 11-2 (AC-6) — provider-side erasure ────────────────────────
// AC-6 (verbatim from story 11-2-account-deletion:19):
//   Given a user holding at least one Bridge bank connection, When they delete
//   their account, Then the Bridge user is deleted at the provider
//   (`DELETE /v3/aggregation/users/{uuid}`) before any local row is removed.

test("deleteUser: DELETE /v3/aggregation/users/{uuid}, app credentials, no user Bearer", async () => {
  const seen: Array<{ url: string; method: string; hasBearer: boolean }> = [];
  const localFetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: typeof url === "string" ? url : String(url),
      method: init?.method ?? "GET",
      hasBearer: new Headers(init?.headers).has("Authorization"),
    });
    return new Response("", { status: 204 });
  });
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    await provider.deleteUser({ userUuid: "bridge-uuid-1" });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toContain("/v3/aggregation/users/bridge-uuid-1");
    expect(seen[0]!.method).toBe("DELETE");
    // App-level call like createUser: minting a user token for the user we
    // are deleting would be circular.
    expect(seen[0]!.hasBearer).toBe(false);
  } finally {
    globalThis.fetch = prev;
  }
});

test("deleteUser: a 404 is SUCCESS — the user is already gone", async () => {
  const localFetch = mock(async () => new Response("", { status: 404 }));
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    expect(await provider.deleteUser({ userUuid: "bridge-uuid-1" })).toBeUndefined();
  } finally {
    globalThis.fetch = prev;
  }
});

test("deleteUser: any other non-2xx throws bankProviderUnavailable", async () => {
  const localFetch = mock(async () => new Response("", { status: 500 }));
  const prev = globalThis.fetch;
  globalThis.fetch = localFetch as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    await expect(provider.deleteUser({ userUuid: "bridge-uuid-1" })).rejects.toThrow(
      "bank provider unavailable",
    );
  } finally {
    globalThis.fetch = prev;
  }
});

test("createUser 409 error paths scrub raw externalUserId from messages (NFR-25)", async () => {
  const RAW_USER = "3f6c1a52-9b1e-4c4e-8f43-1d2b7a9e0c11";
  const prev = globalThis.fetch;

  // Case A: list filter returns 500 — query string carrying external_user_id must be stripped.
  globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === "POST") return new Response("{}", { status: 409 });
    return new Response("upstream down", { status: 500 });
  }) as unknown as typeof fetch;
  try {
    const provider = createBridgeProvider({ env });
    let errMsg = "";
    try {
      await provider.createUser({ externalUserId: RAW_USER });
    } catch (err) {
      errMsg = err instanceof Error ? err.message : String(err);
    }
    expect(errMsg).toContain("/v3/aggregation/users → 500");
    expect(errMsg).not.toContain(RAW_USER);

    // Case B: list filter returns 0 matches — message carries hashUserId, never raw UUID.
    globalThis.fetch = mock(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") return new Response("{}", { status: 409 });
      return new Response(JSON.stringify({ resources: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    let errMsg2 = "";
    try {
      await provider.createUser({ externalUserId: RAW_USER });
    } catch (err) {
      errMsg2 = err instanceof Error ? err.message : String(err);
    }
    expect(errMsg2).toContain(`userIdHash=${hashUserId(RAW_USER)}`);
    expect(errMsg2).not.toContain(RAW_USER);
  } finally {
    globalThis.fetch = prev;
  }
});
