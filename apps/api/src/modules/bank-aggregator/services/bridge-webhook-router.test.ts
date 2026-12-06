// AC-1 (verbatim from story 13-4-durable-webhook-inbox:22):
//   Given a POST /internal/bridge/webhook carrying an invalid/missing HMAC
//   signature, an expired/missing t= header, a body > 256 KB, or malformed
//   JSON, When apps/api receives it, Then it returns HTTP 401 in < 100 ms
//   (or 413 for > 256 KB / 400 for malformed JSON) with zero rows written to
//   webhook_inbox and zero payload bytes logged.
// AC-2 (verbatim from story 13-4-durable-webhook-inbox:23-24):
//   Given a valid signed Bridge item.refreshed webhook, When apps/api returns
//   HTTP 204, Then a minimal non-PII envelope is already committed to
//   webhook_inbox via idempotent INSERT ... ON CONFLICT (provider, dedup_key)
//   DO NOTHING (returning HTTP 503 if Postgres fails — never 204 on
//   unpersisted work), and replaying the same payload with a modified t=
//   header computes the exact same body-derived dedup_key and is deduplicated
//   with no duplicate sync.

import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import type { Env } from "../../../config/env";
import type { EnqueueWebhookInput, WebhookInboxEnqueuer } from "../../../platform/webhooks";
import { createBridgeWebhookRouter } from "./bridge-webhook-router";

const SECRET = "fake-aaaaaaaaaaaaaaaaaaaaaaaa";

function makeEnv(): Env {
  return {
    BRIDGE_WEBHOOK_SIGNING_SECRET: SECRET,
    BRIDGE_WEBHOOK_SIGNING_SECRET_PREVIOUS: undefined,
  } as unknown as Env;
}

function makeMemoryEnqueuer() {
  const seen = new Set<string>();
  const persisted: EnqueueWebhookInput[] = [];
  const inbox: WebhookInboxEnqueuer = {
    async enqueue(input) {
      const key = `${input.provider}:${input.dedupKey}`;
      if (seen.has(key)) return { inserted: false, id: null };
      seen.add(key);
      persisted.push(input);
      return { inserted: true, id: `whk_${String(persisted.length).padStart(21, "0")}` };
    },
  };
  return { inbox, persisted };
}

function signBody(bodyStr: string, tsSec: number): string {
  const hex = createHmac("sha256", SECRET).update(bodyStr).digest("hex");
  return `t=${tsSec},v1=${hex}`;
}

