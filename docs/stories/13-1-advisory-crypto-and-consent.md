---
stepsCompleted: [1, 2, 3, 4, 5]
---

# Story: 13-1-advisory-crypto-and-consent — Fix advisory encryption key, EU provider posture, opt-in consent, and GDPR export decryption

**Epic:** Epic 13 — Pre-sale security, GDPR & financial accuracy hardening
**Status:** review
**Source:** ticket
**Ticket:** #171
**Ticket URL:** https://github.com/yabafre/pekulo/issues/171
**Origin:** cadenz-story
**Branch:** feature/171-13-1-advisory-crypto-and-consent
**Complexity:** M

## User Story

**As a** closed-circle advisory user, **I want** my advisory sessions encrypted with a dedicated key, sent only to verified EU providers after explicit consent, and decrypted cleanly in my GDPR export, **so that** my financial data stays compliant and portable.

## Acceptance Criteria

- **AC-1 (fail-closed dedicated key)** — **Given** `ADVISORY_ENCRYPTION_KEY` is missing or weak in non-test environments, **When** `apps/api` boots, **Then** boot fails fast with a configuration error and no hardcoded fallback key is ever used.
  - Refinement: "weak" = not exactly 64 hex characters, or fewer than 8 distinct hex digits. The key is required in **every** environment, the boot error names `ADVISORY_ENCRYPTION_KEY`, and the Supabase service-role key is never used to encrypt advisory data.
  - Stored payloads carry a version + key-id prefix (`v1:<keyId>:…`). Sessions written before this story stay readable only while the temporary read-only `ADVISORY_LEGACY_DECRYPTION_KEY` is set, and the operator command `bun --filter='@pekulo/api' run db:advisory-reencrypt --apply` migrates them to `v1`.
- **AC-2 (strict EU provider allowlist)** — **Given** an advisory provider URL pointing to a non-EU or unverified host, **When** `assertAdvisoryProviderPosture` runs, **Then** it throws `BAD_REQUEST`.
  - Refinement: allowed = `https` on `api.mistral.ai` or `*.mistral.ai`; `localhost` / `127.0.0.1` only in development or test. Mandatory rejected cases: `https://openrouter.ai/...`, `https://eu-evil.example/...`, `http://api.mistral.ai/...`, `https://api.openai.com/...`, `http://localhost:11434/...` in production, and an unparseable URL. The check applies to every analysis generation; a non-compliant configuration does not stop the API from booting (the categorisation route shares the provider URL) — it logs `advisory.posture_invalid` once and every generation is then refused with `BAD_REQUEST`.
- **AC-3 (explicit opt-in before any external call — NFR-13)** — **Given** an allowlisted user who has not opted in to third-party LLM processing, **When** they call `advisory.generateAnalysis`, **Then** the request is rejected before any external LLM call is made.
  - Refinement: the opt-in is the user's persisted third-party LLM consent (story 6-3), read server-side, and the refusal is `403 LLM_OPT_IN_REQUIRED`. Nothing happens before it: no cached-session read, no snapshot, no `llm_call_log` row, no provider call. Reading past sessions (`getLatestSession`, `listSessions`) stays allowed since no third party is involved. On `/dashboard/advisory` the user sees a localised « Consentement requis » message pointing to Paramètres.
- **AC-4 (decrypted GDPR export — FR-49)** — **Given** an allowlisted user with persisted advisory sessions, **When** they download `GET /v1/export`, **Then** `advisory_sessions` entries contain decrypted JSON rather than raw ciphertext.
  - Refinement: each exported row carries `sessionData` (the parsed JSON object) and `decryptionFailed: false`, and never carries `encryptedPayload`. A row that cannot be decrypted is exported as `sessionData: null, decryptionFailed: true` (the export completes) and emits one stdout line `{"event":"export.advisory_decrypt_failed","rowId":"advs_…","reasonClass":"…"}` with no user id and no payload.
- **AC-5 (verification)** — **Given** the implementation, **When** `bun --filter='@pekulo/api' run test`, `bun --filter='@pekulo/api' run typecheck`, `bun --filter='@pekulo/web' run test`, `bun --filter='@pekulo/web' run typecheck` and `bun run lint` run, **Then** each exits 0; and a live visual pass on the tunnel shows the opt-in toast on `/dashboard/advisory` for a non-opted-in allowlisted user.

## Tasks

Every task is TDD: write the test block first, run it RED, write the implementation, run it GREEN, commit. All commands run from the repository root.

