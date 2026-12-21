"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Check, Copy, Loader2, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  PekuloDialog,
  PekuloDialogCloseX as DialogCloseX,
  PekuloInput,
  PekuloLabel,
  PekuloSkeleton,
  pekuloFontSizes,
  pekuloRadius,
  useToast,
} from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import { totpCodeSchema } from "@pekulo/validators";
import { useTotpMfa, type TotpEnrollmentPayload } from "../_hooks/use-totp-mfa";
import styles from "./security-controls.module.css";

const CODE_INPUT_ID = "totp-enroll-code";

const FOCUS_RING = {
  outlineWidth: 2,
  outlineColor: "$color",
  outlineStyle: "solid",
  outlineOffset: 2,
} as const;

const primaryBtn = (disabled: boolean): CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  backgroundColor: "var(--color)",
  color: "var(--colorOnAccent)",
  height: 40,
  padding: "0 16px",
  borderRadius: pekuloRadius.full,
  border: "none",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.5 : 1,
  fontSize: pekuloFontSizes.bodySm,
  fontWeight: 600,
});

const copyBtn: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  minHeight: 32,
  padding: "0 10px",
  borderRadius: pekuloRadius.md,
  backgroundColor: "var(--backgroundMuted)",
  color: "var(--color)",
  border: "none",
  cursor: "pointer",
  fontSize: pekuloFontSizes.caption,
  fontWeight: 500,
  flexShrink: 0,
};

export interface TotpEnrollDialogProps {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onEnrolled: (factorId: string) => void;
}

