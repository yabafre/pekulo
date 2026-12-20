"use server";

// apps/web/src/app/(cap)/dashboard/_security/_actions/mfa-actions.ts
// Story 14-13 (FR-46 / NFR-11 / AC-1): Supabase Auth TOTP MFA server actions.
//
// All MFA operations run server-side because session cookies are httpOnly
// (story 11-7). Errors are mapped to typed codes + sanitised i18n messages so
// raw GoTrue error text never crosses the Server Action boundary.

import { getTranslations } from "next-intl/server";
import {
  mfaEnrollInputSchema,
  mfaUnenrollInputSchema,
  mfaVerifyInputSchema,
  type MfaEnrollInput,
  type MfaUnenrollInput,
  type MfaVerifyInput,
} from "@pekulo/validators";
import { createClient } from "@/lib/supabase/server";
import { normalizeQrCodeDataUri } from "@/lib/auth/mfa-aal";

export type EnrollTotpResult =
  | { ok: true; factorId: string; qrCode: string; secret: string }
  | {
      ok: false;
      code: "UNAUTHORIZED" | "ALREADY_ENROLLED" | "MFA_ERROR";
      message: string;
    };

export type VerifyTotpResult =
  | { ok: true }
  | {
      ok: false;
      code: "UNAUTHORIZED" | "INVALID_FORMAT" | "INVALID_CODE" | "MFA_ERROR";
      message: string;
    };

export type UnenrollTotpResult =
  | { ok: true }
  | {
      ok: false;
      code: "UNAUTHORIZED" | "INVALID_FORMAT" | "MFA_ERROR";
      message: string;
    };

export async function enrollTotpMfa(input?: MfaEnrollInput): Promise<EnrollTotpResult> {
  const t = await getTranslations("settings.security");
  const parsed = mfaEnrollInputSchema.safeParse(input ?? {});
  const friendlyName = parsed.success ? (parsed.data.friendlyName ?? "Pekulo") : "Pekulo";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, code: "UNAUTHORIZED", message: t("enrollError") };
  }

  const { data: factorsData, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) {
    return { ok: false, code: "MFA_ERROR", message: t("enrollError") };
  }
  if ((factorsData?.totp?.length ?? 0) > 0) {
    return { ok: false, code: "ALREADY_ENROLLED", message: t("alreadyEnrolled") };
  }

  // Clean up any stale unverified TOTP factors left by an abandoned setup so
  // Supabase never rejects the new enrollment with `mfa_factor_name_conflict`.
  const staleUnverified = (factorsData?.all ?? []).filter(
    (factor) => factor.factor_type === "totp" && factor.status === "unverified",
  );
  if (staleUnverified.length > 0) {
    await Promise.all(
      staleUnverified.map((factor) => supabase.auth.mfa.unenroll({ factorId: factor.id })),
    );
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "Pekulo",
    friendlyName,
  });
  if (error || !data || data.type !== "totp") {
    return { ok: false, code: "MFA_ERROR", message: t("enrollError") };
  }

  const qrCode = normalizeQrCodeDataUri(data.totp.qr_code);
  if (!qrCode) {
    return { ok: false, code: "MFA_ERROR", message: t("enrollError") };
  }

  return {
    ok: true,
    factorId: data.id,
    qrCode,
    secret: data.totp.secret,
  };
}

export async function verifyTotpEnrollment(input: MfaVerifyInput): Promise<VerifyTotpResult> {
  const t = await getTranslations("settings.security");
  const parsed = mfaVerifyInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "INVALID_FORMAT", message: t("invalidFormat") };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, code: "UNAUTHORIZED", message: t("verifyError") };
  }

  const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId: parsed.data.factorId,
  });
  if (challengeError || !challengeData) {
    return { ok: false, code: "MFA_ERROR", message: t("verifyError") };
  }

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId: parsed.data.factorId,
    challengeId: challengeData.id,
    code: parsed.data.code,
  });
  if (verifyError) {
    return { ok: false, code: "INVALID_CODE", message: t("invalidCode") };
  }

  return { ok: true };
}

export async function unenrollTotpMfa(input: MfaUnenrollInput): Promise<UnenrollTotpResult> {
  const t = await getTranslations("settings.security");
  const parsed = mfaUnenrollInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, code: "INVALID_FORMAT", message: t("disableError") };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, code: "UNAUTHORIZED", message: t("disableError") };
  }

  const { error } = await supabase.auth.mfa.unenroll({ factorId: parsed.data.factorId });
  if (error) {
    return { ok: false, code: "MFA_ERROR", message: t("disableError") };
  }

  return { ok: true };
}
