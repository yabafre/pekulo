import { Text, View } from "@pekulo/ui/client";
import type { FxSource, HoldingCurrency } from "@pekulo/validators";
import { AlertTriangle } from "lucide-react-native";
import { useTheme } from "tamagui";

import { useI18n } from "../lib/i18n";

export interface FxFallbackBannerProps {
  source?: FxSource;
  missingCurrencies?: readonly HoldingCurrency[];
}

export function FxFallbackBanner({ source, missingCurrencies }: FxFallbackBannerProps) {
  const theme = useTheme();
  const { t } = useI18n();

  if (source !== "fallback" && source !== "unavailable") {
    return null;
  }

  const currencies = (missingCurrencies ?? []).join(", ");
  const message =
    currencies.length > 0
      ? t("common.fx.fallbackBodyWithCurrencies", { currencies })
      : t("common.fx.fallbackBody");

  return (
    <View
      testID="fx-fallback-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={t("common.fx.fallbackAria")}
      backgroundColor="$backgroundMuted"
      borderRadius="$md"
      padding="$3"
      flexDirection="row"
      alignItems="flex-start"
      gap="$2"
      style={{ borderCurve: "continuous" }}
    >
      <AlertTriangle
        size={14}
        color={theme.colorSecondary.val}
        style={{ marginTop: 2 }}
        accessible={false}
        importantForAccessibility="no"
      />
      <Text color="$colorSecondary" fontSize="$xs" flex={1}>
        {message}
      </Text>
    </View>
  );
}