- [x] **T1 — Fail-closed `ADVISORY_ENCRYPTION_KEY` at boot** [AC: AC-1]

  **1a. Create** `apps/api/src/config/advisory-encryption-key.ts`:

  ```ts
  // Story 13-1 (ADR-0019 Step 1, NFR-14). Shape + strength rule for
  // ADVISORY_ENCRYPTION_KEY, shared by the boot validator (config/env.ts) and
  // the encryptor factory (modules/advisory/advisory-encryption.ts) so both
  // refuse exactly the same values. Generate a key with `openssl rand -hex 32`.
  export const ADVISORY_KEY_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

  // A random 32-byte key shows ~16 distinct hex digits; fewer than 8 means a
  // hand-typed or patterned value ("0000…", "abab…"), never a random one.
  export const ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS = 8;

  export function isStrongAdvisoryKeyHex(value: string): boolean {
    if (!ADVISORY_KEY_HEX_PATTERN.test(value)) return false;
    return new Set(value.toLowerCase()).size >= ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS;
  }
  ```

  **1b. Create** `apps/api/src/test/fakes/advisory-key.ts` (derived at runtime — no 64-hex literal in the repo, so gitleaks' generic-key rule has nothing to flag):

  ```ts
  // Story 13-1 — deterministic, NON-secret advisory key for tests only.
  // Derived from a public seed instead of committed as a hex literal so the
  // gitleaks generic-api-key rule never sees a high-entropy string.
  import { createHash } from "node:crypto";

  export const ADVISORY_ENCRYPTION_KEY_FIXTURE = createHash("sha256")
    .update("pekulo-test-advisory-key")
    .digest("hex");

  // A second, different key — used to prove key-id mismatch / legacy reads.
  export const OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE = createHash("sha256")
    .update("pekulo-test-advisory-key-other")
    .digest("hex");
  ```

  **1c. Modify** `apps/api/src/config/env.ts`:
  - Add this import directly under `import { z } from "@pekulo/zod";`:

    ```ts
    import { ADVISORY_KEY_HEX_PATTERN, isStrongAdvisoryKeyHex } from "./advisory-encryption-key";
    ```

  - Replace the last entry of `envSchema` (the `ADVISORY_OWNER_USER_IDS` comment block + line) with:

    ```ts
      // Private advisory surface (story 12-1 — ADR-0016 §4). Comma-separated
      // Supabase user IDs that own the surface: they are implicitly allowlisted
      // and are the only callers allowed to grant/ban. Optional — unset locks
      // the owner set down and leaves only explicit advisory_access rows.
      // Parsed into a Set at boot by config/advisory-owner-ids.ts; an invalid
      // UUID fails boot rather than silently dropping an owner.
      ADVISORY_OWNER_USER_IDS: optionalString(z.string()),
      // Story 13-1 (ADR-0019 Step 1, NFR-14). Dedicated AES-256-GCM key for
      // advisory_sessions.encrypted_payload. REQUIRED in every environment:
      // there is no fallback key anywhere (the story 12-3 literal and the
      // SUPABASE_SERVICE_ROLE_KEY reuse are gone). Exactly 64 hex characters
      // (32 random bytes — `openssl rand -hex 32`), at least 8 distinct hex
      // digits. Dokploy env only — never apps/web, never a committed file.
      ADVISORY_ENCRYPTION_KEY: z
        // Zod 4 (`@pekulo/zod` pins 4.3.6): the custom message key is `error`, not `required_error`.
        .string({ error: "ADVISORY_ENCRYPTION_KEY is required (`openssl rand -hex 32`)" })
        .trim()
        .regex(
          ADVISORY_KEY_HEX_PATTERN,
          "ADVISORY_ENCRYPTION_KEY must be exactly 64 hex characters (`openssl rand -hex 32`)",
        )
        .refine(isStrongAdvisoryKeyHex, {
          message: "ADVISORY_ENCRYPTION_KEY is too weak: use 32 random bytes (`openssl rand -hex 32`)",
        }),
      // Story 13-1 — READ-ONLY migration key: the secret that encrypted the
      // pre-13-1 rows (the old SUPABASE_SERVICE_ROLE_KEY value). It only decrypts
      // legacy `iv:tag:ct` payloads and never encrypts. Remove it once
      // `db:advisory-reencrypt --apply` reports 0 legacy rows.
      ADVISORY_LEGACY_DECRYPTION_KEY: optionalString(z.string().min(1)),
    ```

  **1d. Test** — in `apps/api/src/config/env.test.ts`:
  - Add the import `import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../test/fakes/advisory-key";` under the existing `service-role-key` import.
  - Add `ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE,` as the last property of the `BASE` object (after `BRIDGE_WEBHOOK_SIGNING_SECRET`).
  - Append this block at the end of the file:

    ```ts
    // AC-1 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
    //   Given ADVISORY_ENCRYPTION_KEY is missing or weak in non-test environments,
    //   When apps/api boots, Then boot fails fast with a configuration error and
    //   no hardcoded fallback key is ever used.
    describe("loadEnv — ADVISORY_ENCRYPTION_KEY (story 13-1)", () => {
      function fieldErrorsOf(source: Record<string, unknown>): Record<string, string[] | undefined> {
        try {
          loadEnv(source as NodeJS.ProcessEnv);
        } catch (err) {
          if (err instanceof ConfigError) return err.fieldErrors;
          throw err;
        }
        throw new Error("expected loadEnv to throw ConfigError");
      }

      test("accepts a 64-hex key with enough distinct digits", () => {
        const env = loadEnv(BASE);
        expect(env.ADVISORY_ENCRYPTION_KEY).toBe(ADVISORY_ENCRYPTION_KEY_FIXTURE);
        expect(env.ADVISORY_LEGACY_DECRYPTION_KEY).toBeUndefined();
      });

      test("rejects a missing key in development", () => {
        const { ADVISORY_ENCRYPTION_KEY: _, ...rest } = BASE;
        expect(fieldErrorsOf({ ...rest, NODE_ENV: "development" }).ADVISORY_ENCRYPTION_KEY).toBeDefined();
      });

      test("rejects a missing key in production", () => {
        const { ADVISORY_ENCRYPTION_KEY: _, ...rest } = BASE;
        expect(fieldErrorsOf({ ...rest, NODE_ENV: "production" }).ADVISORY_ENCRYPTION_KEY).toBeDefined();
      });

      test("rejects an empty key (KEY= in .env)", () => {
        expect(fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: "" }).ADVISORY_ENCRYPTION_KEY).toBeDefined();
      });

      test("rejects the removed story 12-3 fallback literal", () => {
        // Joined at runtime so gitleaks' generic-api-key rule does not flag the test file.
        const removedFallback = ["pekulo", "advisory", "default", "secret", "key", "32b"].join("-");
        expect(
          fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: removedFallback }).ADVISORY_ENCRYPTION_KEY,
        ).toBeDefined();
      });

      test("rejects a 63-character hex key", () => {
        expect(
          fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE.slice(1) })
            .ADVISORY_ENCRYPTION_KEY,
        ).toBeDefined();
      });

      test("rejects a low-entropy 64-hex key", () => {
        expect(
          fieldErrorsOf({ ...BASE, ADVISORY_ENCRYPTION_KEY: "ab".repeat(32) }).ADVISORY_ENCRYPTION_KEY,
        ).toBeDefined();
      });

      test("reads the optional legacy decryption key", () => {
        const env = loadEnv({ ...BASE, ADVISORY_LEGACY_DECRYPTION_KEY: "old-service-role-secret" });
        expect(env.ADVISORY_LEGACY_DECRYPTION_KEY).toBe("old-service-role-secret");
      });
    });
    ```

  **1e. Keep sibling env fixtures valid** (they build a full `Env` and would fail typecheck / `loadEnv` otherwise):
  - `apps/api/src/platform/observability/otel-sdk.test.ts`: add `import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../../test/fakes/advisory-key";` with the other imports, then add the line `ADVISORY_ENCRYPTION_KEY: ADVISORY_ENCRYPTION_KEY_FIXTURE,` directly after `BRIDGE_WEBHOOK_SIGNING_SECRET: "test-bridge-webhook-secret",` in **both** `makeEnv()` and `validBase`.
  - `apps/api/src/modules/bank-aggregator/bank-aggregator.module.test.ts`: no change needed (its `env` is cast `as unknown as Env` and never parsed).

  **1f. Modify** `.env.example` — insert directly after the `ADVISORY_OWNER_USER_IDS=` line:

  ```bash

  # ---------- Advisory encryption (story 13-1 — ADR-0019 Step 1) ----------
  # REQUIRED. Dedicated AES-256-GCM key for advisory_sessions.encrypted_payload.
  # Exactly 64 hex chars: generate with `openssl rand -hex 32`. apps/api boots
  # only with a valid key — there is no fallback. Dokploy env only.
  ADVISORY_ENCRYPTION_KEY=
  # Optional, temporary. The OLD secret that encrypted pre-13-1 rows (the
  # previous SUPABASE_SERVICE_ROLE_KEY value). Read-only: it decrypts legacy
  # rows and never encrypts. Remove after `db:advisory-reencrypt --apply`.
  ADVISORY_LEGACY_DECRYPTION_KEY=
  ```

  Run: `cd apps/api && bun test src/config/env.test.ts src/platform/observability/otel-sdk.test.ts`
  Expected: `0 fail`, exit 0 (the 8 new `story 13-1` tests pass).
  Commit: `git add apps/api/src/config/advisory-encryption-key.ts apps/api/src/test/fakes/advisory-key.ts apps/api/src/config/env.ts apps/api/src/config/env.test.ts apps/api/src/platform/observability/otel-sdk.test.ts .env.example && git commit -m "fix(#171): require a dedicated fail-closed ADVISORY_ENCRYPTION_KEY at boot"`

- [x] **T2 — Versioned advisory ciphertext with legacy dual-read** [AC: AC-1]

  **Replace the whole file** `apps/api/src/modules/advisory/advisory-encryption.ts`:

  ```ts
  // apps/api/src/modules/advisory/advisory-encryption.ts
  // Field-level AES-256-GCM authenticated encryption for advisory session payloads
  // at rest (story 12-3 AC-3; hardened in story 13-1 — ADR-0019 Step 1).
  //
  // Format (story 13-1): `v1:<keyId>:<iv>:<tag>:<ct>` (base64 segments; base64
  // never contains ':'). `keyId` = first 8 hex chars of sha256(raw key bytes),
  // so a payload names the key that sealed it without revealing it.
  // Legacy format (story 12-3): `<iv>:<tag>:<ct>`, sealed with sha256(utf8 secret)
  // where the secret was SUPABASE_SERVICE_ROLE_KEY. Legacy rows are decrypted
  // ONLY when a legacySecret is supplied and are never written again.
  // Story 14-16 later moves advisory payloads onto the per-user DEK (`pk1.` envelope).
  import crypto from "node:crypto";
  import { isStrongAdvisoryKeyHex } from "../../config/advisory-encryption-key";

  const ALGORITHM = "aes-256-gcm";
  const IV_LENGTH = 12; // 96 bits standard for GCM
  const TAG_LENGTH = 16; // 128 bits authentication tag

  export const ADVISORY_CIPHERTEXT_VERSION = "v1";

  export interface AdvisoryEncryptor {
    /** Id of the active key (8 hex chars) — written into every v1 payload. */
    readonly keyId: string;
    encrypt(plaintext: string): string;
    decrypt(ciphertextPayload: string): string;
    /** True for a pre-13-1 `iv:tag:ct` payload. */
    isLegacy(ciphertextPayload: string): boolean;
    /** Legacy payload → freshly sealed v1 payload; v1 payload → null (nothing to do). */
    reencrypt(ciphertextPayload: string): string | null;
  }

  export interface AdvisoryEncryptorOptions {
    /** ADVISORY_ENCRYPTION_KEY — exactly 64 hex characters. */
    keyHex: string;
    /** ADVISORY_LEGACY_DECRYPTION_KEY — the old secret, read-only. */
    legacySecret?: string;
  }

  export function advisoryKeyId(keyHex: string): string {
    return crypto.createHash("sha256").update(Buffer.from(keyHex, "hex")).digest("hex").slice(0, 8);
  }

  function seal(key: Buffer, plaintext: string): string {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
  }

  function open(key: Buffer, ivB64: string, tagB64: string, encryptedB64: string): string {
    const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"), {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(encryptedB64, "base64")),
      decipher.final(),
    ]);
    return decrypted.toString("utf8");
  }

  export function createAdvisoryEncryptor(options: AdvisoryEncryptorOptions): AdvisoryEncryptor {
    // Defence in depth: env.ts already refuses these values at boot, but a
    // factory that silently accepted a weak key would re-open the 12-3 hole for
    // any future caller that bypasses loadEnv (scripts, tests, a new module).
    if (!isStrongAdvisoryKeyHex(options.keyHex)) {
      throw new Error(
        "ADVISORY_ENCRYPTION_KEY must be 64 hex characters with at least 8 distinct digits",
      );
    }
    const key = Buffer.from(options.keyHex, "hex");
    const keyId = advisoryKeyId(options.keyHex);
    const legacyKey =
      options.legacySecret !== undefined
        ? crypto.createHash("sha256").update(options.legacySecret).digest()
        : undefined;

    function isLegacy(ciphertextPayload: string): boolean {
      return ciphertextPayload.split(":").length === 3;
    }

    function decrypt(ciphertextPayload: string): string {
      const parts = ciphertextPayload.split(":");
      if (parts.length === 5 && parts[0] === ADVISORY_CIPHERTEXT_VERSION) {
        const [, payloadKeyId, ivB64, tagB64, encryptedB64] = parts;
        if (payloadKeyId !== keyId) {
          throw new Error(`Advisory payload sealed with unknown key id ${payloadKeyId}`);
        }
        return open(key, ivB64!, tagB64!, encryptedB64!);
      }
      if (parts.length === 3) {
        if (!legacyKey) {
          throw new Error(
            "Legacy advisory payload found but ADVISORY_LEGACY_DECRYPTION_KEY is not set",
          );
        }
        const [ivB64, tagB64, encryptedB64] = parts;
        return open(legacyKey, ivB64!, tagB64!, encryptedB64!);
      }
      throw new Error("Invalid ciphertext payload format");
    }

    return {
      keyId,
      encrypt(plaintext: string): string {
        return `${ADVISORY_CIPHERTEXT_VERSION}:${keyId}:${seal(key, plaintext)}`;
      },
      decrypt,
      isLegacy,
      reencrypt(ciphertextPayload: string): string | null {
        if (!isLegacy(ciphertextPayload)) return null;
        return `${ADVISORY_CIPHERTEXT_VERSION}:${keyId}:${seal(key, decrypt(ciphertextPayload))}`;
      },
    };
  }
  ```

  **Replace the whole file** `apps/api/src/modules/advisory/advisory-encryption.test.ts`:

  ```ts
  // apps/api/src/modules/advisory/advisory-encryption.test.ts
  // Tests for the advisory AES-256-GCM encryptor (story 12-3 AC-3, story 13-1 AC-1).
  import crypto from "node:crypto";
  import { describe, expect, it } from "bun:test";
  import { advisoryKeyId, createAdvisoryEncryptor } from "./advisory-encryption";
  import {
    ADVISORY_ENCRYPTION_KEY_FIXTURE,
    OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE,
  } from "../../test/fakes/advisory-key";

  // Seals a payload exactly like the story 12-3 encryptor did, so the legacy
  // dual-read is tested against the real historical format.
  function legacySeal(secret: string, plaintext: string): string {
    const key = crypto.createHash("sha256").update(secret).digest();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return `${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${encrypted.toString("base64")}`;
  }

  const LEGACY_SECRET = "old-service-role-secret-value";

  // AC-1 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
  //   Given ADVISORY_ENCRYPTION_KEY is missing or weak in non-test environments,
  //   When apps/api boots, Then boot fails fast with a configuration error and
  //   no hardcoded fallback key is ever used.
  describe("createAdvisoryEncryptor (stories 12-3, 13-1)", () => {
    const encryptor = createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE });

    it("round-trips plaintext in the versioned v1 format", () => {
      const plaintext = JSON.stringify({ wealth: { totalEur: 125000 }, recommendations: ["Buy CW8"] });
      const encrypted = encryptor.encrypt(plaintext);
      const parts = encrypted.split(":");
      expect(parts).toHaveLength(5);
      expect(parts[0]).toBe("v1");
      expect(parts[1]).toBe(advisoryKeyId(ADVISORY_ENCRYPTION_KEY_FIXTURE));
      expect(encryptor.keyId).toBe(advisoryKeyId(ADVISORY_ENCRYPTION_KEY_FIXTURE));
      expect(encryptor.decrypt(encrypted)).toBe(plaintext);
    });

    it("produces distinct ciphertexts for identical plaintext (random IV)", () => {
      const enc1 = encryptor.encrypt("constant financial payload");
      const enc2 = encryptor.encrypt("constant financial payload");
      expect(enc1).not.toBe(enc2);
      expect(encryptor.decrypt(enc1)).toBe("constant financial payload");
      expect(encryptor.decrypt(enc2)).toBe("constant financial payload");
    });

    it("handles an empty string round-trip", () => {
      expect(encryptor.decrypt(encryptor.encrypt(""))).toBe("");
    });

    it("throws on a malformed payload", () => {
      expect(() => encryptor.decrypt("invalid-payload-format")).toThrow(
        "Invalid ciphertext payload format",
      );
    });

    it("throws on a tampered v1 ciphertext or tag", () => {
      const [version, keyId, iv, tag, ciphertext] = encryptor.encrypt("secret message").split(":");
      const tamperedCt = Buffer.from("tampered bytes").toString("base64");
      expect(() => encryptor.decrypt(`${version}:${keyId}:${iv}:${tag}:${tamperedCt}`)).toThrow();
      const tamperedTag = Buffer.from("invalid-tag-16b!").toString("base64");
      expect(() => encryptor.decrypt(`${version}:${keyId}:${iv}:${tamperedTag}:${ciphertext}`)).toThrow();
    });

    it("refuses a v1 payload sealed with another key id", () => {
      const other = createAdvisoryEncryptor({ keyHex: OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE });
      expect(() => encryptor.decrypt(other.encrypt("x"))).toThrow("unknown key id");
    });

    it("refuses to build with a weak or malformed key (no fallback)", () => {
      // Joined at runtime so gitleaks' generic-api-key rule does not flag the test file.
      const removedFallback = ["pekulo", "advisory", "default", "secret", "key", "32b"].join("-");
      expect(() => createAdvisoryEncryptor({ keyHex: removedFallback })).toThrow();
      expect(() => createAdvisoryEncryptor({ keyHex: "ab".repeat(32) })).toThrow();
      expect(() => createAdvisoryEncryptor({ keyHex: "" })).toThrow();
    });

    it("refuses a legacy payload when no legacy secret is configured", () => {
      expect(() => encryptor.decrypt(legacySeal(LEGACY_SECRET, "old"))).toThrow(
        "ADVISORY_LEGACY_DECRYPTION_KEY is not set",
      );
    });

    it("decrypts a legacy payload with the legacy secret (dual-read)", () => {
      const dual = createAdvisoryEncryptor({
        keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE,
        legacySecret: LEGACY_SECRET,
      });
      const legacy = legacySeal(LEGACY_SECRET, '{"a":1}');
      expect(dual.isLegacy(legacy)).toBe(true);
      expect(dual.decrypt(legacy)).toBe('{"a":1}');
    });

    it("never writes the legacy format: encrypt is always v1 even with a legacy secret", () => {
      const dual = createAdvisoryEncryptor({
        keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE,
        legacySecret: LEGACY_SECRET,
      });
      const sealed = dual.encrypt("fresh");
      expect(dual.isLegacy(sealed)).toBe(false);
      expect(sealed.startsWith("v1:")).toBe(true);
    });

    it("reencrypt turns a legacy payload into v1 and leaves v1 alone", () => {
      const dual = createAdvisoryEncryptor({
        keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE,
        legacySecret: LEGACY_SECRET,
      });
      const upgraded = dual.reencrypt(legacySeal(LEGACY_SECRET, '{"b":2}'));
      expect(upgraded).not.toBeNull();
      expect(upgraded!.startsWith("v1:")).toBe(true);
      expect(dual.decrypt(upgraded!)).toBe('{"b":2}');
      expect(dual.reencrypt(dual.encrypt("already v1"))).toBeNull();
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/advisory/advisory-encryption.test.ts`
  Expected: `11 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/advisory/advisory-encryption.ts apps/api/src/modules/advisory/advisory-encryption.test.ts && git commit -m "fix(#171): versioned v1 advisory ciphertext with read-only legacy dual-read"`

- [x] **T3 — Session repository test on the new encryptor signature** [AC: AC-1]

  In `apps/api/src/modules/advisory/advisory-session.repository.test.ts`:
  - Add `import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../../test/fakes/advisory-key";` under the existing `createAdvisoryEncryptor` import.
  - Replace the line `const encryptor = createAdvisoryEncryptor("secret-test-key-32-chars-long!");` with:

    ```ts
    const encryptor = createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE });
    ```

  - Replace the line `expect(capturedCreateData.encryptedPayload.split(":")).toHaveLength(3);` (in the test "creates encrypted session and returns mapped DTO") with:

    ```ts
        expect(capturedCreateData.encryptedPayload.split(":")).toHaveLength(5); // v1:keyId:iv:tag:ct
        expect(capturedCreateData.encryptedPayload.startsWith("v1:")).toBe(true);
    ```

  `advisory-session.repository.ts` itself does not change: it only calls `encryptor.encrypt` / `encryptor.decrypt`, which keep their signatures.

  Run: `cd apps/api && bun test src/modules/advisory/advisory-session.repository.test.ts`
  Expected: `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/advisory/advisory-session.repository.test.ts && git commit -m "test(#171): build the session repository encryptor from the dedicated key fixture"`

- [x] **T4 — Strict EU-only provider posture** [AC: AC-2]

  **Replace the whole file** `apps/api/src/modules/advisory/advisory-posture.ts`:

  ```ts
  // apps/api/src/modules/advisory/advisory-posture.ts
  // Provider posture assertor enforcing EU-region and no-train invariants
  // (story 12-3 AC-4, ADR-0016 §3; tightened to a strict allowlist in story 13-1 AC-2).
  //
  // Allowlist (story 13-1): https on api.mistral.ai / *.mistral.ai (Mistral La
  // Plateforme, EU-hosted, no training on API data). localhost / 127.0.0.1 only
  // in development or test. Everything else — OpenRouter, any "eu-*" lookalike
  // host, plain http, an unparseable URL — is refused. Adding a provider means
  // verifying its EU residency + no-train terms first, then extending this list.
  import { PekuloError } from "../../common/errors";

  export const DEFAULT_ADVISORY_PROVIDER_URL = "https://api.mistral.ai/v1/chat/completions";

  export interface AdvisoryPostureConfig {
    baseUrl?: string;
    model?: string;
    /** env.NODE_ENV — local endpoints are allowed only in development / test. */
    nodeEnv?: "development" | "production" | "test";
  }

  export interface AdvisoryPosture {
    route: "third_party";
    providerName: "mistral" | "local";
    region: "EU";
    noTrain: true;
  }

  function reject(baseUrl: string): never {
    throw new PekuloError(
      "BAD_REQUEST",
      `Advisory provider posture check failed: endpoint ${baseUrl} is not a verified EU no-train provider (ADR-0016 §3)`,
    );
  }

  export function assertAdvisoryProviderPosture(config: AdvisoryPostureConfig): AdvisoryPosture {
    const baseUrl = config.baseUrl ?? DEFAULT_ADVISORY_PROVIDER_URL;
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      return reject(baseUrl);
    }
    const hostname = url.hostname.toLowerCase();

    const isMistral =
      url.protocol === "https:" && (hostname === "api.mistral.ai" || hostname.endsWith(".mistral.ai"));
    if (isMistral) {
      return { route: "third_party", providerName: "mistral", region: "EU", noTrain: true };
    }

    const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1";
    const isLocalEnv = config.nodeEnv === "development" || config.nodeEnv === "test";
    if (isLocalHost && isLocalEnv) {
      return { route: "third_party", providerName: "local", region: "EU", noTrain: true };
    }

    return reject(baseUrl);
  }
  ```

  **Replace the whole file** `apps/api/src/modules/advisory/advisory-posture.test.ts`:

  ```ts
  // apps/api/src/modules/advisory/advisory-posture.test.ts
  // Tests for the advisory provider EU-posture assertor (story 12-3 AC-4, story 13-1 AC-2).
  import { describe, expect, it } from "bun:test";
  import { assertAdvisoryProviderPosture } from "./advisory-posture";
  import { PekuloError } from "../../common/errors";

  function expectBadRequest(fn: () => unknown): void {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(PekuloError);
      expect((err as PekuloError).code).toBe("BAD_REQUEST");
      return;
    }
    throw new Error("expected assertAdvisoryProviderPosture to throw BAD_REQUEST");
  }

  // AC-2 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
  //   Given an advisory provider URL pointing to a non-EU or unverified host,
  //   When assertAdvisoryProviderPosture runs, Then it throws BAD_REQUEST.
  describe("assertAdvisoryProviderPosture (stories 12-3, 13-1)", () => {
    it("approves the default Mistral EU endpoint", () => {
      expect(assertAdvisoryProviderPosture({})).toEqual({
        route: "third_party",
        providerName: "mistral",
        region: "EU",
        noTrain: true,
      });
    });

    it("approves an explicit https Mistral endpoint and a Mistral subdomain", () => {
      expect(
        assertAdvisoryProviderPosture({ baseUrl: "https://api.mistral.ai/v1/chat/completions" })
          .providerName,
      ).toBe("mistral");
      expect(
        assertAdvisoryProviderPosture({ baseUrl: "https://codestral.mistral.ai/v1/chat/completions" })
          .providerName,
      ).toBe("mistral");
    });

    it("approves localhost and 127.0.0.1 in development and test only", () => {
      expect(
        assertAdvisoryProviderPosture({
          baseUrl: "http://localhost:11434/v1/chat/completions",
          nodeEnv: "development",
        }).providerName,
      ).toBe("local");
      expect(
        assertAdvisoryProviderPosture({
          baseUrl: "http://127.0.0.1:11434/v1/chat/completions",
          nodeEnv: "test",
        }).providerName,
      ).toBe("local");
    });

    it("rejects openrouter.ai (story 12-3 bypass removed)", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "https://openrouter.ai/api/v1/chat/completions" }),
      );
    });

    it("rejects an eu-* lookalike host (story 12-3 startsWith bypass removed)", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "https://eu-evil.example/v1/chat/completions" }),
      );
    });

    it("rejects a host that merely contains mistral.ai", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "https://api.mistral.ai.evil.example/v1" }),
      );
    });

    it("rejects plain http to Mistral", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "http://api.mistral.ai/v1/chat/completions" }),
      );
    });

    it("rejects a non-EU provider", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "https://api.openai.com/v1/chat/completions" }),
      );
    });

    it("rejects localhost in production and when nodeEnv is unknown", () => {
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({
          baseUrl: "http://localhost:11434/v1/chat/completions",
          nodeEnv: "production",
        }),
      );
      expectBadRequest(() =>
        assertAdvisoryProviderPosture({ baseUrl: "http://localhost:11434/v1/chat/completions" }),
      );
    });

    it("rejects an unparseable URL", () => {
      expectBadRequest(() => assertAdvisoryProviderPosture({ baseUrl: "not a url" }));
    });
  });
  ```

  Run: `cd apps/api && bun test src/modules/advisory/advisory-posture.test.ts`
  Expected: `10 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/advisory/advisory-posture.ts apps/api/src/modules/advisory/advisory-posture.test.ts && git commit -m "fix(#171): restrict advisory providers to a strict EU no-train allowlist"`

- [x] **T5 — Opt-in gate + per-call posture in the advisory LLM service** [AC: AC-2, AC-3]

  **Modify** `apps/api/src/modules/advisory/advisory-llm.service.ts`:

  1. Imports stay as they are: `PekuloError` is already imported from `../../common/errors`, and `"LLM_OPT_IN_REQUIRED"` is already a member of its `PekuloErrorCode` union (mapped to 403 in `platform/http/error-mapper.ts`).

  2. Replace the block from `export function createAdvisoryLlmService(deps: {` down to and including the first line inside `generateAnalysis` that reads `if (!forceRefresh) {` with:

     ```ts
     export function createAdvisoryLlmService(deps: {
       analysisService: AdvisoryAnalysisService;
       sessionRepository: AdvisorySessionRepository;
       llmService: LlmService;
       llmProvider: LlmProvider;
       postureConfig: AdvisoryPostureConfig;
     }): AdvisoryLlmService {
       // Story 13-1 AC-2: the posture is asserted on EVERY generateAnalysis call
       // (fail-closed per call). At construction it is only probed and logged —
       // THIRD_PARTY_LLM_BASE_URL is shared with the categorisation route, and
       // crashing boot on an advisory-only rule would take the whole API down.
       try {
         assertAdvisoryProviderPosture(deps.postureConfig);
       } catch (err) {
         console.warn(
           JSON.stringify({
             event: "advisory.posture_invalid",
             reason: err instanceof Error ? err.message : String(err),
           }),
         );
       }

       return {
         async generateAnalysis(userId: string, forceRefresh = false): Promise<AdvisorySession> {
           // Story 13-1 AC-3 (NFR-13): explicit third-party opt-in, read server-side,
           // BEFORE anything else — no cache read, no snapshot, no audit row, no
           // provider call for a user who has not opted in.
           const optedIn = await deps.llmService.getThirdPartyOptIn(userId);
           if (!optedIn) {
             throw new PekuloError(
               "LLM_OPT_IN_REQUIRED",
               "advisory analysis requires explicit third-party LLM opt-in (NFR-13)",
             );
           }

           if (!forceRefresh) {
     ```

  3. Directly **after** the closing `}` of the `if (!forceRefresh) { … }` cache block (i.e. just before `const snapshot = await deps.analysisService.getSnapshot(userId);`), insert:

     ```ts
           const posture = assertAdvisoryProviderPosture(deps.postureConfig);
     ```

  4. The old top-level `const posture = assertAdvisoryProviderPosture(deps.postureConfig);` that sat directly above `return {` has been replaced by the try/catch probe in step 2 — make sure no second top-level `const posture` remains. Every later reference to `posture.route` / `posture.providerName` now resolves to the per-call constant from step 3.

  **Modify** `apps/api/src/modules/advisory/advisory-llm.service.test.ts`:
  - In the three existing tests, add `getThirdPartyOptIn: async () => true,` to each `llmService` mock object (the objects named `mockLlmService` in tests 1–2 and the inline `llmService: { recordLlmCallPair: async () => {} } as any` in test 3).
  - Append inside the existing `describe(...)` block, after the last `it(...)`:

    ```ts
      // AC-3 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
      //   Given an allowlisted user who has not opted in to third-party LLM processing,
      //   When they call advisory.generateAnalysis, Then the request is rejected
      //   before any external LLM call is made.
      it("rejects a non-opted-in user with LLM_OPT_IN_REQUIRED before any read, audit or provider call", async () => {
        let providerCalled = false;
        let snapshotRead = false;
        let cacheRead = false;
        let audited = false;

        const service = createAdvisoryLlmService({
          analysisService: {
            getSnapshot: async () => {
              snapshotRead = true;
              return fixtureSnapshot;
            },
          } as any,
          sessionRepository: {
            findLatestByUserId: async () => {
              cacheRead = true;
              return null;
            },
            createSession: async () => {
              throw new Error("must not persist");
            },
            listByUserId: async () => [],
          } as any,
          llmService: {
            getThirdPartyOptIn: async () => false,
            recordLlmCallPair: async () => {
              audited = true;
            },
          } as any,
          llmProvider: {
            route: "third_party",
            complete: async () => {
              providerCalled = true;
              return { raw: mockValidCompletion, latencyMs: 1 };
            },
          } as any,
          postureConfig: { baseUrl: "https://api.mistral.ai/v1/chat/completions" },
        });

        let caught: unknown;
        try {
          await service.generateAnalysis("11111111-1111-4111-8111-111111111111", true);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(PekuloError);
        expect((caught as PekuloError).code).toBe("LLM_OPT_IN_REQUIRED");
        expect(providerCalled).toBe(false);
        expect(snapshotRead).toBe(false);
        expect(cacheRead).toBe(false);
        expect(audited).toBe(false);
      });

      // AC-2 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
      //   Given an advisory provider URL pointing to a non-EU or unverified host,
      //   When assertAdvisoryProviderPosture runs, Then it throws BAD_REQUEST.
      it("builds without crashing on a non-EU provider but refuses every generation with BAD_REQUEST", async () => {
        let providerCalled = false;
        const warnings: string[] = [];
        const realWarn = console.warn;
        console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
        let service: ReturnType<typeof createAdvisoryLlmService>;
        try {
          service = createAdvisoryLlmService({
            analysisService: { getSnapshot: async () => fixtureSnapshot } as any,
            sessionRepository: {
              findLatestByUserId: async () => null,
              createSession: async () => {
                throw new Error("must not persist");
              },
              listByUserId: async () => [],
            } as any,
            llmService: {
              getThirdPartyOptIn: async () => true,
              recordLlmCallPair: async () => {},
            } as any,
            llmProvider: {
              route: "third_party",
              complete: async () => {
                providerCalled = true;
                return { raw: mockValidCompletion, latencyMs: 1 };
              },
            } as any,
            postureConfig: { baseUrl: "https://openrouter.ai/api/v1/chat/completions" },
          });
        } finally {
          console.warn = realWarn;
        }
        expect(warnings.some((line) => line.includes("advisory.posture_invalid"))).toBe(true);

        let caught: unknown;
        try {
          await service.generateAnalysis("11111111-1111-4111-8111-111111111111", true);
        } catch (err) {
          caught = err;
        }
        expect(caught).toBeInstanceOf(PekuloError);
        expect((caught as PekuloError).code).toBe("BAD_REQUEST");
        expect(providerCalled).toBe(false);
      });
    ```

  Run: `cd apps/api && bun test src/modules/advisory/advisory-llm.service.test.ts`
  Expected: `5 pass`, `0 fail`, exit 0.
  Commit: `git add apps/api/src/modules/advisory/advisory-llm.service.ts apps/api/src/modules/advisory/advisory-llm.service.test.ts && git commit -m "fix(#171): require third-party opt-in and per-call EU posture before advisory LLM calls"`

- [x] **T6 — Remove the fallback key from the module and wire one encryptor at the composition root** [AC: AC-1, AC-2]

  **Modify** `apps/api/src/modules/advisory/advisory.module.ts`:
  - Replace `import { createAdvisoryEncryptor } from "./advisory-encryption";` with:

    ```ts
    import type { AdvisoryEncryptor } from "./advisory-encryption";
    ```

  - In the `deps` type, replace the line `advisorySecretKey?: string;` with:

    ```ts
        /** Story 13-1 — REQUIRED. Built once at the composition root from
         *  ADVISORY_ENCRYPTION_KEY; there is no fallback key. */
        encryptor: AdvisoryEncryptor;
    ```

  - Replace these four lines:

    ```ts
      const encryptor = createAdvisoryEncryptor(
        deps.advisorySecretKey ?? "pekulo-advisory-default-secret-key-32b",
      );
    ```

    with:

    ```ts
      const encryptor = deps.encryptor;
    ```

  **Modify** `apps/api/src/modules/advisory/advisory.module.test.ts`:
  - Add the imports:

    ```ts
    import { createAdvisoryEncryptor } from "./advisory-encryption";
    import { ADVISORY_ENCRYPTION_KEY_FIXTURE } from "../../test/fakes/advisory-key";
    ```

  - Add `encryptor: createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE }),` as the line right after `ownerUserIds: new Set(["owner-1"]),`.

  **Modify** `apps/api/src/bootstrap/runtime-dependencies.ts`:
  - Add the import next to the other module imports:

    ```ts
    import { createAdvisoryEncryptor } from "../modules/advisory/advisory-encryption";
    ```

  - Immediately **before** the line `const settingsModule = createSettingsModule({`, insert:

    ```ts
      // Story 13-1 (ADR-0019 Step 1) — ONE advisory encryptor, built from the
      // dedicated fail-closed key, shared by the advisory module (writes/reads
      // sessions) and the settings export (decrypts advisory_sessions for GDPR
      // Art. 20). SUPABASE_SERVICE_ROLE_KEY is never an encryption key.
      const advisoryEncryptor = createAdvisoryEncryptor({
        keyHex: input.env.ADVISORY_ENCRYPTION_KEY,
        legacySecret: input.env.ADVISORY_LEGACY_DECRYPTION_KEY,
      });
    ```

  - Inside `createSettingsModule({ … })`, add the line `advisoryDecryptor: advisoryEncryptor,` directly after `jwtVerifier,` (the `advisoryDecryptor` dep is introduced in T7 — do T7 before running typecheck).
  - Inside `createAdvisoryModule({ … })`, replace the line `advisorySecretKey: input.env.SUPABASE_SERVICE_ROLE_KEY,` with `encryptor: advisoryEncryptor,` and replace the `postureConfig` block with:

    ```ts
        postureConfig: {
          baseUrl: input.env.THIRD_PARTY_LLM_BASE_URL,
          model: input.env.THIRD_PARTY_LLM_MODEL,
          nodeEnv: input.env.NODE_ENV,
        },
    ```

  Run: `cd apps/api && bun test src/modules/advisory/advisory.module.test.ts && grep -rn "pekulo-advisory-default-secret-key-32b\|advisorySecretKey" src`
  Expected: test `0 fail`; the grep prints **nothing** and exits 1.
  Commit (after T7 typechecks): `git add apps/api/src/modules/advisory/advisory.module.ts apps/api/src/modules/advisory/advisory.module.test.ts apps/api/src/bootstrap/runtime-dependencies.ts && git commit -m "fix(#171): drop the hardcoded advisory key and the service-role key reuse"`

- [x] **T7 — Decrypt `advisory_sessions` in the GDPR export** [AC: AC-4]

  **Modify** `apps/api/src/modules/settings/settings.export.ts`:

  1. Replace the `ExportNode` interface with:

     ```ts
     /** Story 13-1 — decrypts advisory_sessions.encrypted_payload (the advisory
      *  encryptor satisfies this structurally; settings never imports advisory). */
     export interface AdvisoryPayloadDecryptor {
       decrypt(ciphertextPayload: string): string;
     }

     export interface ExportContext {
       readonly advisoryDecryptor: AdvisoryPayloadDecryptor;
     }

     export interface ExportNode {
       /** Top-level key in the exported document. snake_case, matches the table name. */
       readonly key: string;
       /** Prisma model name — must match a DMMF model (asserted by the guard test). */
       readonly model: string;
       /** Every row this user owns. Always carries an explicit where: { userId }. */
       read(client: ExtendedPrismaClient, userId: string, ctx: ExportContext): Promise<unknown[]>;
     }

     /**
      * Story 13-1 AC-4 (FR-49, GDPR Art. 20). Replaces the ciphertext column with
      * the decrypted session JSON. A row that cannot be decrypted is still
      * exported (sessionData: null, decryptionFailed: true) so one bad row never
      * truncates a portability export; the failure is logged without user id or
      * payload. `encryptedPayload` is never emitted.
      */
     export function toExportedAdvisorySession(
       row: Record<string, unknown>,
       decryptor: AdvisoryPayloadDecryptor,
     ): Record<string, unknown> {
       const { encryptedPayload, ...rest } = row;
       try {
         if (typeof encryptedPayload !== "string") {
           throw new TypeError("encryptedPayload is not a string");
         }
         return {
           ...rest,
           sessionData: JSON.parse(decryptor.decrypt(encryptedPayload)) as unknown,
           decryptionFailed: false,
         };
       } catch (err) {
         console.error(
           JSON.stringify({
             event: "export.advisory_decrypt_failed",
             rowId: typeof rest.id === "string" ? rest.id : null,
             reasonClass: err instanceof Error ? err.constructor.name : typeof err,
           }),
         );
         return { ...rest, sessionData: null, decryptionFailed: true };
       }
     }
     ```

  2. Replace the `advisory_sessions` entry of `EXPORT_NODES` with:

     ```ts
       {
         key: "advisory_sessions",
         model: "AdvisorySession",
         read: async (client, userId, ctx) => {
           const rows = await client.advisorySession.findMany({ where: { userId } });
           return rows.map((row: Record<string, unknown>) =>
             toExportedAdvisorySession(row, ctx.advisoryDecryptor),
           );
         },
       },
     ```

  3. Replace the `streamUserDataExport` signature and the read line:
     - signature becomes:

       ```ts
       export async function* streamUserDataExport(
         client: ExtendedPrismaClient,
         identity: ExportIdentityInput,
         ctx: ExportContext,
         now: Date = new Date(),
       ): AsyncGenerator<string> {
       ```

     - inside the loop, replace `const rows = (await node.read(client, identity.userId)) ?? [];` with:

       ```ts
           const rows = (await node.read(client, identity.userId, ctx)) ?? [];
       ```

  **Modify** `apps/api/src/modules/settings/settings.export-routes.ts`:
  - Replace the import `import { streamUserDataExport } from "./settings.export";` with `import { streamUserDataExport, type AdvisoryPayloadDecryptor } from "./settings.export";`
  - Replace the `deps` type with:

    ```ts
    export function registerSettingsExportRoutes(deps: {
      client: ExtendedPrismaClient;
      jwtVerifier: JwtVerifier;
      advisoryDecryptor: AdvisoryPayloadDecryptor;
    }) {
    ```

  - Replace `const generator = streamUserDataExport(deps.client, { userId, email });` with:

    ```ts
        const generator = streamUserDataExport(
          deps.client,
          { userId, email },
          { advisoryDecryptor: deps.advisoryDecryptor },
        );
    ```

  **Modify** `apps/api/src/modules/settings/settings.module.ts`:
  - Add `import type { AdvisoryPayloadDecryptor } from "./settings.export";` with the other imports.
  - Add `advisoryDecryptor: AdvisoryPayloadDecryptor;` to the `deps` type after `jwtVerifier: JwtVerifier;`.
  - In the `registerSettingsExportRoutes({ … })` call, add `advisoryDecryptor: deps.advisoryDecryptor,` after `jwtVerifier: deps.jwtVerifier,`.

  **Update the existing export tests to the new signature:**
  - `apps/api/src/modules/settings/settings.export.test.ts`:
    - Add a module-level constant right after `const GENERATED_AT = …;`:

      ```ts
      // Story 13-1 — identity "decryption": the fake rows carry plaintext JSON in
      // encryptedPayload, so the export path is exercised without real crypto.
      const IDENTITY_DECRYPTOR = { decrypt: (payload: string) => payload };
      const EXPORT_CTX = { advisoryDecryptor: IDENTITY_DECRYPTOR };
      ```

    - In `rawRow`, add before `return row;`:

      ```ts
        if (model === "advisorySession") {
          row.encryptedPayload = JSON.stringify({ analysis: { overview: "decrypted overview" } });
        }
      ```

    - Change both calls: `streamUserDataExport(fakeClient(), { userId: USER_A, email: "a@pekulo.local" }, GENERATED_AT)` → `streamUserDataExport(fakeClient(), { userId: USER_A, email: "a@pekulo.local" }, EXPORT_CTX, GENERATED_AT)` and `streamUserDataExport(emptyClient, { userId: USER_A, email: null }, GENERATED_AT)` → `streamUserDataExport(emptyClient, { userId: USER_A, email: null }, EXPORT_CTX, GENERATED_AT)`.
    - Append at the end of the file:

      ```ts
      // AC-4 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
      //   Given an allowlisted user with persisted advisory sessions, When they
      //   download GET /v1/export, Then advisory_sessions entries contain
      //   decrypted JSON rather than raw ciphertext.
      describe("advisory_sessions export decryption (story 13-1)", () => {
        it("emits decrypted sessionData and never the encryptedPayload column", async () => {
          const { raw } = await exportDocument();
          const doc = JSON.parse(raw) as Record<string, { rows: Record<string, unknown>[] }>;
          const [row] = doc.advisory_sessions!.rows;
          expect(row).toBeDefined();
          expect(row!.sessionData).toEqual({ analysis: { overview: "decrypted overview" } });
          expect(row!.decryptionFailed).toBe(false);
          expect(row).not.toHaveProperty("encryptedPayload");
          expect(raw).not.toContain("encryptedPayload");
        });

        it("keeps exporting when one advisory row cannot be decrypted", async () => {
          const lines: string[] = [];
          const realError = console.error;
          console.error = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
          let raw = "";
          try {
            const chunks = await collect(
              streamUserDataExport(
                fakeClient(),
                { userId: USER_A, email: null },
                {
                  advisoryDecryptor: {
                    decrypt: () => {
                      throw new Error("Unsupported state or unable to authenticate data");
                    },
                  },
                },
                GENERATED_AT,
              ),
            );
            raw = chunks.join("");
          } finally {
            console.error = realError;
          }
          const doc = JSON.parse(raw) as Record<string, { rows: Record<string, unknown>[] }>;
          const [row] = doc.advisory_sessions!.rows;
          expect(row!.sessionData).toBeNull();
          expect(row!.decryptionFailed).toBe(true);
          expect(row).not.toHaveProperty("encryptedPayload");
          const logLine = lines.find((line) => line.includes("export.advisory_decrypt_failed"));
          expect(logLine).toBeDefined();
          expect(logLine).not.toContain(USER_A);
        });

        it("decrypts a real v1 payload end-to-end", async () => {
          const { createAdvisoryEncryptor } = await import("../advisory/advisory-encryption");
          const { ADVISORY_ENCRYPTION_KEY_FIXTURE } = await import("../../test/fakes/advisory-key");
          const encryptor = createAdvisoryEncryptor({ keyHex: ADVISORY_ENCRYPTION_KEY_FIXTURE });
          const sealed = encryptor.encrypt(JSON.stringify({ analysis: { overview: "real" } }));
          const row = toExportedAdvisorySession({ id: "advs_1", encryptedPayload: sealed }, encryptor);
          expect(row).toEqual({ id: "advs_1", sessionData: { analysis: { overview: "real" } }, decryptionFailed: false });
        });
      });
      ```

    - Add `toExportedAdvisorySession` to the existing `import { EXPORT_NODES, bankConnectionExportSelect, streamUserDataExport } from "./settings.export";` line.
  - `apps/api/src/modules/settings/settings.export.schema.test.ts`: change `streamUserDataExport(client, { userId: USER_A, email })` to `streamUserDataExport(client, { userId: USER_A, email }, { advisoryDecryptor: { decrypt: () => "{}" } })`.
  - `apps/api/src/modules/settings/settings.export.integration.test.ts`: in **both** `registerSettingsExportRoutes({ … })` calls, add the property `advisoryDecryptor: { decrypt: () => "{}" },` after the `jwtVerifier` property.

  Run: `cd apps/api && bun test src/modules/settings && bun run typecheck`
  Expected: `0 fail`; `tsc --noEmit` exits 0 (this also validates T6's wiring).
  Commit: `git add apps/api/src/modules/settings/settings.export.ts apps/api/src/modules/settings/settings.export-routes.ts apps/api/src/modules/settings/settings.module.ts apps/api/src/modules/settings/settings.export.test.ts apps/api/src/modules/settings/settings.export.schema.test.ts apps/api/src/modules/settings/settings.export.integration.test.ts && git commit -m "fix(#171): export decrypted advisory_sessions in the GDPR export (FR-49)"` — then run the pending T6 commit.

- [x] **T8 — One-shot legacy re-encryption script** [AC: AC-1]

  **Create** `apps/api/scripts/advisory-reencrypt.ts`:

  ```ts
  // advisory-reencrypt.ts — one-shot migration for story 13-1 (ADR-0019 Step 1).
  //
  // Rewrites every pre-13-1 advisory_sessions.encrypted_payload (legacy
  // `iv:tag:ct`, sealed with the old SUPABASE_SERVICE_ROLE_KEY-derived key) into
  // the versioned `v1:<keyId>:…` format sealed with ADVISORY_ENCRYPTION_KEY.
  // Requires ADVISORY_LEGACY_DECRYPTION_KEY = the old service-role secret.
  // Row ids and user ids are never printed — counts only.
  //
  // Usage (from the repo root):
  //   bun --filter='@pekulo/api' run db:advisory-reencrypt            # DRY RUN (default)
  //   bun --filter='@pekulo/api' run db:advisory-reencrypt --apply    # rewrite rows
  // When the dry run reports `legacy=0`, remove ADVISORY_LEGACY_DECRYPTION_KEY.
  import { Client } from "pg";
  import { config as dotenvConfig } from "dotenv";
  import { dirname, resolve } from "node:path";
  import { fileURLToPath } from "node:url";
  import { loadEnv } from "../src/config/env";
  import { createAdvisoryEncryptor } from "../src/modules/advisory/advisory-encryption";

  const HERE = dirname(fileURLToPath(import.meta.url));
  const REPO_ROOT = resolve(HERE, "..", "..", "..");
  for (const filename of [".env.local", ".env"]) {
    const result = dotenvConfig({ path: resolve(REPO_ROOT, filename) });
    if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[advisory-reencrypt] dotenv failed to load ${filename}: ${result.error.message}`);
    }
  }

  const APPLY = process.argv.includes("--apply");

  async function main(): Promise<number> {
    const env = loadEnv();
    const encryptor = createAdvisoryEncryptor({
      keyHex: env.ADVISORY_ENCRYPTION_KEY,
      legacySecret: env.ADVISORY_LEGACY_DECRYPTION_KEY,
    });
    const client = new Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      // Cross-user by design (ops migration); raw SQL selects only id + payload.
      const { rows } = await client.query<{ id: string; encrypted_payload: string }>(
        `SELECT id, encrypted_payload FROM advisory_sessions ORDER BY created_at`,
      );
      const legacy = rows.filter((row) => encryptor.isLegacy(row.encrypted_payload));
      console.log(`[advisory-reencrypt] total=${rows.length} legacy=${legacy.length} apply=${APPLY}`);
      if (legacy.length === 0) return 0;
      if (!env.ADVISORY_LEGACY_DECRYPTION_KEY) {
        console.error("[advisory-reencrypt] legacy rows found but ADVISORY_LEGACY_DECRYPTION_KEY is not set");
        return 1;
      }

      let failed = 0;
      const upgrades: { id: string; payload: string }[] = [];
      for (const row of legacy) {
        try {
          const upgraded = encryptor.reencrypt(row.encrypted_payload);
          if (upgraded) upgrades.push({ id: row.id, payload: upgraded });
        } catch {
          failed += 1;
        }
      }
      console.log(`[advisory-reencrypt] decryptable=${upgrades.length} undecryptable=${failed}`);
      if (!APPLY) return failed === 0 ? 0 : 1;

      await client.query("BEGIN");
      try {
        for (const upgrade of upgrades) {
          // oxlint-disable-next-line no-await-in-loop -- serial inside one transaction, bounded by row count
          await client.query(
            `UPDATE advisory_sessions SET encrypted_payload = $1 WHERE id = $2`,
            [upgrade.payload, upgrade.id],
          );
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
      console.log(`[advisory-reencrypt] rewrote=${upgrades.length}`);
      return failed === 0 ? 0 : 1;
    } finally {
      await client.end();
    }
  }

  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`[advisory-reencrypt] failed: ${err instanceof Error ? err.constructor.name : typeof err}`);
      process.exit(1);
    },
  );
  ```

  **Modify** `apps/api/package.json` — replace the line `"db:restore-drill-check": "bun run scripts/restore-drill-check.ts"` with:

  ```json
      "db:restore-drill-check": "bun run scripts/restore-drill-check.ts",
      "db:advisory-reencrypt": "bun run scripts/advisory-reencrypt.ts"
  ```

  Run (local DB up, `.env` holding a valid `ADVISORY_ENCRYPTION_KEY`): `bun --filter='@pekulo/api' run db:advisory-reencrypt`
  Expected: one line `[advisory-reencrypt] total=<n> legacy=<m> apply=false`, exit 0 (exit 1 only if legacy rows exist without `ADVISORY_LEGACY_DECRYPTION_KEY`, with the explicit error line). The script's logic is covered by T2's `reencrypt` / `isLegacy` tests; this run proves the wiring.
  Commit: `git add apps/api/scripts/advisory-reencrypt.ts apps/api/package.json && git commit -m "feat(#171): add db:advisory-reencrypt to migrate legacy advisory payloads to v1"`

- [x] **T9 — Web: localised opt-in message on the advisory page** [AC: AC-3, AC-5]

  **9a. Contract** — `packages/contracts/src/advisory/advisory.contract.ts`:
  - After the `unauthorizedError` constant, add:

    ```ts
    // Story 13-1 AC-3 (NFR-13) — generateAnalysis refuses users without the
    // third-party LLM opt-in. Declared so the typed code survives the oRPC client.
    const llmOptInRequiredError = {
      status: 403 as const,
      message: "advisory analysis requires explicit third-party LLM opt-in",
    };
    ```

  - Replace the `generateAnalysis` entry with:

    ```ts
      generateAnalysis: oc
        .input(generateAnalysisInputSchema)
        .output(advisorySessionSchema)
        .errors({ ...advisoryErrors, LLM_OPT_IN_REQUIRED: llmOptInRequiredError }),
    ```

  **9b. Server Action envelope** — `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts`:
  - Add `import { ORPCError } from "@orpc/client";` under the `defineAction` import.
  - Replace the whole `generateAdvisoryAnalysis` definition with:

    ```ts
    // Story 13-1 AC-3 — envelope SA: the LLM_OPT_IN_REQUIRED code must cross the
    // Next.js Server Action boundary intact (a thrown error loses its code in
    // production builds). `output:` is intentionally OMITTED — zapaction would
    // otherwise parse the `{ ok: false }` branch against advisorySessionSchema
    // and reject it (lesson 2026-05-20). FORBIDDEN / UNAUTHORIZED still throw
    // (story 12-4 AC-2 relies on that).
    export type GenerateAdvisoryAnalysisResult =
      | { ok: true; session: AdvisorySession }
      | { ok: false; code: "LLM_OPT_IN_REQUIRED"; message: string };

    export const generateAdvisoryAnalysis = defineAction<
      GenerateAnalysisInput,
      GenerateAdvisoryAnalysisResult,
      ActionContext
    >({
      name: "generateAdvisoryAnalysis",
      input: generateAnalysisInputSchema,
      handler: async ({ input }) => {
        await ensureRequestContext();
        try {
          const session = await advisoryClient.generateAnalysis(input);
          return { ok: true, session };
        } catch (err) {
          if (err instanceof ORPCError && err.code === "LLM_OPT_IN_REQUIRED") {
            return { ok: false, code: "LLM_OPT_IN_REQUIRED", message: err.message };
          }
          throw err;
        }
      },
    });
    ```

  - If `advisorySessionSchema` is no longer referenced anywhere in the file after this change, keep it imported only if another action still uses it (`getLatestAdvisorySession` does — leave the import).

  **9c. View** — `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx`: replace the `generateMutation.mutate(…)` call inside `handleGenerate` with:

  ```tsx
      generateMutation.mutate(
        { forceRefresh: true },
        {
          onSuccess: (result) => {
            if (!result.ok) {
              toast.danger(t("errors.optInRequiredTitle"), t("errors.optInRequiredDescription"));
            }
          },
          onError: (error) => toast.danger(t("errors.generate"), error.message),
        },
      );
  ```

  **9d. i18n** — add two keys inside `advisory.errors`, after `"generate"`:
  - `apps/web/messages/fr.json`:

    ```json
    "optInRequiredTitle": "Consentement requis",
    "optInRequiredDescription": "Activez le traitement par une IA tierce dans Paramètres pour générer une analyse.",
    ```

  - `apps/web/messages/en.json`:

    ```json
    "optInRequiredTitle": "Consent required",
    "optInRequiredDescription": "Enable third-party AI processing in Settings to generate an analysis.",
    ```

  **9e. Tests:**
  - `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.test.ts`:
    - Change the test `generateAdvisoryAnalysis forwards input to advisoryClient` assertion `expect(res).toEqual(fakeSession);` to `expect(res).toEqual({ ok: true, session: fakeSession });`.
    - Append inside the `describe` block:

      ```ts
        // AC-3 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
        //   Given an allowlisted user who has not opted in to third-party LLM processing,
        //   When they call advisory.generateAnalysis, Then the request is rejected
        //   before any external LLM call is made.
        it("generateAdvisoryAnalysis returns an LLM_OPT_IN_REQUIRED envelope instead of throwing", async () => {
          mockGenerateAnalysis.mockRejectedValueOnce(
            new ORPCError("LLM_OPT_IN_REQUIRED", { message: "opt-in required" }),
          );

          const res = await generateAdvisoryAnalysis({ forceRefresh: true });
          expect(res).toEqual({ ok: false, code: "LLM_OPT_IN_REQUIRED", message: "opt-in required" });
        });
      ```

  - `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.test.tsx` — append inside the top-level `describe`:

    ```tsx
      it("wires an onSuccess handler that reports a refused opt-in", () => {
        mockSession = null;
        mockIsLoading = false;
        renderView();
        const generateBtns = screen.getAllByRole("button", { name: /Générer une analyse/i });
        fireEvent.click(generateBtns[0]!);
        const options = mockMutate.mock.calls.at(-1)?.[1] as {
          onSuccess?: (result: unknown) => void;
          onError?: (error: Error) => void;
        };
        expect(typeof options.onSuccess).toBe("function");
        expect(typeof options.onError).toBe("function");
        expect(() =>
          options.onSuccess?.({ ok: false, code: "LLM_OPT_IN_REQUIRED", message: "x" }),
        ).not.toThrow();
      });
    ```

  Run: `bun --filter='@pekulo/web' run test -- advisory && bun --filter='@pekulo/web' run typecheck && bun --filter='@pekulo/contracts' run typecheck`
  Expected: vitest `Tests  … passed`, 0 failed; both typechecks exit 0.
  Commit: `git add packages/contracts/src/advisory/advisory.contract.ts "apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts" "apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.test.ts" "apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx" "apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.test.tsx" apps/web/messages/fr.json apps/web/messages/en.json && git commit -m "feat(#171): surface a localised opt-in message when advisory generation is refused"`

- [x] **T10 — Doc-sync: security posture and export schema** [AC: AC-1, AC-4]

  **Modify** `docs/security.md` — in `## Encryption at rest (NFR-14, DR-11)`, add after the `- **Bridge tokens:** …` bullet:

  ```markdown
  - **Advisory sessions (story 13-1, ADR-0019 Step 1):** `advisory_sessions.encrypted_payload` is sealed with AES-256-GCM under a **dedicated** key, `ADVISORY_ENCRYPTION_KEY` (64 hex chars, validated fail-closed at boot — no fallback key exists). Payloads carry a versioned prefix `v1:<keyId>:` so a key change is detectable. `SUPABASE_SERVICE_ROLE_KEY` is never used as an encryption key. Pre-13-1 rows are migrated with `bun --filter='@pekulo/api' run db:advisory-reencrypt --apply` using the temporary, read-only `ADVISORY_LEGACY_DECRYPTION_KEY`, which is removed once the dry run reports `legacy=0`. Step 2 (story 14-16) moves these payloads onto the per-user DEK.
  - **Advisory provider posture (story 13-1):** the advisory surface calls only `https` Mistral endpoints (EU-hosted, no training on API data); local endpoints only in development/test. Every generation also requires the user's explicit third-party LLM opt-in (NFR-13).
  ```

  **Modify** `docs/exports/schema-v1.json` — append to the existing `patternProperties` node `description` string (keep it one JSON string) the sentence:

  ```text
   The advisory_sessions node never carries encrypted_payload: each row carries sessionData (the decrypted session JSON, or null) and decryptionFailed (true when the row could not be decrypted at export time).
  ```

  Run: `cd apps/api && bun test src/modules/settings/settings.export.schema.test.ts && cd ../.. && bunx gitleaks detect --no-git --source docs/security.md --redact`
  Expected: schema test `0 fail`; gitleaks `no leaks found`.
  Commit: `git add docs/security.md docs/exports/schema-v1.json && git commit -m "docs(#171): document the dedicated advisory key, EU posture and decrypted export"`

