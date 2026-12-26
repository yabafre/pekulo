"use client";

// apps/web/src/app/(cap)/dashboard/_billing/_components/upgrade-prompt.tsx
// Story 14-5 (AC-3, ADR-0021, ADR-0016 §2).
// Minimalist dark-first contextual upgrade prompt shown STRICTLY after a user's
// first Cap verdict or when hitting a Plus-gated action. Routes to Settings
// (`/dashboard/parametres#abonnement`) where Art. L.221-28 waiver + Stripe
// Checkout live. Never mentions Epic 12 private advisory.

import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowRight } from "lucide-react";
import { Text, View } from "@pekulo/ui/client";
import styles from "./upgrade-prompt.module.css";

export type UpgradePromptContext =
  | "post_verdict"
  | "unlimited_milestones"
  | "real_estate"
  | "bank_sync"
  | "bank_sync_paused"
  | "monthly_signoff";

export interface UpgradePromptProps {
  context: UpgradePromptContext;
  founderSpotsRemaining?: number;
  compact?: boolean;
}

export const BILLING_SETTINGS_HREF = "/dashboard/parametres#abonnement";

export function UpgradePrompt({
  context,
  founderSpotsRemaining,
  compact = false,
}: UpgradePromptProps) {
  const t = useTranslations("paywall");
  const hasFounderSpots = typeof founderSpotsRemaining === "number" && founderSpotsRemaining > 0;
  const rateLine = hasFounderSpots
    ? t("founderRate", { count: founderSpotsRemaining })
    : t("standardRate");

  return (
    <View
      render="aside"
      aria-label={t(`contexts.${context}.title`)}
      flexDirection="column"
      gap={compact ? "$2" : "$3"}
      padding={compact ? "$3" : "$4"}
      borderRadius="$md"
      backgroundColor="$backgroundElevated"
      borderWidth={1}
      borderColor="$borderDefault"
    >
      <View flexDirection="column" gap="$1">
        <Text color="$colorTertiary" fontSize="$xs" fontWeight="600">
          {t("eyebrow")}
        </Text>
        <Text color="$color" fontSize="$bodySm" fontWeight="600">
          {t(`contexts.${context}.title`)}
        </Text>
        <Text color="$colorSecondary" fontSize="$caption">
          {t(`contexts.${context}.body`)}
        </Text>
      </View>

      <Text color="$colorTertiary" fontSize="$xs" fontVariant={["tabular-nums"]}>
        {rateLine}
      </Text>

      <Link href={BILLING_SETTINGS_HREF} className={`${styles.ctaLink} font_body`}>
        <span>{t("cta")}</span>
        <ArrowRight size={14} strokeWidth={2} aria-hidden="true" />
      </Link>
    </View>
  );
}
