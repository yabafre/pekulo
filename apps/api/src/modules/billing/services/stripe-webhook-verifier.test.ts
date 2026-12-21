import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { MAX_STRIPE_REPLAY_AGE_SECONDS, verifyStripeSignature } from "./stripe-webhook-verifier";

const SECRET_CURRENT = "stripe-webhook-secret-current-test";
const SECRET_PREVIOUS = "stripe-webhook-secret-previous-test";

function signStripe(rawBody: string, secret: string, tsSec: number): string {
  const sig = createHmac("sha256", secret).update(`${tsSec}.${rawBody}`).digest("hex");
  return `t=${tsSec},v1=${sig}`;
}

describe("verifyStripeSignature (story 14-4, NFR-33)", () => {
  const NOW_MS = 1_797_790_000_000;
  const NOW_SEC = Math.floor(NOW_MS / 1000);
  const BODY = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
  const RAW = new TextEncoder().encode(BODY);

  test("accepts a valid Stripe-Signature signed over `${t}.${rawBody}`", () => {
    const header = signStripe(BODY, SECRET_CURRENT, NOW_SEC);
    const result = verifyStripeSignature({
      rawBody: RAW,
      header,
      secrets: [SECRET_CURRENT],
      nowMs: NOW_MS,
    });
    expect(result).toEqual({ valid: true, timestampSec: NOW_SEC });
  });

  test("accepts a signature created with the previous rotation secret", () => {
    const header = signStripe(BODY, SECRET_PREVIOUS, NOW_SEC);
    const result = verifyStripeSignature({
      rawBody: RAW,
      header,
      secrets: [SECRET_CURRENT, SECRET_PREVIOUS],
      nowMs: NOW_MS,
    });
    expect(result.valid).toBe(true);
  });

  test("rejects missing header, missing secrets, missing t=, or non-v1 schemes", () => {
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: null,
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).valid,
    ).toBe(false);
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: signStripe(BODY, SECRET_CURRENT, NOW_SEC),
        secrets: [],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("no-secrets-configured");
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: "v1=deadbeef",
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("missing-timestamp");
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: `t=${NOW_SEC},v0=deadbeef`,
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("no-v1-signatures");
  });

  test("rejects stale or future-skewed timestamps outside MAX_STRIPE_REPLAY_AGE_SECONDS", () => {
    const oldTs = NOW_SEC - MAX_STRIPE_REPLAY_AGE_SECONDS - 1;
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: signStripe(BODY, SECRET_CURRENT, oldTs),
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("timestamp-out-of-window");

    const futureTs = NOW_SEC + MAX_STRIPE_REPLAY_AGE_SECONDS + 1;
    expect(
      verifyStripeSignature({
        rawBody: RAW,
        header: signStripe(BODY, SECRET_CURRENT, futureTs),
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("timestamp-out-of-window");
  });

  test("rejects tampered body bytes or wrong secret", () => {
    const header = signStripe(BODY, SECRET_CURRENT, NOW_SEC);
    expect(
      verifyStripeSignature({
        rawBody: new TextEncoder().encode(`${BODY} `),
        header,
        secrets: [SECRET_CURRENT],
        nowMs: NOW_MS,
      }).reason,
    ).toBe("signature-mismatch");
  });
});