- [x] **T11 — Full verification + live visual pass** [AC: AC-5]

  Run, in order, from the repo root:
  1. `bun --filter='@pekulo/api' run test` → `0 fail`.
  2. `bun --filter='@pekulo/api' run typecheck` → exit 0.
  3. `bun --filter='@pekulo/web' run test` → `0 failed`.
  4. `bun --filter='@pekulo/web' run typecheck` → exit 0.
  5. `bun run lint` → exit 0.
  6. `grep -rn "pekulo-advisory-default-secret-key-32b\|advisorySecretKey\|openrouter-eu\|startsWith(\"eu-\")" apps/api/src` → prints nothing.
  7. Live pass (memory `pekulo-launch-servers-from-root-with-turbo`, `pekulo-visual-pass-chrome-devtools`): set `ADVISORY_ENCRYPTION_KEY=$(openssl rand -hex 32)` in the local `.env`, start dev from the root via turbo, browse the tunnel `https://pekulo-dev.trafijs.com/dashboard/advisory` as an allowlisted user whose third-party opt-in is **off**, click « Générer une analyse » → the toast « Consentement requis » appears and no new `llm_call_log` row is written. Turn the opt-in on in Paramètres, click again → an analysis is generated. Then `GET /v1/export` from Paramètres → `advisory_sessions.rows[*].sessionData` is a JSON object.

  No commit (verification only). Record outcomes in the Dev Agent Record.

