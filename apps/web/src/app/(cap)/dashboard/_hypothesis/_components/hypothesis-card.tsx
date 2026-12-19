"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Coins, LineChart } from "lucide-react";
import {
  PekuloProjectionChart,
  PekuloHypothesisVerdict,
  PekuloSegmentedControl,
  PekuloSkeleton,
  Section,
} from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import type { HypothesisDisplayMode } from "@pekulo/validators";
import { useHypothesisProjection } from "../_hooks/use-hypothesis-projection";
import { useHypothesisGap } from "../_hooks/use-hypothesis-gap";
import { buildChartModel } from "../_lib/build-chart-model";

// Story 7-4 (FR-57/58/59) + Story 14-1 — the Cap-view Hypothèse card.
// Real-basis verdict + 3-scenario band + real/nominal toggle (client-side only).
export function HypothesisCard({ currentWealth }: { currentWealth: number }) {
  const t = useTranslations("hypothesis");
  const locale = useLocale();
  const [displayMode, setDisplayMode] = useState<HypothesisDisplayMode | null>(null);
  const projection = useHypothesisProjection(currentWealth);
  const gap = useHypothesisGap(currentWealth);

  const eur0 = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
  const pct2 = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  if (projection.isLoading || gap.isLoading) {
    return (
      <Section title={t("card.title")} ariaLabel={t("card.ariaLabelLoading")}>
        <View role="status" aria-live="polite" $lg={{ flex: 1, minHeight: 0 }}>
          <Text
            color="$colorTertiary"
            fontSize="$caption"
            position="absolute"
            width={1}
            height={1}
            overflow="hidden"
          >
            {t("card.loading")}
          </Text>
          <PekuloSkeleton block height={160} />
        </View>
      </Section>
    );
  }
  if (projection.isError || gap.isError) {
    return (
      <Section title={t("card.title")} ariaLabel={t("card.ariaLabelUnavailable")}>
        <Text role="alert" color="$colorTertiary" fontSize="$caption">
          {t("card.error")}
        </Text>
      </Section>
    );
  }
  if (!projection.data || !gap.data) {
    return (
      <Section title={t("card.title")} ariaLabel={t("card.ariaLabelUnavailable")}>
        <Text color="$colorTertiary" fontSize="$caption">
          {t("card.noCap")}
        </Text>
      </Section>
    );
  }

  const proj = projection.data;
  const g = gap.data;
  const activeMode = displayMode ?? proj.displayMode;
  const baseYear = new Date().getFullYear();
  const model = buildChartModel(proj, g, baseYear, currentWealth, activeMode);
  const ratePct = pct2.format(proj.annualRate * 100);

  const targetYear = baseYear + g.horizonYears;
  // Verdict + delta stay in REAL euros (AC-3) — never money-illusion flipped.
  const delta = g.projectedFinalEur - g.requiredFinalEur;
  const reaches = delta >= 0;
  const roundedAbsDelta = Math.round(Math.abs(delta));
  const signedDelta =
    roundedAbsDelta === 0
      ? eur0.format(0)
      : `${reaches ? "+" : "−"}${eur0.format(roundedAbsDelta)}`;
  const gapEur = g.reachesCap ? undefined : g.gapEurPerMonth;
  const showGap = !reaches && gapEur != null && gapEur > 0;

  const inflationPct = pct2.format(proj.inflationRate * 100);
  const feePct = pct2.format(proj.annualFeeDrag * 100);
  const spreadPct = pct2.format(proj.scenarioSpread * 100);

  return (
    <Section
      title={t("card.title")}
      ariaLabel={t("card.ariaLabel")}
      action={
        <Text color="$colorTertiary" fontSize="$caption" fontVariant={["tabular-nums"]}>
          {t("card.action", { monthly: eur0.format(proj.monthlyContribution), rate: ratePct })}
        </Text>
      }
    >
      <View flexDirection="column" gap="$3" $lg={{ flex: 1, minHeight: 0 }}>
        <View flexDirection="row" justifyContent="flex-end">
          <PekuloSegmentedControl<HypothesisDisplayMode>
            value={activeMode}
            onChange={setDisplayMode}
            ariaLabel={t("displayMode.ariaLabel")}
            options={[
              { value: "real", label: t("displayMode.real"), icon: Coins },
              { value: "nominal", label: t("displayMode.nominal"), icon: LineChart },
            ]}
          />
        </View>
        <PekuloProjectionChart
          years={model.years}
          actual={model.actual}
          required={model.required}
          pessimistic={model.pessimistic}
          optimistic={model.optimistic}
          nowMarker={model.nowMarker}
          capMarker={model.capMarker}
          ariaLabel={t("card.chartAria")}
        />
        <PekuloHypothesisVerdict
          reaches={reaches}
          headline={t(reaches ? "verdict.reaches" : "verdict.misses", { year: String(targetYear) })}
          deltaLabel={t("verdict.delta", { delta: signedDelta })}
          gapLabel={showGap ? t("verdict.gap", { amount: eur0.format(gapEur) }) : undefined}
        />
        <Text color="$colorTertiary" fontSize="$caption" fontVariant={["tabular-nums"]}>
          {t("realBasis.formula", {
            inflation: inflationPct,
            fees: feePct,
            spread: spreadPct,
          })}
        </Text>
        <Text color="$colorTertiary" fontSize="$caption">
          {t("realBasis.disclaimer")}
        </Text>
      </View>
    </Section>
  );
}
