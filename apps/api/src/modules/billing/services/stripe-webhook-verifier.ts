// apps/api/src/modules/billing/services/stripe-webhook-verifier.ts
// Story 14-4 (ADR-0021, ADR-0022, NFR-33). Pure HMAC-SHA256 verifier for
// Stripe webhook signatures (`Stripe-Signature: t=<unix_ts>,v1=<hex>[,v1=<hex>]`).
//
// Stripe signs `${t}.${rawBody}` (UTF-8 raw bytes). Enforces:
//   - Mandatory `t=` timestamp within MAX_STRIPE_REPLAY_AGE_SECONDS (300 s).
//   - Only `v1` signatures accepted (non-v1 schemes ignored — downgrade defense).
//   - Constant-time comparison via `node:crypto.timingSafeEqual`.
//   - Rotation window support (`STRIPE_WEBHOOK_SECRET` + optional `_PREVIOUS`).

import { createHmac, timingSafeEqual } from "node:crypto";

export interface StripeVerifyResult {
  valid: boolean;
  timestampSec?: number;
  reason?: string;
}

export const MAX_STRIPE_REPLAY_AGE_SECONDS = 300;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;

export function verifyStripeSignature(args: {
  rawBody: Uint8Array;
  header: string | null;
  secrets: string[];
  nowMs?: number;
}): StripeVerifyResult {
  const { rawBody, header, secrets } = args;

  if (!header) return { valid: false, reason: "missing-header" };
  if (secrets.length === 0) return { valid: false, reason: "no-secrets-configured" };

  const parts = header.split(",").map((p) => p.trim());
  const v1Hexes: string[] = [];
  let tsRaw: string | null = null;
  let tsSeconds: number | null = null;

  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const scheme = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (scheme === "v1" && value) {
      v1Hexes.push(value);
    } else if (scheme === "t" && value && tsRaw === null) {
      const parsed = Number(value);
      if (Number.isInteger(parsed) && parsed > 0) {
        tsRaw = value;
        tsSeconds = parsed;
      }
    }
  }

  if (tsRaw === null || tsSeconds === null) {
    return { valid: false, reason: "missing-timestamp" };
  }
  if (v1Hexes.length === 0) {
    return { valid: false, reason: "no-v1-signatures" };
  }

  const now = args.nowMs ?? Date.now();
  const ageSec = Math.abs(now / 1000 - tsSeconds);
  if (ageSec > MAX_STRIPE_REPLAY_AGE_SECONDS) {
    return { valid: false, reason: "timestamp-out-of-window" };
  }

  const prefix = Buffer.from(`${tsRaw}.`, "utf8");
  const bodyBuf = Buffer.from(rawBody);

  for (const secret of secrets) {
    const expected = createHmac("sha256", secret).update(prefix).update(bodyBuf).digest();
    for (const received of v1Hexes) {
      if (!HEX_SHA256_RE.test(received)) continue;
      const receivedBuf = Buffer.from(received, "hex");
      if (receivedBuf.length !== expected.length) continue;
      if (timingSafeEqual(expected, receivedBuf)) {
        return { valid: true, timestampSec: tsSeconds };
      }
    }
  }

  return { valid: false, reason: "signature-mismatch" };
}