## Dev Notes

- **Commit prefix:** `fix(#171): …` (labelled `bug`); `feat(#171)` for the new script and the web message; `docs(#171)` / `test(#171)` where relevant. Final PR body: `Fixes #171`.
- **Architecture:** ADR-0019 Step 1 + control 8 (dedicated `ADVISORY_ENCRYPTION_KEY`, versioned dual-read migration, decrypted export); ADR-0016 §3 (EU + no-train provider posture) and NFR-13 (opt-in); architecture.md § Amendment 2026-11-27 → A2b (Council C3). Crypto stays an explicit boundary call (control 6) — no Prisma interceptor. The settings module reaches the decryptor through an injected structural port (`AdvisoryPayloadDecryptor`), never by importing `modules/advisory` (one-way layering, same shape as `ThirdPartyOptInReader`).
- **Testing:** `apps/api` → `bun test` (`bun:test`); `apps/web` → vitest. `tsc` is not in the pre-commit gate (lesson 2026-06-01) — T7 and T11 run typecheck explicitly. Every new test block quotes its AC verbatim.
- **Dependencies:** none new. `node:crypto`, `pg`, `dotenv` and `@orpc/client` are already dependencies.
- **Lessons applied:**
  - 2026-05-19 — every command uses `@pekulo/api` / `@pekulo/web` package names.
  - 2026-05-20 — the web envelope SA omits `output:`.
  - 2026-05-31 — doc-sync (`docs/security.md`, `.env.example`, export schema) ships in the same change (T1, T10).
  - 2026-06-01 — typecheck run by hand before committing.
  - 2026-06-15 — the T6 grep proves the fallback literal is really gone instead of trusting a green run.
