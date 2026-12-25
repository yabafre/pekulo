"use client";

import { useMemo, useState } from "react";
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
import { useBillingEntitlement } from "../../_billing/_hooks/use-billing";
import { UpgradePrompt } from "../../_billing/_components/upgrade-prompt";

function formatPct(fmt: Intl.NumberFormat, ratio: number): string {
  const pct = ratio * 100;
  return fmt.format(Math.abs(pct) < 0.005 ? 0 : pct);
}

// Story 7-4 (FR-57/58/59) + Story 14-1 — the Cap-view Hypothèse card.
// Real-basis verdict + 3-scenario band + real/nominal toggle (client-side only).
export function HypothesisCard({ currentWealth }: { currentWealth: number }) {
  const t = useTranslations("hypothesis");
  const locale = useLocale();
  const [displayMode, setDisplayMode] = useState<HypothesisDisplayMode | null>(null);
  const projection = useHypothesisProjection(currentWealth);
  const gap = useHypothesisGap(currentWealth);
  const { data: entitlement } = useBillingEntitlement();
  const showPostVerdictPaywall = entitlement !== undefined && !entitlement.hasPlus;

  const eur0 = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }),
    [locale],
  );
  const pct2 = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [locale],
  );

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
  const activeModeLabel = t(activeMode === "real" ? "displayMode.real" : "displayMode.nominal");
  const baseYear = new Date().getFullYear();
  const model = buildChartModel(proj, g, baseYear, currentWealth, activeMode);
  const ratePct = formatPct(pct2, proj.annualRate);

  const targetYear = baseYear + g.horizonYears;
  // Verdict + delta stay in REAL euros (AC-3) — never money-illusion flipped.
  const delta = g.projectedFinalEur - g.requiredFinalEur;
  const reaches = delta >= 0;
  // Round misses up so a sub-euro shortfall never contradicts the miss headline with "0 €".
  const displayAbsDelta = reaches ? Math.round(delta) : Math.ceil(Math.abs(delta));
  const signedDelta =
    displayAbsDelta === 0
      ? eur0.format(0)
      : `${reaches ? "+" : "−"}${eur0.format(displayAbsDelta)}`;
  const gapEur = g.reachesCap ? undefined : g.gapEurPerMonth;
  const showGap = !reaches && gapEur != null && Math.round(gapEur) > 0;

  const inflationPct = formatPct(pct2, proj.inflationRate);
  const feePct = formatPct(pct2, proj.annualFeeDrag);
  const spreadPct = formatPct(pct2, proj.scenarioSpread);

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
        <Text
          role="status"
          aria-live="polite"
          position="absolute"
          width={1}
          height={1}
          overflow="hidden"
        >
          {t("displayMode.announcement", { mode: activeModeLabel })}
        </Text>
        <PekuloProjectionChart
          years={model.years}
          actual={model.actual}
          required={model.required}
          pessimistic={model.pessimistic}
          optimistic={model.optimistic}
          nowMarker={model.nowMarker}
          capMarker={model.capMarker}
          ariaLabel={t("card.chartAria", { mode: activeModeLabel })}
        />
        <View flexDirection="row" flexWrap="wrap" gap="$3" alignItems="center">
          <View flexDirection="row" alignItems="center" gap="$1">
            <View width={12} height={2} backgroundColor="$chartActual" />
            <Text color="$colorTertiary" fontSize="$caption">
              {t("legend.realistic")}
            </Text>
          </View>
          <View flexDirection="row" alignItems="center" gap="$1">
            <View width={12} height={8} backgroundColor="$chartProjection" borderRadius="$sm" />
            <Text color="$colorTertiary" fontSize="$caption">
              {t("legend.band")}
            </Text>
          </View>
          <View flexDirection="row" alignItems="center" gap="$1">
            <View
              width={12}
              height={0}
              borderTopWidth={1}
              borderStyle="dashed"
              borderColor="$chartPlan"
            />
            <Text color="$colorTertiary" fontSize="$caption">
              {t("legend.required")}
            </Text>
          </View>
        </View>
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
        {showPostVerdictPaywall && (
          <UpgradePrompt
            context="post_verdict"
            founderSpotsRemaining={entitlement.founderSpotsRemaining}
            compact
          />
        )}
      </View>
    </Section>
  );
}
