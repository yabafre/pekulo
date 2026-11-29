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

const ADVISORY_CIPHERTEXT_VERSION = "v1";

export interface AdvisoryEncryptor {
  /** Id of the active key (8 hex chars) — written into every v1 payload. */
  readonly keyId: string;
  encrypt(plaintext: string): string;
  decrypt(ciphertextPayload: string): string;
  /** True for a pre-13-1 `iv:tag:ct` payload. */
  isLegacy(ciphertextPayload: string): boolean;
  /** Legacy payload → freshly sealed v1 payload; current v1 payload → null; invalid/unknown keyId → throws. */
  reencrypt(ciphertextPayload: string): string | null;
}

interface AdvisoryEncryptorOptions {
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
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
    throw new Error("Invalid ciphertext payload format");
  }
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: TAG_LENGTH,
  });
  decipher.setAuthTag(tag);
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
  const trimmedLegacy = options.legacySecret?.trim();
  const legacyKey =
    trimmedLegacy && trimmedLegacy.length > 0
      ? crypto.createHash("sha256").update(trimmedLegacy).digest()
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
      const parts = ciphertextPayload.split(":");
      if (parts.length === 5 && parts[0] === ADVISORY_CIPHERTEXT_VERSION) {
        if (parts[1] !== keyId) {
          throw new Error(`Advisory payload sealed with unknown key id ${parts[1]}`);
        }
        return null;
      }
      if (parts.length === 3) {
        return `${ADVISORY_CIPHERTEXT_VERSION}:${keyId}:${seal(key, decrypt(ciphertextPayload))}`;
      }
      throw new Error("Invalid ciphertext payload format");
    },
  };
}