describe("createBridgeWebhookRouter (story 13-4)", () => {
  test("AC-1: invalid signature → 401 within 100 ms with zero webhook_inbox writes and zero payload bytes logged", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    let kicked = 0;
    const router = createBridgeWebhookRouter({
      env: makeEnv(),
      inbox,
      onEnqueued: () => {
        kicked += 1;
      },
    });
    const warnLines: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnLines.push(args.map(String).join(" "));
    };
    const sentinel = "SECRET_IBAN_SENTINEL_12345";
    try {
      const startedAt = performance.now();
      const res = await router.handle(
        new Request("http://localhost/internal/bridge/webhook", {
          method: "POST",
          headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=deadbeef" },
          body: JSON.stringify({
            type: "item.refreshed",
            content: { item_id: 1, status_code: 0, iban: sentinel },
          }),
        }),
      );
      const elapsed = performance.now() - startedAt;
      expect(res.status).toBe(401);
      expect(elapsed).toBeLessThan(100);
      expect(persisted).toHaveLength(0);
      expect(kicked).toBe(0);
      expect(warnLines.length).toBeGreaterThan(0);
      expect(warnLines.join("\n")).not.toContain(sentinel);
    } finally {
      console.warn = origWarn;
    }
  });

  test("AC-1: valid signature over malformed JSON → 400 with zero webhook_inbox writes", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    const router = createBridgeWebhookRouter({ env: makeEnv(), inbox });
    const malformed = "{not-valid-json";
    const nowSec = Math.floor(Date.now() / 1000);
    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(malformed, nowSec),
        },
        body: malformed,
      }),
    );
    expect(res.status).toBe(400);
    expect(persisted).toHaveLength(0);
  });

  test("AC-2: valid signature commits minimal envelope BEFORE returning 204 and kicks drainer", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    let kicked = 0;
    const router = createBridgeWebhookRouter({
      env: makeEnv(),
      inbox,
      onEnqueued: () => {
        kicked += 1;
      },
    });
    const bodyStr = JSON.stringify({
      type: "item.refreshed",
      timestamp: 1700000000000,
      content: { item_id: 1, status_code: 0, iban: "FR7600000000000000000000000" },
    });
    const nowSec = Math.floor(Date.now() / 1000);

    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(bodyStr, nowSec),
        },
        body: bodyStr,
      }),
    );

    expect(res.status).toBe(204);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toEqual({
      provider: "bridge",
      dedupKey: "ts:item.refreshed:1:0:1700000000000",
      eventType: "item.refreshed",
      resourceKey: "1",
      payloadMinimal: { type: "item.refreshed", itemId: "1", statusCode: 0 },
    });
    expect(kicked).toBe(1);
  });

  test("AC-2: replayed request with modified t= header is deduplicated with no duplicate kick", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    let kicked = 0;
    const router = createBridgeWebhookRouter({
      env: makeEnv(),
      inbox,
      onEnqueued: () => {
        kicked += 1;
      },
    });
    const bodyStr = JSON.stringify({
      type: "item.refreshed",
      content: { item_id: 42, status_code: 0 },
    });
    const nowSec = Math.floor(Date.now() / 1000);

    const first = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(bodyStr, nowSec - 10),
        },
        body: bodyStr,
      }),
    );
    const replay = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Modified unsigned t= header over the identical signed body:
          "bridgeapi-signature": signBody(bodyStr, nowSec),
        },
        body: bodyStr,
      }),
    );

    expect(first.status).toBe(204);
    expect(replay.status).toBe(204);
    expect(persisted).toHaveLength(1);
    expect(kicked).toBe(1);
  });

  test("non-actionable event type returns 204 with zero inbox writes", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    const router = createBridgeWebhookRouter({ env: makeEnv(), inbox });
    const bodyStr = JSON.stringify({ type: "item.created", content: { item_id: 42 } });
    const nowSec = Math.floor(Date.now() / 1000);

    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(bodyStr, nowSec),
        },
        body: bodyStr,
      }),
    );

    expect(res.status).toBe(204);
    expect(persisted).toHaveLength(0);
  });

  test("returns 503 when webhook_inbox insert fails (never ACKs 204 on unpersisted event)", async () => {
    const failingInbox: WebhookInboxEnqueuer = {
      enqueue: async () => {
        throw new Error("postgres unavailable");
      },
    };
    const router = createBridgeWebhookRouter({ env: makeEnv(), inbox: failingInbox });
    const bodyStr = JSON.stringify({
      type: "item.refreshed",
      content: { item_id: 42, status_code: 0 },
    });
    const nowSec = Math.floor(Date.now() / 1000);

    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(bodyStr, nowSec),
        },
        body: bodyStr,
      }),
    );

    expect(res.status).toBe(503);
  });

  test("body > 256 KB → 413 fast-path with zero inbox writes and bounded stream abort (AC-1)", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    const router = createBridgeWebhookRouter({ env: makeEnv(), inbox });
    const huge = "x".repeat(300_000);
    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=deadbeef" },
        body: huge,
      }),
    );
    expect(res.status).toBe(413);
    expect(persisted).toHaveLength(0);

    // Streaming body without Content-Length cancels as soon as 256 KB is exceeded.
    let chunksPulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64_000).fill(97);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        if (chunksPulled > 20) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamRes = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "bridgeapi-signature": "t=1,v1=deadbeef" },
        body: stream,
      }),
    );
    expect(streamRes.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(5);
  });

  test("returns 204 even if post-commit onEnqueued callback throws synchronously", async () => {
    const { inbox, persisted } = makeMemoryEnqueuer();
    const router = createBridgeWebhookRouter({
      env: makeEnv(),
      inbox,
      onEnqueued: () => {
        throw new Error("drainer wakeup boom");
      },
    });
    const bodyStr = JSON.stringify({
      type: "item.refreshed",
      content: { item_id: 42, status_code: 0 },
    });
    const nowSec = Math.floor(Date.now() / 1000);

    const res = await router.handle(
      new Request("http://localhost/internal/bridge/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "bridgeapi-signature": signBody(bodyStr, nowSec),
        },
        body: bodyStr,
      }),
    );
    expect(res.status).toBe(204);
    expect(persisted).toHaveLength(1);
  });
});
