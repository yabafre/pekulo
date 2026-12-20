"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Coins, LineChart, RotateCcw } from "lucide-react";
import {
  PekuloDonut,
  PekuloHypothesisVerdict,
  PekuloProjectionChart,
  PekuloSegmentedControl,
} from "@pekulo/ui";
import type { HypothesisDisplayMode } from "@pekulo/validators";
import {
  DEFAULT_DEMO_ASSUMPTIONS,
  DEMO_PORTFOLIO,
  buildDemoSignupHref,
  computeDemoDashboardState,
  type DemoAssumptions,
} from "@/lib/demo/demo-portfolio";
import publicStyles from "../../_components/public.module.css";
import styles from "./demo.module.css";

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

function parseClamped(raw: string, fallback: number, min: number, max: number): number {
  if (raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function DemoDashboard({ baseYear: baseYearProp }: { baseYear?: number } = {}) {
  const [assumptions, setAssumptions] = useState<DemoAssumptions>(DEFAULT_DEMO_ASSUMPTIONS);
  // Raw string drafts allow digit-by-digit typing without mid-keystroke clamping snaps.
  const [objectifDraft, setObjectifDraft] = useState(String(DEFAULT_DEMO_ASSUMPTIONS.objectif));
  const [horizonDraft, setHorizonDraft] = useState(String(DEFAULT_DEMO_ASSUMPTIONS.horizonYears));
  const [monthlyDraft, setMonthlyDraft] = useState(
    String(DEFAULT_DEMO_ASSUMPTIONS.monthlyContribution),
  );
  const [rateDraft, setRateDraft] = useState(
    String(Number((DEFAULT_DEMO_ASSUMPTIONS.annualRate * 100).toFixed(2))),
  );
  const baseYear = baseYearProp ?? new Date().getUTCFullYear();

  const handleReset = () => {
    setAssumptions(DEFAULT_DEMO_ASSUMPTIONS);
    setObjectifDraft(String(DEFAULT_DEMO_ASSUMPTIONS.objectif));
    setHorizonDraft(String(DEFAULT_DEMO_ASSUMPTIONS.horizonYears));
    setMonthlyDraft(String(DEFAULT_DEMO_ASSUMPTIONS.monthlyContribution));
    setRateDraft(String(Number((DEFAULT_DEMO_ASSUMPTIONS.annualRate * 100).toFixed(2))));
  };

  const state = useMemo(
    () => computeDemoDashboardState(assumptions, baseYear),
    [assumptions, baseYear],
  );

  const signupHref = useMemo(() => buildDemoSignupHref(assumptions), [assumptions]);

  const reaches = state.reachesCap;
  const displayAbsDelta = reaches
    ? Math.round(state.deltaAtCapEur)
    : Math.ceil(Math.abs(state.deltaAtCapEur));
  const signedDelta =
    displayAbsDelta === 0
      ? eur0.format(0)
      : `${reaches ? "+" : "−"}${eur0.format(displayAbsDelta)}`;
  const showGap = !reaches && Math.round(state.gap.gapEurPerMonth) > 0;
  const activeModeLabel = assumptions.displayMode === "real" ? "Euros constants" : "Euros courants";

  return (
    <div className="font_body">
      {/* Demo mode banner */}
      <div className={styles.banner} role="status" aria-live="polite">
        <div className={styles.bannerText}>
          <p className={styles.bannerTitle}>Mode démo — patrimoine fictif en lecture seule</p>
          <p className={styles.bannerSub}>
            Explore le cap, les paliers et la projection en euros constants sans créer de compte ni
            connecter de banque. Aucune donnée n&apos;est envoyée.
          </p>
        </div>
        <div className={styles.bannerActions}>
          <button type="button" className={publicStyles.secondaryPill} onClick={handleReset}>
            <RotateCcw size={14} aria-hidden="true" style={{ marginRight: 6 }} />
            Réinitialiser
          </button>
          <Link href={signupHref} className={publicStyles.primaryPill}>
            Créer mon compte avec ce cap
          </Link>
        </div>
      </div>

      {/* Screen heading */}
      <div className={styles.heroHeader}>
        <h1 className={styles.title}>Mode démo : pilote un cap réaliste</h1>
        <p className={styles.subtitle}>
          Ajuste l&apos;épargne mensuelle, l&apos;objectif ou le rendement supposé pour voir le
          verdict se recalculer instantanément en euros d&apos;aujourd&apos;hui.
        </p>
      </div>

      {/* Main bento grid matching FR-41 viewport priority */}
      <div className={styles.bento}>
        {/* 1. Total wealth hero */}
        <section className={`${styles.card} ${styles.span7}`} aria-label="Patrimoine net fictif">
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Patrimoine net investi</h2>
            <span className={styles.cardMeta}>{DEMO_PORTFOLIO.personaLabel}</span>
          </div>
          <p className={styles.wealthAmount}>{eur0.format(state.totalWealthEur)}</p>
          <div className={styles.kpiRow}>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>Écart au plan (12 mois)</span>
              <span className={`${styles.kpiValue} ${styles.gain}`}>
                +{eur0.format(state.digest.deltaVsPlanEur)}
              </span>
            </div>
            <div className={styles.kpiItem}>
              <span className={styles.kpiLabel}>Objectif de cap</span>
              <span className={styles.kpiValue}>
                {eur0.format(assumptions.objectif)} · {state.targetYear}
              </span>
            </div>
            {state.nextMilestone && (
              <div className={styles.kpiItem}>
                <span className={styles.kpiLabel}>Prochain palier</span>
                <span className={styles.kpiValue}>
                  {eur0.format(state.nextMilestone.targetCapital)} (encore{" "}
                  {eur0.format(state.nextMilestone.deltaEur)})
                </span>
              </div>
            )}
          </div>
        </section>

        {/* 2. Compass progress donut */}
        <section
          className={`${styles.card} ${styles.span5}`}
          aria-label={`Progression du cap ${pct1.format(state.progressRatio * 100)} %`}
        >
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Cap financier</h2>
            <span className={styles.cardMeta}>Horizon {state.targetYear}</span>
          </div>
          <div className={styles.donutWrap}>
            <PekuloDonut
              pct={state.progressRatio}
              size={168}
              stroke={6}
              centered
              ariaLabel={`Cap ${pct1.format(state.progressRatio * 100)} %`}
            />
            <span className={styles.cardMeta}>
              Restant : {eur0.format(state.remainingEur)} ({pct1.format(state.progressRatio * 100)}{" "}
              % atteint)
            </span>
          </div>
        </section>

        {/* 3. Interactive real-euros projection + 3-scenario band + verdict */}
        <section
          className={`${styles.card} ${styles.span12}`}
          aria-label="Projection en euros constants et verdict"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 className={styles.cardTitle}>Projection &amp; verdict mensuel</h2>
              <span className={styles.cardMeta}>
                {eur0.format(assumptions.monthlyContribution)} / mois ·{" "}
                {pct1.format(assumptions.annualRate * 100)} % brut/an
              </span>
            </div>
            <PekuloSegmentedControl<HypothesisDisplayMode>
              value={assumptions.displayMode}
              onChange={(mode) => setAssumptions((prev) => ({ ...prev, displayMode: mode }))}
              ariaLabel="Base d'affichage de la projection"
              options={[
                { value: "real", label: "Euros constants", icon: Coins },
                { value: "nominal", label: "Euros courants", icon: LineChart },
              ]}
            />
          </div>
          <span role="status" aria-live="polite" className={styles.srOnly}>
            Courbe affichée en {activeModeLabel}. Le verdict et l&apos;écart restent en euros
            constants.
          </span>

          <div className={styles.controlsGrid}>
            <div className={styles.controlField}>
              <div className={styles.controlLabelRow}>
                <label htmlFor="demo-objectif" className={styles.controlLabel}>
                  Objectif de cap (€)
                </label>
              </div>
              <input
                id="demo-objectif"
                type="number"
                min={10_000}
                max={10_000_000}
                step="any"
                value={objectifDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setObjectifDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n) && n >= 10_000 && n <= 10_000_000) {
                    setAssumptions((prev) => ({ ...prev, objectif: n }));
                  }
                }}
                onBlur={() => {
                  const clamped = parseClamped(
                    objectifDraft,
                    assumptions.objectif,
                    10_000,
                    10_000_000,
                  );
                  setAssumptions((prev) => ({ ...prev, objectif: clamped }));
                  setObjectifDraft(String(clamped));
                }}
                className={styles.controlInput}
              />
            </div>

            <div className={styles.controlField}>
              <div className={styles.controlLabelRow}>
                <label htmlFor="demo-horizon" className={styles.controlLabel}>
                  Horizon (années)
                </label>
              </div>
              <input
                id="demo-horizon"
                type="number"
                min={2}
                max={45}
                step={1}
                value={horizonDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setHorizonDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isInteger(n) && n >= 2 && n <= 45) {
                    setAssumptions((prev) => ({ ...prev, horizonYears: n }));
                  }
                }}
                onBlur={() => {
                  const clamped = Math.round(
                    parseClamped(horizonDraft, assumptions.horizonYears, 2, 45),
                  );
                  setAssumptions((prev) => ({ ...prev, horizonYears: clamped }));
                  setHorizonDraft(String(clamped));
                }}
                className={styles.controlInput}
              />
            </div>

            <div className={styles.controlField}>
              <div className={styles.controlLabelRow}>
                <label htmlFor="demo-monthly" className={styles.controlLabel}>
                  Épargne mensuelle (€/mois)
                </label>
              </div>
              <input
                id="demo-monthly"
                type="number"
                min={0}
                max={50_000}
                step="any"
                value={monthlyDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setMonthlyDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 50_000) {
                    setAssumptions((prev) => ({ ...prev, monthlyContribution: n }));
                  }
                }}
                onBlur={() => {
                  const clamped = parseClamped(
                    monthlyDraft,
                    assumptions.monthlyContribution,
                    0,
                    50_000,
                  );
                  setAssumptions((prev) => ({ ...prev, monthlyContribution: clamped }));
                  setMonthlyDraft(String(clamped));
                }}
                className={styles.controlInput}
              />
            </div>

            <div className={styles.controlField}>
              <div className={styles.controlLabelRow}>
                <label htmlFor="demo-rate" className={styles.controlLabel}>
                  Rendement supposé (%/an)
                </label>
              </div>
              <input
                id="demo-rate"
                type="number"
                min={-20}
                max={20}
                step="any"
                value={rateDraft}
                onChange={(e) => {
                  const raw = e.target.value;
                  setRateDraft(raw);
                  const n = Number(raw);
                  if (raw.trim() !== "" && Number.isFinite(n) && n >= -20 && n <= 20) {
                    setAssumptions((prev) => ({ ...prev, annualRate: n / 100 }));
                  }
                }}
                onBlur={() => {
                  const clamped = parseClamped(rateDraft, assumptions.annualRate * 100, -20, 20);
                  setAssumptions((prev) => ({ ...prev, annualRate: clamped / 100 }));
                  setRateDraft(String(Number(clamped.toFixed(2))));
                }}
                className={styles.controlInput}
              />
            </div>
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
              Scénarios ± {pct1.format(assumptions.scenarioSpread * 100)} pts
            </span>
            <span className={styles.legendItem}>
              <span className={styles.legendSwatchDashed} aria-hidden="true" />
              Trajectoire requise
            </span>
          </div>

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

          <details className={styles.explainer}>
            <summary className={styles.explainerSummary}>Comment c&apos;est calculé</summary>
            <p className={styles.explainerBody}>
              Rendement net de frais ({pct2.format(assumptions.annualFeeDrag * 100)} %/an) déflaté
              par l&apos;inflation ({pct2.format(assumptions.inflationRate * 100)} %/an) selon
              l&apos;équation exacte de Fisher : taux réel annuel ={" "}
              {pct2.format(state.projection.realRate * 100)} %. Les trois courbes encadrent
              l&apos;hypothèse centrale à ± {pct1.format(assumptions.scenarioSpread * 100)} points.
              Le verdict et l&apos;écart mensuel restent toujours ancrés en euros constants
              d&apos;aujourd&apos;hui.
            </p>
          </details>

          <p className={styles.disclaimer}>
            Hypothèses illustratives — pas un conseil en investissement, aucun rendement garanti,
            hors fiscalité et volatilité des marchés.
          </p>
        </section>

        {/* 4. Milestones */}
        <section className={`${styles.card} ${styles.span5}`} aria-label="Paliers intermédiaires">
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Paliers</h2>
            <span className={styles.cardMeta}>{state.milestones.length} étapes</span>
          </div>
          <ul className={styles.milestoneList}>
            {state.milestones.map((ms) => (
              <li key={ms.id} className={styles.milestoneRow}>
                <div className={styles.milestoneTop}>
                  <span className={styles.milestoneLabel}>{ms.label}</span>
                  <span
                    className={`${styles.milestoneBadge} ${
                      ms.status === "reached" ? styles.milestoneBadgeReached : ""
                    }`}
                  >
                    {ms.status === "reached"
                      ? "Atteint"
                      : ms.status === "next"
                        ? "Prochain"
                        : "À venir"}
                  </span>
                </div>
                <div className={styles.milestoneMeta}>
                  <span>
                    {eur0.format(ms.targetCapital)} · {ms.targetYear}
                  </span>
                  <span>
                    {ms.status === "reached" ? "100 %" : `Encore ${eur0.format(ms.deltaEur)}`}
                  </span>
                </div>
                <div className={styles.progressTrack} aria-hidden="true">
                  <div
                    className={`${styles.progressFill} ${
                      ms.status === "reached" ? styles.progressFillReached : ""
                    }`}
                    style={{ width: `${ms.progressPct}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* 5. Fictional accounts + Monthly digest preview */}
        <section
          className={`${styles.card} ${styles.span7}`}
          aria-label="Répartition fictive et aperçu du résumé mensuel"
        >
          <div className={styles.cardHeader}>
            <h2 className={styles.cardTitle}>Comptes suivis (fictifs)</h2>
            <span className={styles.cardMeta}>{DEMO_PORTFOLIO.accounts.length} enveloppes</span>
          </div>
          <ul className={styles.accountList}>
            {DEMO_PORTFOLIO.accounts.map((acc) => (
              <li key={acc.id} className={styles.accountRow}>
                <div>
                  <div className={styles.accountName}>{acc.label}</div>
                  <div className={styles.accountCategory}>{acc.category}</div>
                </div>
                <div>
                  <div className={styles.accountValue}>{eur0.format(acc.balanceEur)}</div>
                  <div className={styles.accountCategory}>{pct1.format(acc.sharePct)} %</div>
                </div>
              </li>
            ))}
          </ul>

          <div className={styles.cardHeader} style={{ marginTop: 8 }}>
            <h2 className={styles.cardTitle}>Aperçu du résumé mensuel</h2>
            <span className={styles.cardMeta}>{state.digest.monthLabel}</span>
          </div>
          <div className={styles.digestGrid}>
            <div className={styles.digestStat}>
              <span className={styles.kpiLabel}>Revenus nets</span>
              <span className={styles.kpiValue}>{eur0.format(state.digest.incomeEur)}</span>
            </div>
            <div className={styles.digestStat}>
              <span className={styles.kpiLabel}>Dépenses</span>
              <span className={styles.kpiValue}>{eur0.format(state.digest.expensesEur)}</span>
            </div>
            <div className={styles.digestStat}>
              <span className={styles.kpiLabel}>Épargné ce mois</span>
              <span className={`${styles.kpiValue} ${styles.gain}`}>
                +{eur0.format(state.digest.savedEur)}
              </span>
            </div>
            <div className={styles.digestStat}>
              <span className={styles.kpiLabel}>Taux d&apos;épargne</span>
              <span className={styles.kpiValue}>{pct1.format(state.digest.savingsRatePct)} %</span>
            </div>
          </div>
        </section>
      </div>

      {/* Bottom CTA */}
      <section className={styles.ctaSection} aria-label="Passer à ton propre cap">
        <div>
          <h2 className={styles.cardTitle}>Prêt à calculer ton propre verdict ?</h2>
          <p className={styles.bannerSub} style={{ marginTop: 4 }}>
            Crée un compte gratuit en 30 secondes. Tes hypothèses actuelles seront pré-remplies à
            l&apos;étape 1.
          </p>
        </div>
        <Link href={signupHref} className={publicStyles.primaryPill}>
          Commencer gratuitement
        </Link>
      </section>
    </div>
  );
}
