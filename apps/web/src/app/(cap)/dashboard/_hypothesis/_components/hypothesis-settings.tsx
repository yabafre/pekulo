"use client";

import { useTranslations } from "next-intl";
import { PekuloSettingRow, Section } from "@pekulo/ui";
import { View } from "@pekulo/ui/client";
import { useHypothesisProjection } from "../_hooks/use-hypothesis-projection";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

// Story 7-4 (FR-57) + Story 14-1 — READ-ONLY real-projection inputs.
export function HypothesisSettings() {
  const t = useTranslations("hypothesis");
  const projection = useHypothesisProjection(0);
  const data = projection.data;
  const monthly = data?.monthlyContribution ?? 0;
  const ratePct = ((data?.annualRate ?? 0) * 100).toFixed(2);
  const feePct = ((data?.annualFeeDrag ?? 0) * 100).toFixed(2);
  const inflationPct = ((data?.inflationRate ?? 0.02) * 100).toFixed(2);
  const spreadPct = ((data?.scenarioSpread ?? 0.02) * 100).toFixed(2);
  const mode = data?.displayMode ?? "real";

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
