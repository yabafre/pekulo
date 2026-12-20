"use client";

// apps/web/src/app/(cap)/dashboard/_security/_components/mfa-post-bank-prompt.tsx
// Story 14-13 (AC-3): non-blocking, dismissible prompt encouraging TOTP 2FA
// right after a user completes their first Bridge bank link.
//
// Starts hidden on SSR (visible=false) so server and initial client markup
// match without hydration mismatches (lesson 2026-05-20). All localStorage
// access is try/catch-guarded (mirrors install-prompt.tsx) and stores only
// non-PII boolean flags.

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ShieldCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { pekuloFontSizes, pekuloRadius } from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import styles from "./security-controls.module.css";

const PENDING_KEY = "pekulo:mfa-prompt-pending";
const DISMISSED_KEY = "pekulo:mfa-prompt-dismissed";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // Storage blocked — state remains valid in memory for this session.
  }
}

function removeFlag(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage blocked — no-op.
  }
}

/** Clears the pending post-bank-link prompt once the user activates 2FA. */
export function clearPendingMfaPrompt(): void {
  removeFlag(PENDING_KEY);
}

/** Clears both pending and dismissed flags on sign-out (shared browser hygiene). */
export function clearMfaPromptState(): void {
  removeFlag(PENDING_KEY);
  removeFlag(DISMISSED_KEY);
}

const ctaLinkStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minHeight: 36,
  padding: "0 14px",
  borderRadius: pekuloRadius.full,
  backgroundColor: "var(--color)",
  color: "var(--colorOnAccent)",
  textDecoration: "none",
  fontSize: pekuloFontSizes.caption,
  fontWeight: 600,
  whiteSpace: "nowrap",
};

const dismissBtnStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: 36,
  height: 36,
  borderRadius: pekuloRadius.full,
  backgroundColor: "transparent",
  color: "var(--colorSecondary)",
  border: "none",
  cursor: "pointer",
  padding: 0,
  flexShrink: 0,
};

export interface MfaPostBankPromptProps {
  hasMfaEnabled: boolean;
}

export function MfaPostBankPrompt({ hasMfaEnabled }: MfaPostBankPromptProps) {
  const t = useTranslations("mfaPrompt");
  const searchParams = useSearchParams();
  const isBankLinkedParam = searchParams.get("bankLinked") === "1";
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (hasMfaEnabled) {
      clearPendingMfaPrompt();
      setVisible(false);
      return;
    }
    if (readFlag(DISMISSED_KEY)) {
      setVisible(false);
      return;
    }
    if (isBankLinkedParam) {
      writeFlag(PENDING_KEY);
      setVisible(true);
      return;
    }
    setVisible(readFlag(PENDING_KEY));
  }, [hasMfaEnabled, isBankLinkedParam]);

  if (hasMfaEnabled || !visible) {
    return null;
  }

  const handleDismiss = () => {
    writeFlag(DISMISSED_KEY);
    removeFlag(PENDING_KEY);
    setVisible(false);
  };

  return (
    <View
      render="section"
      role="region"
      aria-label={t("aria")}
      backgroundColor="$backgroundCard"
      borderRadius="$lg"
      padding="$4"
      marginBottom="$4"
      flexDirection="row"
      alignItems="center"
      justifyContent="space-between"
      gap="$3"
      flexWrap="wrap"
    >
      <View flexDirection="row" alignItems="flex-start" gap="$3" flex={1} minWidth={220}>
        <View paddingTop={2}>
          <ShieldCheck size={18} strokeWidth={2} color="var(--color)" aria-hidden />
        </View>
        <View flexDirection="column" gap="$1" flex={1}>
          <Text color="$color" fontSize="$bodySm" fontWeight="600">
            {t("title")}
          </Text>
          <Text color="$colorSecondary" fontSize="$caption">
            {t("body")}
          </Text>
        </View>
      </View>

      <View flexDirection="row" alignItems="center" gap="$2">
        <Link
          href="/dashboard/parametres#securite"
          className={`${styles.focusable} font_body`}
          style={ctaLinkStyle}
        >
          {t("cta")}
        </Link>
        <button
          type="button"
          className={`${styles.focusable} font_body`}
          onClick={handleDismiss}
          aria-label={t("dismiss")}
          style={dismissBtnStyle}
        >
          <X size={16} strokeWidth={2} color="currentColor" aria-hidden />
        </button>
      </View>
    </View>
  );
}
