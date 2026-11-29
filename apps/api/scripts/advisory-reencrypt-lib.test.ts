// Unit tests for advisory-reencrypt-lib.ts (story 13-1 AC-1, aped-review F6/F7).
import crypto from "node:crypto";
import { describe, expect, it } from "bun:test";
import { createAdvisoryEncryptor } from "../src/modules/advisory/advisory-encryption";
import {
  ADVISORY_ENCRYPTION_KEY_FIXTURE,
  OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE,
} from "../src/test/fakes/advisory-key";
import { runAdvisoryReencrypt, type ReencryptDbClient } from "./advisory-reencrypt-lib";

function legacySeal(secret: string, plaintext: string): string {
  const key = crypto.createHash("sha256").update(secret).digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${encrypted.toString("base64")}`;
}

const LEGACY_SECRET = "old-service-role-secret";

function makeFakeDb(
  initialRows: { id: string; encrypted_payload: string }[],
  opts?: { failOnUpdate?: boolean },
) {
  const rows = initialRows.map((row) => ({ ...row }));
  const queries: string[] = [];
  const client: ReencryptDbClient = {
    async query(sql, params) {
      queries.push(sql);
      if (sql.startsWith("SELECT")) {
        return { rows: rows.map((r) => ({ ...r })) as never[] };
      }
      if (sql.startsWith("UPDATE")) {
        if (opts?.failOnUpdate) throw new Error("write failed");
        const [nextPayload, id, prevPayload] = params as [string, string, string];
        const target = rows.find((r) => r.id === id && r.encrypted_payload === prevPayload);
        if (!target) return { rows: [], rowCount: 0 };
        target.encrypted_payload = nextPayload;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return { client, rows, queries };
}

describe("runAdvisoryReencrypt (story 13-1 AC-1)", () => {
  const dual = createAdvisoryEncryptor({
    keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE,
    legacySecret: LEGACY_SECRET,
  });

  it("dry-run counts legacy rows without modifying the DB or opening a transaction", async () => {
    const legacyPayload = legacySeal(LEGACY_SECRET, '{"ok":1}');
    const v1Payload = dual.encrypt('{"ok":2}');
    const db = makeFakeDb([
      { id: "advs_1", encrypted_payload: legacyPayload },
      { id: "advs_2", encrypted_payload: v1Payload },
    ]);
    const logs: string[] = [];

    const summary = await runAdvisoryReencrypt({
      client: db.client,
      encryptor: dual,
      hasLegacyKey: true,
      apply: false,
      log: (line) => logs.push(line),
      error: () => {},
    });

    expect(summary).toEqual({
      exitCode: 0,
      total: 2,
      legacy: 1,
      invalid: 0,
      decryptable: 1,
      undecryptable: 0,
      rewrote: 0,
    });
    expect(db.rows[0]!.encrypted_payload).toBe(legacyPayload);
    expect(db.queries).not.toContain("BEGIN");
    expect(logs.join("\n")).not.toContain("advs_1");
  });

  it("apply rewrites legacy rows inside a transaction using optimistic CAS and preserves v1 rows", async () => {
    const legacyPayload = legacySeal(LEGACY_SECRET, '{"hello":"world"}');
    const v1Payload = dual.encrypt('{"already":"v1"}');
    const db = makeFakeDb([
      { id: "advs_1", encrypted_payload: legacyPayload },
      { id: "advs_2", encrypted_payload: v1Payload },
    ]);

    const summary = await runAdvisoryReencrypt({
      client: db.client,
      encryptor: dual,
      hasLegacyKey: true,
      apply: true,
      log: () => {},
      error: () => {},
    });

    expect(summary.exitCode).toBe(0);
    expect(summary.rewrote).toBe(1);
    expect(db.queries).toContain("BEGIN");
    expect(db.queries).toContain("COMMIT");
    expect(db.rows[0]!.encrypted_payload.startsWith("v1:")).toBe(true);
    expect(dual.decrypt(db.rows[0]!.encrypted_payload)).toBe('{"hello":"world"}');
    expect(db.rows[1]!.encrypted_payload).toBe(v1Payload);
  });

  it("fails with exitCode 1 when legacy rows exist and no legacy key is configured", async () => {
    const noLegacy = createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE });
    const db = makeFakeDb([
      { id: "advs_1", encrypted_payload: legacySeal(LEGACY_SECRET, '{"x":1}') },
    ]);
    const errors: string[] = [];

    const summary = await runAdvisoryReencrypt({
      client: db.client,
      encryptor: noLegacy,
      hasLegacyKey: false,
      apply: true,
      log: () => {},
      error: (line) => errors.push(line),
    });

    expect(summary.exitCode).toBe(1);
    expect(errors[0]).toContain("ADVISORY_LEGACY_DECRYPTION_KEY is not set");
    expect(db.queries).not.toContain("BEGIN");
  });

  it("skips opening a transaction when apply=true and every legacy row fails decryption", async () => {
    const wrongLegacy = createAdvisoryEncryptor({
      keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE,
      legacySecret: "wrong-secret",
    });
    const db = makeFakeDb([
      { id: "advs_1", encrypted_payload: legacySeal(LEGACY_SECRET, '{"x":1}') },
    ]);

    const summary = await runAdvisoryReencrypt({
      client: db.client,
      encryptor: wrongLegacy,
      hasLegacyKey: true,
      apply: true,
      log: () => {},
      error: () => {},
    });

    expect(summary.exitCode).toBe(1);
    expect(summary.undecryptable).toBe(1);
    expect(summary.rewrote).toBe(0);
    expect(db.queries).not.toContain("BEGIN");
  });

  it("flags malformed payloads and v1 rows sealed with an unknown keyId as invalid (exitCode 1)", async () => {
    const other = createAdvisoryEncryptor({ keyHex: OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE });
    const db = makeFakeDb([
      { id: "advs_corrupt", encrypted_payload: "not-a-valid-payload" },
      { id: "advs_other_key", encrypted_payload: other.encrypt('{"k":"other"}') },
    ]);

    const summary = await runAdvisoryReencrypt({
      client: db.client,
      encryptor: dual,
      hasLegacyKey: true,
      apply: false,
      log: () => {},
      error: () => {},
    });

    expect(summary.exitCode).toBe(1);
    expect(summary.legacy).toBe(0);
    expect(summary.invalid).toBe(2);
  });

  it("rolls back the transaction and rethrows on UPDATE failure", async () => {
    const db = makeFakeDb(
      [{ id: "advs_1", encrypted_payload: legacySeal(LEGACY_SECRET, '{"x":1}') }],
      { failOnUpdate: true },
    );

    await expect(
      runAdvisoryReencrypt({
        client: db.client,
        encryptor: dual,
        hasLegacyKey: true,
        apply: true,
        log: () => {},
        error: () => {},
      }),
    ).rejects.toThrow("write failed");
    expect(db.queries).toContain("ROLLBACK");
  });
});
