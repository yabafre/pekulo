"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ChevronDown, Coins, LineChart, RotateCcw } from "lucide-react";
import { PekuloHypothesisVerdict, PekuloProjectionChart, PekuloSegmentedControl } from "@pekulo/ui";
import type { HypothesisDisplayMode } from "@pekulo/validators";
import {
  ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER,
  ONBOARDING_EXPENSES_PRESETS,
  computeTargetFromExpenses,
} from "@/lib/onboarding/prefill";
import {
  CAP_CALCULATOR_BOUNDS,
  DEFAULT_CAP_CALCULATOR_INPUT,
  DEFAULT_MONTHLY_EXPENSES_EUR,
  buildCapCalculatorSignupHref,
  computeCapCalculatorState,
  type CapCalculatorInput,
} from "@/lib/calculator/cap-calculator";
import publicStyles from "../../_components/public.module.css";
import styles from "./cap-calculator.module.css";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

const pct1 = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const pct2 = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Align helper-derived targets to the slider's step so the DOM range value,
// the displayed output, and the applied state never disagree in real browsers.
function alignToObjectifSlider(amount: number): number {
  const { min, max, step } = CAP_CALCULATOR_BOUNDS.objectif;
  return clamp(Math.round(amount / step) * step, min, max);
}

export function CapCalculator({ baseYear: baseYearProp }: { baseYear?: number } = {}) {
  const [input, setInput] = useState<CapCalculatorInput>(DEFAULT_CAP_CALCULATOR_INPUT);
  const [monthlyExpensesEur, setMonthlyExpensesEur] = useState(DEFAULT_MONTHLY_EXPENSES_EUR);
  const [expensesMultiplier, setExpensesMultiplier] = useState<number>(
    ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER,
  );
  const baseYear = baseYearProp ?? new Date().getUTCFullYear();

  const state = useMemo(() => computeCapCalculatorState(input, baseYear), [input, baseYear]);
  const signupHref = useMemo(
    () =>
      buildCapCalculatorSignupHref(input, {
        monthlyExpensesEur,
        expensesMultiplier,
      }),
    [input, monthlyExpensesEur, expensesMultiplier],
  );

  const patch = (changes: Partial<CapCalculatorInput>) =>
    setInput((prev) => ({ ...prev, ...changes }));

  const applyExpensesHelper = (expenses: number, multiplier: number) => {
    const suggested = computeTargetFromExpenses(expenses, multiplier);
    if (suggested > 0) {
      patch({ objectif: alignToObjectifSlider(suggested) });
    }
  };

  const handleReset = () => {
    setInput(DEFAULT_CAP_CALCULATOR_INPUT);
    setMonthlyExpensesEur(DEFAULT_MONTHLY_EXPENSES_EUR);
    setExpensesMultiplier(ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER);
  };

  const reaches = state.reachesCap;
  const displayAbsDelta = reaches
    ? Math.round(state.deltaAtCapEur)
    : Math.ceil(Math.abs(state.deltaAtCapEur));
  const signedDelta =
    displayAbsDelta === 0
      ? eur0.format(0)
      : `${reaches ? "+" : "−"}${eur0.format(displayAbsDelta)}`;
  const showGap = !reaches && Math.round(state.gap.gapEurPerMonth) > 0;
  const activeModeLabel = input.displayMode === "real" ? "Euros constants" : "Euros courants";
  const suggestedCap = alignToObjectifSlider(
    computeTargetFromExpenses(monthlyExpensesEur, expensesMultiplier),
  );

  const bounds = CAP_CALCULATOR_BOUNDS;

  return (
    <div className={`${styles.wrapper} font_body`}>
      <div className={styles.heroHeader}>
        <h1 className={styles.title}>Calculateur de cap financier</h1>
        <p className={styles.subtitle}>
          Ajuste tes hypothèses pour voir ta trajectoire sur 3 scénarios et l&apos;écart mensuel
          vers ton cap. Tout est calculé dans ton navigateur — aucune donnée n&apos;est envoyée ni
          stockée avant la création de ton compte.
        </p>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <div>
            <h2 className={styles.cardTitle}>Tes hypothèses</h2>
            <span className={styles.cardMeta}>
              {eur0.format(input.monthlyContribution)} / mois ·{" "}
              {pct1.format(input.annualRate * 100)} % brut/an
            </span>
          </div>
          <div className={styles.cardActions}>
            <PekuloSegmentedControl<HypothesisDisplayMode>
              value={input.displayMode}
              onChange={(mode) => patch({ displayMode: mode })}
              ariaLabel="Base d'affichage de la projection"
              options={[
                { value: "real", label: "Euros constants", icon: Coins },
                { value: "nominal", label: "Euros courants", icon: LineChart },
              ]}
            />
            <button type="button" className={publicStyles.secondaryPill} onClick={handleReset}>
              <RotateCcw size={14} aria-hidden="true" style={{ marginRight: 6 }} />
              Réinitialiser
            </button>
          </div>
        </div>

        <span role="status" aria-live="polite" className={styles.srOnly}>
          Courbe affichée en {activeModeLabel}. Le verdict et l&apos;écart restent en euros
          constants d&apos;aujourd&apos;hui.
        </span>

        <div className={styles.controlsGrid}>
          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-wealth" className={styles.controlLabel}>
                Patrimoine actuel (€)
              </label>
              <output htmlFor="calc-wealth" className={styles.controlValue}>
                {eur0.format(input.currentWealthEur)}
              </output>
            </div>
            <input
              id="calc-wealth"
              type="range"
              min={bounds.currentWealthEur.min}
              max={bounds.currentWealthEur.max}
              step={bounds.currentWealthEur.step}
              value={input.currentWealthEur}
              aria-valuetext={`${eur0.format(input.currentWealthEur)}`}
              onChange={(e) => patch({ currentWealthEur: Number(e.target.value) })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-monthly" className={styles.controlLabel}>
                Épargne mensuelle (€/mois)
              </label>
              <output htmlFor="calc-monthly" className={styles.controlValue}>
                {eur0.format(input.monthlyContribution)}
              </output>
            </div>
            <input
              id="calc-monthly"
              type="range"
              min={bounds.monthlyContribution.min}
              max={bounds.monthlyContribution.max}
              step={bounds.monthlyContribution.step}
              value={input.monthlyContribution}
              aria-valuetext={`${eur0.format(input.monthlyContribution)} / mois`}
              onChange={(e) => patch({ monthlyContribution: Number(e.target.value) })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-objectif" className={styles.controlLabel}>
                Objectif de cap (€)
              </label>
              <output htmlFor="calc-objectif" className={styles.controlValue}>
                {eur0.format(input.objectif)}
              </output>
            </div>
            <input
              id="calc-objectif"
              type="range"
              min={bounds.objectif.min}
              max={bounds.objectif.max}
              step={bounds.objectif.step}
              value={input.objectif}
              aria-valuetext={`${eur0.format(input.objectif)}`}
              onChange={(e) => patch({ objectif: Number(e.target.value) })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-horizon" className={styles.controlLabel}>
                Horizon (années)
              </label>
              <output htmlFor="calc-horizon" className={styles.controlValue}>
                {input.horizonYears} ans · {state.targetYear}
              </output>
            </div>
            <input
              id="calc-horizon"
              type="range"
              min={bounds.horizonYears.min}
              max={bounds.horizonYears.max}
              step={bounds.horizonYears.step}
              value={input.horizonYears}
              aria-valuetext={`${input.horizonYears} ans`}
              onChange={(e) => patch({ horizonYears: Number(e.target.value) })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-rate" className={styles.controlLabel}>
                Rendement nominal (%/an)
              </label>
              <output htmlFor="calc-rate" className={styles.controlValue}>
                {pct1.format(input.annualRate * 100)} %
              </output>
            </div>
            <input
              id="calc-rate"
              type="range"
              min={bounds.annualRatePct.min}
              max={bounds.annualRatePct.max}
              step={bounds.annualRatePct.step}
              value={Number((input.annualRate * 100).toFixed(2))}
              aria-valuetext={`${pct1.format(input.annualRate * 100)} % par an`}
              onChange={(e) => patch({ annualRate: Number(e.target.value) / 100 })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-fees" className={styles.controlLabel}>
                Frais de gestion (%/an)
              </label>
              <output htmlFor="calc-fees" className={styles.controlValue}>
                {pct2.format(input.annualFeeDrag * 100)} %
              </output>
            </div>
            <input
              id="calc-fees"
              type="range"
              min={bounds.annualFeeDragPct.min}
              max={bounds.annualFeeDragPct.max}
              step={bounds.annualFeeDragPct.step}
              value={Number((input.annualFeeDrag * 100).toFixed(2))}
              aria-valuetext={`${pct2.format(input.annualFeeDrag * 100)} % par an`}
              onChange={(e) => patch({ annualFeeDrag: Number(e.target.value) / 100 })}
              className={styles.slider}
            />
          </div>

          <div className={styles.controlField}>
            <div className={styles.controlLabelRow}>
              <label htmlFor="calc-inflation" className={styles.controlLabel}>
                Inflation (%/an)
              </label>
              <output htmlFor="calc-inflation" className={styles.controlValue}>
                {pct1.format(input.inflationRate * 100)} %
              </output>
            </div>
            <input
              id="calc-inflation"
              type="range"
              min={bounds.inflationRatePct.min}
              max={bounds.inflationRatePct.max}
              step={bounds.inflationRatePct.step}
              value={Number((input.inflationRate * 100).toFixed(2))}
              aria-valuetext={`${pct1.format(input.inflationRate * 100)} % par an`}
              onChange={(e) => patch({ inflationRate: Number(e.target.value) / 100 })}
              className={styles.slider}
            />
          </div>
        </div>

        <section className={styles.helperPanel} aria-labelledby="calc-helper-title">
          <div className={styles.helperHeader}>
            <h3 id="calc-helper-title" className={styles.helperTitle}>
              Calcule ton cap à partir de tes dépenses (×{expensesMultiplier})
            </h3>
            <span className={styles.cardMeta} role="status" aria-live="polite">
              Cap suggéré : {eur0.format(suggestedCap)}
            </span>
          </div>
          <div className={styles.helperControls}>
            <div className={styles.controlField}>
              <div className={styles.controlLabelRow}>
                <label htmlFor="calc-expenses" className={styles.controlLabel}>
                  Dépenses mensuelles (€/mois)
                </label>
                <output htmlFor="calc-expenses" className={styles.controlValue}>
                  {eur0.format(monthlyExpensesEur)}
                </output>
              </div>
              <input
                id="calc-expenses"
                type="range"
                min={500}
                max={30_000}
                step={100}
                value={monthlyExpensesEur}
                aria-valuetext={`${eur0.format(monthlyExpensesEur)} / mois`}
                onChange={(e) => {
                  const expenses = Number(e.target.value);
                  setMonthlyExpensesEur(expenses);
                  applyExpensesHelper(expenses, expensesMultiplier);
                }}
                className={styles.slider}
              />
            </div>
            <div className={styles.multiplierGroup} role="group" aria-label="Multiplicateur annuel">
              {ONBOARDING_EXPENSES_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={expensesMultiplier === preset}
                  className={`${styles.multiplierButton} ${
                    expensesMultiplier === preset ? styles.multiplierButtonActive : ""
                  }`}
                  onClick={() => {
                    setExpensesMultiplier(preset);
                    applyExpensesHelper(monthlyExpensesEur, preset);
                  }}
                >
                  ×{preset}
                </button>
              ))}
            </div>
          </div>
        </section>
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Projection &amp; verdict mensuel</h2>
          <span className={styles.cardMeta}>
            {eur0.format(input.monthlyContribution)} / mois · {pct1.format(input.annualRate * 100)}{" "}
            % brut/an
          </span>
        </div>

        <PekuloProjectionChart
          years={state.chart.years}
          actual={state.chart.actual}
          required={state.chart.required}
          pessimistic={state.chart.pessimistic}
          optimistic={state.chart.optimistic}
          nowMarker={state.chart.nowMarker}
          capMarker={state.chart.capMarker}
          ariaLabel={`Projection sur 3 scénarios par rapport au cap requis (${activeModeLabel})`}
        />

        <div className={styles.legendRow}>
          <span className={styles.legendItem}>
            <span className={styles.legendSwatchSolid} aria-hidden="true" />
            Scénario médian
          </span>
          <span className={styles.legendItem}>
            <span className={styles.legendSwatchBand} aria-hidden="true" />
            Scénarios ± {pct1.format(input.scenarioSpread * 100)} pts
          </span>
          <span className={styles.legendItem}>
            <span className={styles.legendSwatchDashed} aria-hidden="true" />
            Trajectoire requise
          </span>
        </div>

        <div role="status" aria-live="polite" aria-atomic="true">
          <PekuloHypothesisVerdict
            reaches={reaches}
            headline={
              reaches
                ? `Tu atteins ton cap en ${state.targetYear}.`
                : `Tu n'atteins pas ton cap en ${state.targetYear}.`
            }
            deltaLabel={`${signedDelta} vs cap requis`}
            gapLabel={
              showGap
                ? `Il manque ${eur0.format(state.gap.gapEurPerMonth)} / mois pour atteindre le cap.`
                : undefined
            }
          />
        </div>

        <details className={styles.explainer}>
          <summary className={styles.explainerSummary}>
            Comment c&apos;est calculé
            <ChevronDown size={16} aria-hidden="true" className={styles.explainerChevron} />
          </summary>
          <p className={styles.explainerBody}>
            Rendement brut ({pct2.format(input.annualRate * 100)} %/an) − frais de gestion (
            {pct2.format(input.annualFeeDrag * 100)} %/an) = rendement net{" "}
            {pct2.format(state.projection.netRate * 100)} %/an, déflaté par l&apos;inflation (
            {pct2.format(input.inflationRate * 100)} %/an) selon l&apos;équation exacte de Fisher :
            taux réel annuel = {pct2.format(state.projection.realRate * 100)} %. Les contributions
            mensuelles sont supposées constantes en euros d&apos;aujourd&apos;hui (indexées sur
            l&apos;inflation en euros courants). Les trois courbes encadrent l&apos;hypothèse
            centrale à ± {pct1.format(input.scenarioSpread * 100)} points. Le verdict et
            l&apos;écart mensuel restent toujours ancrés en euros constants d&apos;aujourd&apos;hui,
            avec la même formule que le moteur de Pekulo.
          </p>
        </details>

        <p className={styles.disclaimer}>
          Hypothèses illustratives — pas un conseil en investissement, aucun rendement garanti, hors
          fiscalité et volatilité des marchés.
        </p>
      </div>

      <div className={styles.ctaCard}>
        <div>
          <h2 className={styles.ctaTitle}>Suis ton cap automatiquement avec tes vrais comptes</h2>
          <p className={styles.ctaSub}>
            Tes hypothèses seront reportées dans ton onboarding (aucune donnée n&apos;est
            enregistrée avant la création de ton compte).{" "}
            <span className={styles.cardMeta}>Horizon {state.targetYear}</span>
          </p>
        </div>
        <Link href={signupHref} className={publicStyles.primaryPill}>
          Suivre mon cap automatiquement
        </Link>
      </div>
    </div>
  );
}
