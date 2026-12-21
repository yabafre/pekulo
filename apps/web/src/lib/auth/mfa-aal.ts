// apps/web/src/lib/auth/mfa-aal.ts
// Story 14-13 (FR-46 / NFR-11): server-safe TOTP MFA assurance helpers.
//
// Lesson 2026-06-01 — never read `session.user` on the server (auth-js wraps it
// in insecureUserWarningProxy). Instead:
//   1. Verified factors come from `user.factors` returned by `auth.getUser()`
//      (already verified with Supabase Auth; same source `mfa.listFactors()` uses).
//   2. Session AAL level comes from `auth.getClaims()` (`claims.aal`), which
//      reads only `session.access_token` and verifies the JWT locally via JWKS.
//   3. Users without any verified MFA factor skip `getClaims()` completely
//      (zero extra overhead on non-MFA sessions).

export interface MfaFactorLike {
  id: string;
  factor_type: string;
  status: string;
  friendly_name?: string;
  created_at?: string;
}

export interface UserWithFactorsLike {
  factors?: MfaFactorLike[] | null;
}

export interface ClaimsClientLike {
  auth: {
    getClaims: () => Promise<{
      data: { claims: { aal?: string } } | null;
      error: unknown;
    }>;
  };
}

/** Returns verified TOTP factors belonging to the authenticated user. */
export function getVerifiedTotpFactors<T extends MfaFactorLike>(
  user: { factors?: T[] | null } | null | undefined,
): T[] {
  return (user?.factors ?? []).filter(
    (factor) => factor.factor_type === "totp" && factor.status === "verified",
  );
}

/** Returns true when the user has at least one verified MFA factor (any type). */
export function hasVerifiedMfaFactor(user: UserWithFactorsLike | null | undefined): boolean {
  return (user?.factors ?? []).some((factor) => factor.status === "verified");
}

/**
 * Returns true when the authenticated user has a verified MFA factor enrolled
 * AND the current session has not yet reached AAL2.
 * Fails closed: if `getClaims()` errors or returns null for an MFA-enrolled
 * user, MFA verification is treated as required.
 */
export async function isMfaChallengeRequired(
  supabase: ClaimsClientLike,
  user: UserWithFactorsLike | null | undefined,
): Promise<boolean> {
  if (!hasVerifiedMfaFactor(user)) {
    return false;
  }
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data) {
    return true;
  }
  return data.claims.aal !== "aal2";
}

export interface MfaVerifyClientLike {
  auth: {
    mfa: {
      challenge: (params: { factorId: string }) => Promise<{
        data: { id: string } | null;
        error: unknown;
      }>;
      verify: (params: {
        factorId: string;
        challengeId: string;
        code: string;
      }) => Promise<{ error: unknown }>;
    };
  };
}

export type ChallengeVerifyOutcome = { ok: true } | { ok: false; stage: "challenge" | "verify" };

/** Shared TOTP challenge → verify sequence used by login and Settings enrollment. */
export async function challengeAndVerifyTotp(
  supabase: MfaVerifyClientLike,
  factorId: string,
  code: string,
): Promise<ChallengeVerifyOutcome> {
  const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId,
  });
  if (challengeError || !challengeData) {
    return { ok: false, stage: "challenge" };
  }
  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challengeData.id,
    code,
  });
  if (verifyError) {
    return { ok: false, stage: "verify" };
  }
  return { ok: true };
}

const SVG_DATA_URI_PREFIX = "data:image/svg+xml";
const UTF8_SVG_PREFIX = "data:image/svg+xml;utf-8,";

/**
 * Validates and normalizes Supabase's `totp.qr_code` data URI so raw `<svg>`
 * payloads containing `#` characters render reliably across all browsers while
 * rejecting non-SVG URI schemes.
 */
export function normalizeQrCodeDataUri(qrCode: string): string | null {
  const trimmed = qrCode.trim();
  if (!trimmed.startsWith(SVG_DATA_URI_PREFIX)) {
    return null;
  }
  if (trimmed.startsWith(UTF8_SVG_PREFIX)) {
    const payload = trimmed.slice(UTF8_SVG_PREFIX.length);
    if (payload.trimStart().startsWith("<")) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(payload)}`;
    }
  }
  return trimmed;
}