export function TotpEnrollDialog({ open, onOpenChange, onEnrolled }: TotpEnrollDialogProps) {
  const t = useTranslations("settings.security");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const { enrolling, verifying, startEnrollment, confirmEnrollment, cancelEnrollment } =
    useTotpMfa();

  const [payload, setPayload] = useState<TotpEnrollmentPayload | null>(null);
  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const activeFactorRef = useRef<string | null>(null);
  const enrolledSuccessRef = useRef(false);
  const requestSeqRef = useRef(0);
  const isOpenRef = useRef(open);
  isOpenRef.current = open;

  const loadEnrollment = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setErrorMessage(null);
    setPayload(null);
    setCode("");
    setCopied(false);
    const res = await startEnrollment();
    // Ignore stale responses if the dialog was closed or a newer enrollment
    // request superseded this one (e.g. React StrictMode double-effect or
    // closing before enroll completes), and clean up any orphaned factor.
    if (seq !== requestSeqRef.current || !isOpenRef.current) {
      if (res.ok) {
        void cancelEnrollment(res.factorId);
      }
      return;
    }
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    activeFactorRef.current = res.factorId;
    setPayload({ factorId: res.factorId, qrCode: res.qrCode, secret: res.secret });
  }, [startEnrollment, cancelEnrollment]);

  useEffect(() => {
    if (!open) return;
    enrolledSuccessRef.current = false;
    void loadEnrollment();
    return () => {
      // Invalidate any in-flight request when unmounting or closing.
      requestSeqRef.current += 1;
    };
  }, [open, loadEnrollment]);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      requestSeqRef.current += 1;
      const pendingFactorId = activeFactorRef.current;
      activeFactorRef.current = null;
      if (pendingFactorId && !enrolledSuccessRef.current) {
        void cancelEnrollment(pendingFactorId);
      }
      setPayload(null);
      setCode("");
      setErrorMessage(null);
      setCopied(false);
    }
    onOpenChange(next);
  };

  const handleCopySecret = async () => {
    if (!payload) return;
    try {
      await navigator.clipboard.writeText(payload.secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payload || verifying) return;

    const parsed = totpCodeSchema.safeParse(code);
    if (!parsed.success) {
      setErrorMessage(t("invalidFormat"));
      return;
    }

    setErrorMessage(null);
    const res = await confirmEnrollment(payload.factorId, parsed.data);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }

    enrolledSuccessRef.current = true;
    activeFactorRef.current = null;
    toast.success(t("enabledToastTitle"), t("enabledToastBody"));
    onEnrolled(payload.factorId);
    onOpenChange(false);
  };

  return (
    <PekuloDialog open={open} onOpenChange={handleOpenChange}>
      <PekuloDialog.Portal>
        <PekuloDialog.Overlay />
        <PekuloDialog.Content>
          <DialogCloseX />
          <View flexDirection="column" gap="$4" padding="$4">
            <View flexDirection="column" gap="$2">
              <PekuloDialog.Title>{t("enrollTitle")}</PekuloDialog.Title>
              <PekuloDialog.Description>{t("enrollDescription")}</PekuloDialog.Description>
            </View>

            {enrolling && !payload && (
              <View role="status" aria-live="polite" flexDirection="column" gap="$3">
                <PekuloSkeleton lines={3} height={48} />
              </View>
            )}

            {!enrolling && !payload && errorMessage && (
              <View flexDirection="column" gap="$3">
                <Text role="alert" color="$danger" fontSize="$caption">
                  {errorMessage}
                </Text>
                <button
                  type="button"
                  className={`${styles.focusable} font_body`}
                  onClick={() => void loadEnrollment()}
                  style={primaryBtn(false)}
                >
                  {t("retry")}
                </button>
              </View>
            )}

            {payload && (
              <form onSubmit={handleVerify}>
                <View flexDirection="column" gap="$4">
                  <View alignItems="center">
                    <div
                      style={{
                        backgroundColor: "#FFFFFF",
                        padding: 12,
                        borderRadius: 12,
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {/* oxlint-disable-next-line nextjs/no-img-element -- Supabase returns a data:image/svg+xml URI that next/image cannot optimize. */}
                      <img src={payload.qrCode} alt={t("qrAlt")} width={180} height={180} />
                    </div>
                  </View>

                  <View flexDirection="column" gap="$2">
                    <Text color="$colorSecondary" fontSize="$caption">
                      {t("manualSecretLabel")}
                    </Text>
                    <View
                      flexDirection="row"
                      alignItems="center"
                      justifyContent="space-between"
                      gap="$2"
                      backgroundColor="$backgroundMuted"
                      borderRadius="$md"
                      padding="$3"
                    >
                      <Text
                        color="$color"
                        fontSize="$caption"
                        fontWeight="600"
                        style={{
                          fontFamily: "var(--f-mono, monospace)",
                          wordBreak: "break-all",
                          userSelect: "all",
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {payload.secret}
                      </Text>
                      <button
                        type="button"
                        className={`${styles.focusable} font_body`}
                        onClick={() => void handleCopySecret()}
                        style={copyBtn}
                        aria-label={t("copySecretAria")}
                      >
                        {copied ? (
                          <Check size={14} strokeWidth={2} color="currentColor" aria-hidden />
                        ) : (
                          <Copy size={14} strokeWidth={2} color="currentColor" aria-hidden />
                        )}
                        {copied ? t("copied") : t("copy")}
                      </button>
                    </View>
                  </View>

                  <View flexDirection="column" gap="$2">
                    <PekuloLabel htmlFor={CODE_INPUT_ID}>{t("codeLabel")}</PekuloLabel>
                    <PekuloInput
                      id={CODE_INPUT_ID}
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={7}
                      placeholder="000 000"
                      value={code}
                      onChange={(event) => setCode(event.target.value)}
                      disabled={verifying}
                    />
                  </View>

                  {errorMessage && (
                    <Text role="alert" color="$danger" fontSize="$caption">
                      {errorMessage}
                    </Text>
                  )}

                  <View flexDirection="row" gap="$3" alignItems="center">
                    <button
                      type="submit"
                      className={`${styles.focusable} font_body`}
                      disabled={verifying || code.trim().length === 0}
                      aria-busy={verifying}
                      style={primaryBtn(verifying || code.trim().length === 0)}
                    >
                      {verifying ? (
                        <Loader2 size={14} strokeWidth={2} color="currentColor" aria-hidden />
                      ) : (
                        <ShieldCheck size={14} strokeWidth={2} color="currentColor" aria-hidden />
                      )}
                      {verifying ? t("verifying") : t("confirmEnable")}
                    </button>
                    <PekuloDialog.Close asChild>
                      <View
                        render="button"
                        aria-label={tCommon("cancel")}
                        paddingVertical="$2"
                        cursor="pointer"
                        backgroundColor="transparent"
                        borderWidth={0}
                        style={{ minHeight: 24 }}
                        focusVisibleStyle={FOCUS_RING}
                      >
                        <Text
                          color="$colorSecondary"
                          fontSize="$caption"
                          hoverStyle={{ color: "$color" }}
                        >
                          {tCommon("cancel")}
                        </Text>
                      </View>
                    </PekuloDialog.Close>
                  </View>
                </View>
              </form>
            )}
          </View>
        </PekuloDialog.Content>
      </PekuloDialog.Portal>
    </PekuloDialog>
  );
}