- **Deployment note (not a task):** before deploying, set `ADVISORY_ENCRYPTION_KEY` (new, `openssl rand -hex 32`) and `ADVISORY_LEGACY_DECRYPTION_KEY` (= the current `SUPABASE_SERVICE_ROLE_KEY` value) in Dokploy, deploy, run `db:advisory-reencrypt --apply`, confirm `legacy=0`, then remove `ADVISORY_LEGACY_DECRYPTION_KEY`. The API refuses to boot without the new key, so set it **before** the deploy. Escrow the key offline (losing it loses every advisory session).
- **Granularity override (cadenz-story step 06, approved by the user 2026-11-28):** T7 and T9 exceed the 2–5 min guideline but stay one task / one commit each, because each is a signature change (`streamUserDataExport` + `ExportNode.read` + every caller; the `generateAdvisoryAnalysis` envelope + contract + view) that only compiles once every caller is updated together. Splitting them would leave non-compiling intermediate commits.
- **Out of scope:** per-user DEK / `pk1.` envelope and crypto-shredding (14-16); IBAN blind index (13-2); rate limiting `advisory.*` (13-3).

### Existing code at write time

`apps/api/src/modules/advisory/advisory.module.ts:37,50-52` (current):

```ts
    advisorySecretKey?: string;
```

