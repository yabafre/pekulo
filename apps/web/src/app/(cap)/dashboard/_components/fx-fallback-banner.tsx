"use client";

import { useTranslations } from "next-intl";
import { Text, View } from "@pekulo/ui/client";
import { AlertTriangle } from "lucide-react";
import type { FxSource, HoldingCurrency } from "@pekulo/validators";

export interface FxFallbackBannerProps {
  source?: FxSource;
  missingCurrencies?: readonly HoldingCurrency[];
}

export function FxFallbackBanner({ source, missingCurrencies }: FxFallbackBannerProps) {
  const t = useTranslations("fx");

  if (source !== "fallback" && source !== "unavailable") {
    return null;
  }

  const currencies = (missingCurrencies ?? []).join(", ");
  const message =
    currencies.length > 0 ? t("fallbackBodyWithCurrencies", { currencies }) : t("fallbackBody");

  return (
    <View
      role="status"
      aria-live="polite"
      aria-label={t("fallbackAria")}
      data-testid="fx-fallback-banner"
      flexDirection="row"
      gap="$2"
      alignItems="flex-start"
      padding="$3"
      borderRadius="$md"
      backgroundColor="$backgroundMuted"
    >
      <AlertTriangle
        size={14}
        color="var(--colorSecondary)"
        aria-hidden={true}
        style={{ flexShrink: 0, marginTop: 2 }}
      />
      <Text color="$colorSecondary" fontSize="$xs" flex={1}>
        {message}
      </Text>
    </View>
  );
}
