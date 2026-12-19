"use client";

import { useLocale, useTranslations } from "next-intl";
import { PekuloSettingRow, PekuloSkeleton, Section } from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import { useHypothesisProjection } from "../_hooks/use-hypothesis-projection";

// Story 7-4 (FR-57) + Story 14-1 — READ-ONLY real-projection inputs.
export function HypothesisSettings() {
  const t = useTranslations("hypothesis");
  const locale = useLocale();
  const projection = useHypothesisProjection(0);

  if (projection.isLoading) {
    return (
      <Section title={t("settings.title")} ariaLabel={t("settings.ariaLabelLoading")}>
        <View role="status" aria-live="polite">
          <Text
            color="$colorTertiary"
            fontSize="$caption"
            position="absolute"
            width={1}
            height={1}
            overflow="hidden"
          >
            {t("settings.loading")}
          </Text>
          <PekuloSkeleton block height={144} />
        </View>
      </Section>
    );
  }
  if (projection.isError || !projection.data) {
    return (
      <Section title={t("settings.title")} ariaLabel={t("settings.ariaLabelUnavailable")}>
        <Text role="alert" color="$colorTertiary" fontSize="$caption">
          {t("settings.error")}
        </Text>
      </Section>
    );
  }

  const eur0 = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
  const pct2 = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const data = projection.data;
  const monthly = data.monthlyContribution;
  const ratePct = pct2.format(data.annualRate * 100);
  const feePct = pct2.format(data.annualFeeDrag * 100);
  const inflationPct = pct2.format(data.inflationRate * 100);
  const spreadPct = pct2.format(data.scenarioSpread * 100);
  const mode = data.displayMode;

  return (
    <Section title={t("settings.title")} ariaLabel={t("settings.ariaLabel")}>
      <View flexDirection="column">
        <PekuloSettingRow label={t("settings.monthlyContribution")} value={eur0.format(monthly)} />
        <PekuloSettingRow
          label={t("settings.annualRate")}
          value={t("settings.rateValue", { rate: ratePct })}
        />
        <PekuloSettingRow
          label={t("settings.annualFeeDrag")}
          value={t("settings.rateValue", { rate: feePct })}
        />
        <PekuloSettingRow
          label={t("settings.inflationRate")}
          value={t("settings.rateValue", { rate: inflationPct })}
        />
        <PekuloSettingRow
          label={t("settings.scenarioSpread")}
          value={t("settings.rateValue", { rate: spreadPct })}
        />
        <PekuloSettingRow
          label={t("settings.displayMode")}
          value={t(mode === "real" ? "settings.displayModeReal" : "settings.displayModeNominal")}
        />
      </View>
    </Section>
  );
}