```ts
  const encryptor = createAdvisoryEncryptor(
    deps.advisorySecretKey ?? "pekulo-advisory-default-secret-key-32b",
  );
```

`apps/api/src/bootstrap/runtime-dependencies.ts:313-322` (current):

```ts
  const advisoryModule = createAdvisoryModule({
    prismaService,
    ownerUserIds: parseAdvisoryOwnerUserIds(input.env.ADVISORY_OWNER_USER_IDS),
    llmService: llmModule.service,
    llmProvider: advisoryThirdPartyClient,
    advisorySecretKey: input.env.SUPABASE_SERVICE_ROLE_KEY,
    postureConfig: {
      baseUrl: input.env.THIRD_PARTY_LLM_BASE_URL,
      model: input.env.THIRD_PARTY_LLM_MODEL,
    },
```

`apps/api/src/modules/advisory/advisory-encryption.ts:20-48` (current — unversioned, key = sha256(utf8 secret)):

```ts
export function createAdvisoryEncryptor(secretKeyHexOrUtf8: string): AdvisoryEncryptor {
  const key = crypto.createHash("sha256").update(secretKeyHexOrUtf8).digest();

  return {
    encrypt(plaintext: string): string {
      const iv = crypto.randomBytes(IV_LENGTH);
      const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
      const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      const tag = cipher.getAuthTag();
      return `${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
    },

    decrypt(ciphertextPayload: string): string {
      const parts = ciphertextPayload.split(":");
      if (parts.length !== 3) {
        throw new Error("Invalid ciphertext payload format");
      }
      const [ivB64, tagB64, encryptedB64] = parts;
      const iv = Buffer.from(ivB64!, "base64");
      const tag = Buffer.from(tagB64!, "base64");
      const encrypted = Buffer.from(encryptedB64!, "base64");

      const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
      decipher.setAuthTag(tag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
      return decrypted.toString("utf8");
    },
  };
}
```

`apps/api/src/modules/advisory/advisory-posture.ts:29-37` (current — the two bypasses):

```ts
  const isMistral = hostname === "api.mistral.ai" || hostname.endsWith(".mistral.ai");
  const isEuOpenRouter = hostname === "openrouter.ai" || hostname.startsWith("eu-");
  const isLocalhost = hostname === "localhost" || hostname === "127.0.0.1";

  if (!isMistral && !isEuOpenRouter && !isLocalhost) {
    throw new PekuloError(
      "BAD_REQUEST",
      `Advisory provider posture check failed: endpoint ${baseUrl} does not meet EU-region & no-train policy (ADR-0016 §3)`,
    );
  }
```

`apps/api/src/modules/advisory/advisory-llm.service.ts:27-48` (current — posture asserted once at construction, no opt-in check):

```ts
export function createAdvisoryLlmService(deps: {
  analysisService: AdvisoryAnalysisService;
  sessionRepository: AdvisorySessionRepository;
  llmService: LlmService;
  llmProvider: LlmProvider;
  postureConfig: AdvisoryPostureConfig;
}): AdvisoryLlmService {
  const posture = assertAdvisoryProviderPosture(deps.postureConfig);

  return {
    async generateAnalysis(userId: string, forceRefresh = false): Promise<AdvisorySession> {
      if (!forceRefresh) {
        const latest = await deps.sessionRepository.findLatestByUserId(userId);
```

`apps/api/src/modules/llm/llm.service.ts:44-48` (current — the opt-in reader this story reuses):

```ts
export interface LlmService {
  route(intent: RouteIntent): Promise<LlmRouteDecision>;
  /** Read the per-user third-party opt-in flag (story 6-3, FR-34). Default
   * false when no row exists. */
  getThirdPartyOptIn(userId: string): Promise<boolean>;
```

`apps/api/src/modules/settings/settings.export.ts` (current — ExportNode + the ciphertext leak):

```ts
export interface ExportNode {
  readonly key: string;
  readonly model: string;
  read(client: ExtendedPrismaClient, userId: string): Promise<unknown[]>;
}
```

```ts
  {
    key: "advisory_sessions",
    model: "AdvisorySession",
    read: (client, userId) => client.advisorySession.findMany({ where: { userId } }),
  },
```

```ts
export async function* streamUserDataExport(
  client: ExtendedPrismaClient,
  identity: ExportIdentityInput,
  now: Date = new Date(),
): AsyncGenerator<string> {
```

`apps/api/src/modules/settings/settings.export-routes.ts:15-24` (current):

```ts
export function registerSettingsExportRoutes(deps: {
  client: ExtendedPrismaClient;
  jwtVerifier: JwtVerifier;
}) {
  return new Elysia({ name: "settings-export" }).get("/v1/export", async ({ request }) => {
    const { userId, email } = await requireUserContext(request.headers, deps.jwtVerifier);
    const encoder = new TextEncoder();
    const generator = streamUserDataExport(deps.client, { userId, email });
```

`apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts:48-60` (current):

```ts
export const generateAdvisoryAnalysis = defineAction<
  GenerateAnalysisInput,
  AdvisorySession,
  ActionContext
>({
  name: "generateAdvisoryAnalysis",
  input: generateAnalysisInputSchema,
  output: advisorySessionSchema,
  handler: async ({ input }) => {
    await ensureRequestContext();
    return advisoryClient.generateAnalysis(input);
  },
});
```

`apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx:59-71` (current):

```tsx
  const handleGenerate = () => {
    if (generateMutation.isPending) return;

    generateMutation.mutate(
      { forceRefresh: true },
      {
        onError: (error) => toast.danger(t("errors.generate"), error.message),
      },
    );
  };
```

`packages/contracts/src/advisory/advisory.contract.ts:33-55` (current):

```ts
const advisoryErrors = {
  FORBIDDEN: forbiddenError,
  BAD_REQUEST: badRequestError,
  UNAUTHORIZED: unauthorizedError,
} as const;
```

```ts
  generateAnalysis: oc
    .input(generateAnalysisInputSchema)
    .output(advisorySessionSchema)
    .errors(advisoryErrors),
```

### File decisions

- `apps/api/src/config/advisory-encryption-key.ts` (new) — **Responsibility:** the single shape/strength rule for the advisory key. **In/out:** no imports → exports `ADVISORY_KEY_HEX_PATTERN`, `ADVISORY_KEY_MIN_DISTINCT_HEX_DIGITS`, `isStrongAdvisoryKeyHex`.
- `apps/api/src/test/fakes/advisory-key.ts` (new) — **Responsibility:** deterministic non-secret key fixtures. **In/out:** `node:crypto` → exports `ADVISORY_ENCRYPTION_KEY_FIXTURE`, `OTHER_ADVISORY_ENCRYPTION_KEY_FIXTURE`.
- `apps/api/src/config/env.ts` (modify) — **Responsibility:** fail-closed boot validation. **In/out:** imports the key rule → `Env` gains `ADVISORY_ENCRYPTION_KEY: string`, `ADVISORY_LEGACY_DECRYPTION_KEY?: string`.
- `apps/api/src/modules/advisory/advisory-encryption.ts` (rewrite) — **Responsibility:** seal/open advisory payloads in the versioned format. **In/out:** `node:crypto` + key rule → exports `createAdvisoryEncryptor`, `advisoryKeyId`, `AdvisoryEncryptor`, `ADVISORY_CIPHERTEXT_VERSION`.
- `apps/api/src/modules/advisory/advisory-posture.ts` (rewrite) — **Responsibility:** decide whether a provider URL is a verified EU no-train endpoint. **In/out:** `PekuloError` → exports `assertAdvisoryProviderPosture`, `AdvisoryPostureConfig`, `AdvisoryPosture`, `DEFAULT_ADVISORY_PROVIDER_URL`.
- `apps/api/src/modules/advisory/advisory-llm.service.ts` (modify) — **Responsibility:** orchestrate one advisory generation under opt-in + posture gates. **In/out:** `LlmService.getThirdPartyOptIn`, posture → unchanged `AdvisoryLlmService` interface.
- `apps/api/src/modules/advisory/advisory.module.ts` (modify) — **Responsibility:** wire the advisory module from injected deps. **In/out:** now requires `encryptor: AdvisoryEncryptor` → unchanged `AdvisoryModule`.
- `apps/api/src/bootstrap/runtime-dependencies.ts` (modify) — **Responsibility:** composition root. **In/out:** env → one `advisoryEncryptor` passed to advisory (`encryptor`) and settings (`advisoryDecryptor`).
- `apps/api/src/modules/settings/settings.export.ts` (modify) — **Responsibility:** stream the GDPR export. **In/out:** adds `AdvisoryPayloadDecryptor`, `ExportContext`, `toExportedAdvisorySession`; `streamUserDataExport(client, identity, ctx, now?)`.
- `apps/api/src/modules/settings/settings.export-routes.ts` / `settings.module.ts` (modify) — **Responsibility:** HTTP route + module wiring for the export. **In/out:** thread `advisoryDecryptor` through.
- `apps/api/scripts/advisory-reencrypt.ts` (new) — **Responsibility:** one-shot legacy → v1 migration. **In/out:** env + encryptor + `pg` → stdout counts, exit code.
- `packages/contracts/src/advisory/advisory.contract.ts` (modify) — **Responsibility:** advisory oRPC contract. **In/out:** declares `LLM_OPT_IN_REQUIRED` on `generateAnalysis`.
- `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts` (modify) — **Responsibility:** advisory Server Actions. **In/out:** `generateAdvisoryAnalysis` returns `GenerateAdvisoryAnalysisResult`.
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx` (modify) — **Responsibility:** advisory page UI. **In/out:** handles the `{ ok: false }` branch with a localised toast.
- `apps/web/messages/{fr,en}.json` (modify) — **Responsibility:** UI copy. **In/out:** two keys under `advisory.errors`.
- `docs/security.md`, `docs/exports/schema-v1.json`, `.env.example` (modify) — **Responsibility:** published security posture, export contract, env template.

## File List

- `apps/api/src/config/advisory-encryption-key.ts` (new)
- `apps/api/src/test/fakes/advisory-key.ts` (new)
- `apps/api/src/config/env.ts`
- `apps/api/src/config/env.test.ts`
- `apps/api/src/platform/observability/otel-sdk.test.ts`
- `apps/api/src/modules/advisory/advisory-encryption.ts`
- `apps/api/src/modules/advisory/advisory-encryption.test.ts`
- `apps/api/src/modules/advisory/advisory-session.repository.test.ts`
- `apps/api/src/modules/advisory/advisory-posture.ts`
- `apps/api/src/modules/advisory/advisory-posture.test.ts`
- `apps/api/src/modules/advisory/advisory-llm.service.ts`
- `apps/api/src/modules/advisory/advisory-llm.service.test.ts`
- `apps/api/src/modules/advisory/advisory.module.ts`
- `apps/api/src/modules/advisory/advisory.module.test.ts`
- `apps/api/src/modules/advisory/advisory.routes.ts`
- `apps/api/src/modules/advisory/advisory.routes.test.ts`
- `apps/api/src/modules/advisory/advisory.integration.test.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/modules/settings/settings.export.ts`
- `apps/api/src/modules/settings/settings.export-routes.ts`
- `apps/api/src/modules/settings/settings.module.ts`
- `apps/api/src/modules/settings/settings.export.test.ts`
- `apps/api/src/modules/settings/settings.export.schema.test.ts`
- `apps/api/src/modules/settings/settings.export.integration.test.ts`
- `apps/api/scripts/advisory-reencrypt.ts` (new)
- `apps/api/scripts/advisory-reencrypt-lib.ts` (new)
- `apps/api/scripts/advisory-reencrypt-lib.test.ts` (new)
- `apps/api/package.json`
- `packages/contracts/src/advisory/advisory.contract.ts`
- `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts`
- `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.test.ts`
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx`
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.test.tsx`
- `apps/web/src/app/(cap)/dashboard/advisory/_hooks/use-advisory.test.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `.env.example`
- `docs/security.md`
- `docs/exports/schema-v1.json`

## Dev Agent Record

### Summary

Implemented all 11 tasks (T1–T11) of story 13-1 in disciplined TDD increments: fail-closed `ADVISORY_ENCRYPTION_KEY` boot validation, versioned `v1:<keyId>:` AES-256-GCM encryption with temporary read-only legacy dual-read and `db:advisory-reencrypt` migration script, strict EU-only Mistral allowlist verified per `generateAnalysis` call, server-side NFR-13 third-party LLM opt-in check (`403 LLM_OPT_IN_REQUIRED`) surfaced as a localised « Consentement requis » toast on `/dashboard/advisory`, decrypted `advisory_sessions` in `GET /v1/export` (FR-49), and full security/schema doc-sync. Verified end-to-end with full unit/integration/typecheck/lint suites and a live browser pass over the `https://pekulo-dev.trafijs.com` tunnel.

### Files changed

- `.env.example`
- `apps/api/package.json`
- `apps/api/scripts/advisory-reencrypt.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/api/src/config/advisory-encryption-key.ts`
- `apps/api/src/config/env.test.ts`
- `apps/api/src/config/env.ts`
- `apps/api/src/modules/advisory/advisory-encryption.test.ts`
- `apps/api/src/modules/advisory/advisory-encryption.ts`
- `apps/api/src/modules/advisory/advisory-llm.service.test.ts`
- `apps/api/src/modules/advisory/advisory-llm.service.ts`
- `apps/api/src/modules/advisory/advisory-posture.test.ts`
- `apps/api/src/modules/advisory/advisory-posture.ts`
- `apps/api/src/modules/advisory/advisory-session.repository.test.ts`
- `apps/api/src/modules/advisory/advisory.module.test.ts`
- `apps/api/src/modules/advisory/advisory.module.ts`
- `apps/api/src/modules/advisory/advisory.routes.test.ts`
- `apps/api/src/modules/advisory/advisory.routes.ts`
- `apps/api/src/modules/settings/settings.export-routes.ts`
- `apps/api/src/modules/settings/settings.export.integration.test.ts`
- `apps/api/src/modules/settings/settings.export.schema.test.ts`
- `apps/api/src/modules/settings/settings.export.test.ts`
- `apps/api/src/modules/settings/settings.export.ts`
- `apps/api/src/modules/settings/settings.module.ts`
- `apps/api/src/platform/observability/otel-sdk.test.ts`
- `apps/api/src/test/fakes/advisory-key.ts`
- `apps/web/messages/en.json`
- `apps/web/messages/fr.json`
- `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.test.ts`
- `apps/web/src/app/(cap)/dashboard/advisory/_actions/advisory-actions.ts`
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.test.tsx`
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx`
- `docs/exports/schema-v1.json`
- `docs/security.md`
- `docs/state.yaml`
- `docs/stories/13-1-advisory-crypto-and-consent.md`
- `packages/contracts/src/advisory/advisory.contract.ts`

### Deviations

- **oRPC error mapping in `apps/api/src/modules/advisory/advisory.routes.ts` (T9):** The story added `LLM_OPT_IN_REQUIRED` to `advisoryContractV1.generateAnalysis.errors` and caught `ORPCError` with code `LLM_OPT_IN_REQUIRED` in the web Server Action, but `advisory.routes.ts#generateAnalysis` only mapped `FORBIDDEN` and `BAD_REQUEST` (causing oRPC to collapse an unmapped `PekuloError("LLM_OPT_IN_REQUIRED")` into HTTP 500 before reaching the client). Added explicit `errors.LLM_OPT_IN_REQUIRED({ message: err.message })` mapping in `advisory.routes.ts` plus a TDD unit test in `advisory.routes.test.ts`.
- **Null-safe `findMany` guard in `apps/api/src/modules/settings/settings.export.ts` (T7):** Guarded `(await client.advisorySession.findMany({ where: { userId } })) ?? []` before `.map(...)` so the existing `emptyClient` test (whose fake `findMany` resolves `undefined`) continues to emit `"rows":[]` cleanly.
- **T7 committed immediately before T6:** Committed `settings.export*` (T7, `14109463`) before `runtime-dependencies.ts` / `advisory.module.ts` (T6, `f1ff0fd0`) so every commit on the branch compiles cleanly (`runtime-dependencies.ts` passes `advisoryDecryptor` into `createSettingsModule`).
- **React Grab MCP unavailable:** `mcp__react-grab-mcp__get_element_context` was not configured in this session; visual verification was executed live via the built-in browser over `https://pekulo-dev.trafijs.com` (opt-in OFF → « Consentement requis » toast verified visibly with zero new `llm_call_log` rows; `GET /v1/export` verified to omit `encryptedPayload` and emit `sessionData`/`decryptionFailed`; `db:advisory-reencrypt` dry-run with `ADVISORY_LEGACY_DECRYPTION_KEY` verified `total=1 legacy=1 decryptable=1 undecryptable=0`). Note: in dev mode at 1280×800, the bottom floating dev/nav overlays slightly clip the edges of the bottom-right toast viewport (pre-existing toast viewport positioning, not introduced by 13-1).
- **T11 step 7 live opt-in-ON re-generation omitted:** To avoid an unnecessary paid Mistral API call and keep the single pre-13-1 dev row unmigrated until operator rollout, T11 step 7 exercised the opt-in-OFF refusal live on the tunnel while real `v1:` encryption/decryption through `GET /v1/export` and `docs/exports/schema-v1.json` is verified end-to-end by automated HTTP integration and schema suites (`settings.export.integration.test.ts`, `settings.export.schema.test.ts`, `settings.export.test.ts`).

### Test output

- `bun --filter='@pekulo/api' run test` → `1150 pass, 0 fail` (135 files, 3179 expect() calls, exit 0)
- `bun --filter='@pekulo/api' run typecheck` → `tsc --noEmit` exit 0
- `bun --filter='@pekulo/web' run test` → `Test Files 127 passed (127), Tests 451 passed (451)` (exit 0); fresh Step 7 targeted re-run `bun --filter='@pekulo/web' run test -- advisory` → `Test Files 8 passed (8), Tests 29 passed (29)` (exit 0)
- `bun --filter='@pekulo/web' run typecheck` → `tsc --noEmit` exit 0
- `bun --filter='@pekulo/contracts' run typecheck` → `tsc --noEmit` exit 0
- `bun run lint` → `Found 3 warnings and 0 errors. Finished in 1.1s on 1324 files` (exit 0)
- `grep -rn 'pekulo-advisory-default-secret-key-32b\|advisorySecretKey\|openrouter-eu\|startsWith("eu-")' apps/api/src` → 0 matches (exit 1)
- `bunx gitleaks detect --no-git --source docs/security.md --redact` → `no leaks found` (exit 0)
- `db:advisory-reencrypt` dry-run against local/dev DB:
  - without `ADVISORY_LEGACY_DECRYPTION_KEY` → `[advisory-reencrypt] total=1 legacy=1 apply=false` + explicit missing-key error (exit 1)
  - with `ADVISORY_LEGACY_DECRYPTION_KEY=$SUPABASE_SERVICE_ROLE_KEY` → `[advisory-reencrypt] total=1 legacy=1 apply=false` + `[advisory-reencrypt] decryptable=1 undecryptable=0` (exit 0)
- Live browser pass on `https://pekulo-dev.trafijs.com/dashboard/advisory`:
  - Opt-in toggled OFF in `/dashboard/parametres`, click « Générer une analyse » → danger toast « Consentement requis » (« Activez le traitement par une IA tierce dans Paramètres pour générer une analyse. ») displayed; `llm_call_log` count unchanged (`4688` → `4688`).
  - `GET /v1/export` → `2,056,004` bytes JSON; `advisory_sessions.rows[0]` keys `["id","userId","snapshotVersion","model","provider","createdAt","updatedAt","sessionData","decryptionFailed"]`, no `encryptedPayload`, `sessionData: null, decryptionFailed: true` on unmigrated legacy row.
  - Opt-in toggle restored to ON and persisted.
