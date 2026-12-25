"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Coins, LineChart } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { computeMonthlyGap, computeProjection, computeRequiredCurve } from "@pekulo/finance";
import { PekuloHypothesisVerdict, PekuloProjectionChart, PekuloSegmentedControl } from "@pekulo/ui";
import {
  ACCOUNT_CURRENCIES,
  MAX_LABEL_LENGTH,
  MAX_OBJECTIF_EUR,
  MAX_TARGET_CAPITAL_EUR,
  type AccountCurrency,
  type HypothesisDisplayMode,
  type HypothesisGapDto,
} from "@pekulo/validators";
import type { AccountType } from "@pekulo/types";
import { buildChartModel } from "../../_hypothesis/_lib/build-chart-model";
import { useBillingEntitlement } from "../../_billing/_hooks/use-billing";
import { UpgradePrompt } from "../../_billing/_components/upgrade-prompt";
import { CsvImportForm } from "../../transactions/_components/csv-import-form";
import {
  ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER,
  ONBOARDING_EXPENSES_PRESETS,
  ONBOARDING_MAX_EXPENSES_MULTIPLIER,
  ONBOARDING_MAX_HORIZON_YEARS,
  ONBOARDING_MIN_EXPENSES_MULTIPLIER,
  ONBOARDING_MIN_HORIZON_YEARS,
  computeTargetFromExpenses,
  type OnboardingPrefill,
} from "@/lib/onboarding/prefill";
import { useOnboardingMutations } from "../_hooks/use-onboarding-mutations";
import styles from "./onboarding.module.css";

const ACCOUNT_TYPE_OPTIONS: readonly AccountType[] = [
  "pea",
  "livret",
  "cto",
  "av",
  "banque",
  "autre",
];

type WizardStep = 1 | 2 | 3 | 4;

export interface OnboardingFlowProps {
  initialCompass?: { objectif: number; horizonYears: number } | null;
  initialPrefill?: OnboardingPrefill;
  existingAccountsTotalEur?: number;
  existingMilestoneCount?: number;
  onComplete: () => void;
  onDismiss: () => void;
}

function suggestMilestone(objectif: number, horizonYears: number, currentYear: number) {
  const rawCapital = Math.round((objectif * 0.4) / 1000) * 1000;
  const capital = Math.max(
    1,
    Math.min(MAX_TARGET_CAPITAL_EUR, rawCapital || Math.round(objectif * 0.4)),
  );
  const maxYear = currentYear + Math.max(1, horizonYears - 1);
  const targetYear = Math.max(
    currentYear + 1,
    Math.min(maxYear, currentYear + Math.max(1, Math.round(horizonYears / 2))),
  );
  return { capital, targetYear };
}

export function OnboardingFlow({
  initialCompass,
  initialPrefill,
  existingAccountsTotalEur = 0,
  existingMilestoneCount = 0,
  onComplete,
  onDismiss,
}: OnboardingFlowProps) {
  const t = useTranslations("onboarding");
  const tHyp = useTranslations("hypothesis");
  const locale = useLocale();
  const { data: entitlement } = useBillingEntitlement();
  const showPostVerdictPaywall = entitlement !== undefined && !entitlement.hasPlus;
  const currentYear = new Date().getUTCFullYear();

  const hasPrefill = initialPrefill != null && Object.keys(initialPrefill).length > 0;

  const initialObjectif = initialCompass?.objectif ?? initialPrefill?.objectif ?? 500_000;
  const initialHorizon = Math.max(
    ONBOARDING_MIN_HORIZON_YEARS,
    Math.min(
      ONBOARDING_MAX_HORIZON_YEARS,
      initialCompass?.horizonYears ?? initialPrefill?.horizonYears ?? 15,
    ),
  );

  const [step, setStep] = useState<WizardStep>(initialCompass ? 2 : 1);

  // Step 1 — Cap & projection hypotheses
  const [objectifInput, setObjectifInput] = useState(String(initialObjectif));
  const [horizonInput, setHorizonInput] = useState(String(initialHorizon));
  const [monthlyInput, setMonthlyInput] = useState(
    String(initialPrefill?.monthlyContribution ?? 1_000),
  );
  const [ratePctInput, setRatePctInput] = useState(
    String(Number(((initialPrefill?.annualRate ?? 0.07) * 100).toFixed(2))),
  );
  const [feesPctInput, setFeesPctInput] = useState(
    String(Number(((initialPrefill?.annualFeeDrag ?? 0.004) * 100).toFixed(2))),
  );
  const [inflationPctInput, setInflationPctInput] = useState(
    String(Number(((initialPrefill?.inflationRate ?? 0.02) * 100).toFixed(2))),
  );
  const [spreadPctInput, setSpreadPctInput] = useState(
    String(Number(((initialPrefill?.scenarioSpread ?? 0.02) * 100).toFixed(2))),
  );
  const [displayMode, setDisplayMode] = useState<HypothesisDisplayMode>(
    initialPrefill?.displayMode ?? "real",
  );

  // 25x expenses helper
  const [monthlyExpensesInput, setMonthlyExpensesInput] = useState(
    String(initialPrefill?.monthlyExpensesEur ?? 2_000),
  );
  const [multiplierInput, setMultiplierInput] = useState(
    String(initialPrefill?.expensesMultiplier ?? ONBOARDING_DEFAULT_EXPENSES_MULTIPLIER),
  );

  // Persisted Step 1 snapshot used by Step 2 & Verdict
  const [savedCap, setSavedCap] = useState({
    objectif: initialObjectif,
    horizonYears: initialHorizon,
    monthlyContribution: initialPrefill?.monthlyContribution ?? 1_000,
    annualRate: initialPrefill?.annualRate ?? 0.07,
    annualFeeDrag: initialPrefill?.annualFeeDrag ?? 0.004,
    inflationRate: initialPrefill?.inflationRate ?? 0.02,
    scenarioSpread: initialPrefill?.scenarioSpread ?? 0.02,
  });

  // Step 2 — First milestone
  const initialMilestoneSuggestion = suggestMilestone(initialObjectif, initialHorizon, currentYear);
  const [milestoneCapitalInput, setMilestoneCapitalInput] = useState(
    String(initialMilestoneSuggestion.capital),
  );
  const [milestoneYearInput, setMilestoneYearInput] = useState(
    String(initialMilestoneSuggestion.targetYear),
  );
  const [milestoneLabelInput, setMilestoneLabelInput] = useState(t("step2.defaultLabel"));
  const [savedMilestone, setSavedMilestone] = useState<{
    targetCapital: number;
    targetYear: number;
    label: string;
  } | null>(null);

  // Step 3 — Account or CSV
  const [accountTab, setAccountTab] = useState<"manual" | "csv">("manual");
  const [accountLabel, setAccountLabel] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("pea");
  const [accountBalanceInput, setAccountBalanceInput] = useState("0");
  const [accountCurrency, setAccountCurrency] = useState<AccountCurrency>("EUR");
  const [csvOpen, setCsvOpen] = useState(false);
  const [baselineWealthEur] = useState(existingAccountsTotalEur);
  const [createdAccountsEur, setCreatedAccountsEur] = useState(0);

  const [stepError, setStepError] = useState<string | null>(null);

  const {
    saveCapStep,
    saveMilestoneStep,
    saveAccountStep,
    isSavingCap,
    isSavingMilestone,
    isSavingAccount,
  } = useOnboardingMutations({ milestoneCount: existingMilestoneCount });

  const eur0 = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "EUR",
        maximumFractionDigits: 0,
      }),
    [locale],
  );
  const pct1 = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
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

  const helperSuggestedTarget = computeTargetFromExpenses(
    Number(monthlyExpensesInput),
    Number(multiplierInput),
  );

  const milestoneMinYear = currentYear + 1;
  const milestoneMaxYear = currentYear + Math.max(1, savedCap.horizonYears - 1);

  async function handleStep1Submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStepError(null);

    const objectif = Number(objectifInput);
    if (!Number.isFinite(objectif) || objectif <= 0 || objectif > MAX_OBJECTIF_EUR) {
      setStepError(t("errors.invalidObjectif"));
      return;
    }

    const horizonYears = Number(horizonInput);
    if (
      !Number.isInteger(horizonYears) ||
      horizonYears < ONBOARDING_MIN_HORIZON_YEARS ||
      horizonYears > ONBOARDING_MAX_HORIZON_YEARS
    ) {
      setStepError(
        t("errors.invalidHorizon", {
          min: ONBOARDING_MIN_HORIZON_YEARS,
          max: ONBOARDING_MAX_HORIZON_YEARS,
        }),
      );
      return;
    }

    const monthlyContribution = Number(monthlyInput);
    if (!Number.isFinite(monthlyContribution) || monthlyContribution < 0) {
      setStepError(t("errors.invalidMonthly"));
      return;
    }

    const annualRate = Number(ratePctInput) / 100;
    if (!Number.isFinite(annualRate) || annualRate <= -0.5 || annualRate > 1) {
      setStepError(t("errors.invalidRate"));
      return;
    }

    const annualFeeDrag = Math.min(0.1, Math.max(0, Number(feesPctInput) / 100 || 0));
    const inflationRate = Math.min(0.15, Math.max(0, Number(inflationPctInput) / 100 || 0));
    const scenarioSpread = Math.min(0.1, Math.max(0, Number(spreadPctInput) / 100 || 0));

    const result = await saveCapStep({
      objectif,
      horizonYears,
      monthlyContribution,
      annualRate,
      annualFeeDrag,
      inflationRate,
      scenarioSpread,
      displayMode,
    });

    if (!result.ok) {
      setStepError(result.message || t("errors.generic"));
      return;
    }

    setSavedCap({
      objectif,
      horizonYears,
      monthlyContribution,
      annualRate,
      annualFeeDrag,
      inflationRate,
      scenarioSpread,
    });

    const nextSuggestion = suggestMilestone(objectif, horizonYears, currentYear);
    setMilestoneCapitalInput(String(nextSuggestion.capital));
    setMilestoneYearInput(String(nextSuggestion.targetYear));
    setStep(2);
  }

  async function handleStep2Submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStepError(null);

    const targetCapital = Number(milestoneCapitalInput);
    if (
      !Number.isFinite(targetCapital) ||
      targetCapital <= 0 ||
      targetCapital > MAX_TARGET_CAPITAL_EUR
    ) {
      setStepError(t("errors.invalidMilestoneCapital"));
      return;
    }

    const targetYear = Number(milestoneYearInput);
    if (
      !Number.isInteger(targetYear) ||
      targetYear < milestoneMinYear ||
      targetYear > milestoneMaxYear
    ) {
      setStepError(
        t("errors.invalidMilestoneYear", { min: milestoneMinYear, max: milestoneMaxYear }),
      );
      return;
    }

    const trimmedLabel = milestoneLabelInput.trim().slice(0, MAX_LABEL_LENGTH);
    const result = await saveMilestoneStep({
      targetCapital,
      targetYear,
      label: trimmedLabel.length > 0 ? trimmedLabel : undefined,
    });

    if (!result.ok) {
      setStepError(result.message || t("errors.generic"));
      return;
    }

    setSavedMilestone({
      targetCapital,
      targetYear,
      label: trimmedLabel || t("step2.defaultLabel"),
    });
    setStep(3);
  }

  async function handleStep3ManualSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStepError(null);

    const trimmedLabel = accountLabel.trim();
    if (!trimmedLabel) {
      setStepError(t("errors.invalidAccountLabel"));
      return;
    }

    const cashBalance = Number(accountBalanceInput);
    if (!Number.isFinite(cashBalance) || cashBalance < 0) {
      setStepError(t("errors.invalidBalance"));
      return;
    }

    const result = await saveAccountStep({
      label: trimmedLabel,
      type: accountType,
      currency: accountCurrency,
      cashBalance,
    });

    if (!result.ok) {
      setStepError(result.message || t("errors.generic"));
      return;
    }

    if (accountCurrency === "EUR") {
      setCreatedAccountsEur((prev) => prev + cashBalance);
    }
    setStep(4);
  }

  const currentWealthEur =
    existingAccountsTotalEur !== baselineWealthEur
      ? existingAccountsTotalEur
      : baselineWealthEur + createdAccountsEur;

  const verdictData = useMemo(() => {
    if (step !== 4) return null;
    const projection = computeProjection({
      currentWealthEur,
      monthlyContribution: savedCap.monthlyContribution,
      annualRate: savedCap.annualRate,
      annualFeeDrag: savedCap.annualFeeDrag,
      inflationRate: savedCap.inflationRate,
      scenarioSpread: savedCap.scenarioSpread,
      horizonYears: savedCap.horizonYears,
      displayMode: "real",
    });
    const requiredPoints = computeRequiredCurve({
      currentWealthEur,
      objectif: savedCap.objectif,
      horizonYears: savedCap.horizonYears,
    });
    const monthlyGap = computeMonthlyGap({
      projectedFinalEur: projection.realFinalEur,
      objectif: savedCap.objectif,
      horizonYears: savedCap.horizonYears,
      realAnnualRate: projection.realRate,
    });
    const deltaAtCapEur = projection.realFinalEur - savedCap.objectif;
    const gap: HypothesisGapDto = {
      gapEurPerMonth: monthlyGap.gapEurPerMonth,
      reachesCap: monthlyGap.reachesCap,
      projectedFinalEur: projection.realFinalEur,
      requiredFinalEur: savedCap.objectif,
      deltaAtCapEur,
      horizonYears: savedCap.horizonYears,
      requiredPoints,
    };
    const chart = buildChartModel(projection, gap, currentYear, currentWealthEur, displayMode);
    return { projection, gap, chart, deltaAtCapEur, reaches: deltaAtCapEur >= 0 };
  }, [step, currentWealthEur, savedCap, currentYear, displayMode]);

  const stepLabels: { id: WizardStep; label: string }[] = [
    { id: 1, label: t("steps.cap") },
    { id: 2, label: t("steps.milestone") },
    { id: 3, label: t("steps.account") },
    { id: 4, label: t("steps.verdict") },
  ];

  return (
    <section className={`${styles.wrapper} font_body`} aria-label={t("ariaLabel")}>
      <div className={styles.topBar}>
        <span className={styles.badge}>{t("badge")}</span>
        <button type="button" className={styles.skipButton} onClick={onDismiss}>
          {t("skip")}
        </button>
      </div>

      <ol className={styles.stepper} aria-label={t("ariaLabel")}>
        {stepLabels.map((item) => {
          const isActive = item.id === step;
          const isDone = item.id < step;
          return (
            <li
              key={item.id}
              aria-current={isActive ? "step" : undefined}
              className={`${styles.stepItem} ${
                isActive ? styles.stepItemActive : isDone ? styles.stepItemDone : ""
              }`}
            >
              {item.label}
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <div className={styles.card}>
          <div>
            <h1 className={styles.heading}>{t("step1.title")}</h1>
            <p className={styles.subheading}>{t("step1.subtitle")}</p>
          </div>

          {hasPrefill && <p className={styles.prefillBanner}>{t("step1.prefillBanner")}</p>}

          {/* Adjustable 25x annual expenses helper */}
          <div className={styles.helperBox}>
            <div>
              <h2 className={styles.helperTitle}>{t("step1.helperTitle")}</h2>
              <p className={styles.helperSub}>{t("step1.helperSubtitle")}</p>
            </div>
            <div className={styles.helperRow}>
              <div className={styles.field}>
                <label htmlFor="onboarding-expenses" className={styles.label}>
                  {t("step1.monthlyExpensesLabel")}
                </label>
                <input
                  id="onboarding-expenses"
                  type="number"
                  min={0}
                  step={100}
                  value={monthlyExpensesInput}
                  onChange={(e) => setMonthlyExpensesInput(e.target.value)}
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="onboarding-multiplier" className={styles.label}>
                  {t("step1.multiplierLabel")}
                </label>
                <input
                  id="onboarding-multiplier"
                  type="number"
                  min={ONBOARDING_MIN_EXPENSES_MULTIPLIER}
                  max={ONBOARDING_MAX_EXPENSES_MULTIPLIER}
                  step={1}
                  value={multiplierInput}
                  onChange={(e) => setMultiplierInput(e.target.value)}
                  className={styles.input}
                />
              </div>
            </div>
            <div className={styles.presetRow}>
              {ONBOARDING_EXPENSES_PRESETS.map((preset) => {
                const active = Number(multiplierInput) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`${styles.presetPill} ${active ? styles.presetPillActive : ""}`}
                    onClick={() => setMultiplierInput(String(preset))}
                  >
                    {preset}×
                  </button>
                );
              })}
            </div>
            <div className={styles.helperFooter}>
              <p className={styles.helperPreview}>
                {t("step1.helperPreview", { amount: eur0.format(helperSuggestedTarget) })}
              </p>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={helperSuggestedTarget <= 0}
                onClick={() => {
                  if (helperSuggestedTarget > 0) {
                    setObjectifInput(String(helperSuggestedTarget));
                  }
                }}
              >
                {t("step1.applyHelper")}
              </button>
            </div>
          </div>

          <form
            onSubmit={handleStep1Submit}
            noValidate
            className={styles.field}
            style={{ gap: 16 }}
          >
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label htmlFor="onboarding-objectif" className={styles.label}>
                  {t("step1.objectifLabel")}
                </label>
                <input
                  id="onboarding-objectif"
                  type="number"
                  min={1}
                  max={MAX_OBJECTIF_EUR}
                  step="any"
                  value={objectifInput}
                  onChange={(e) => setObjectifInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="onboarding-horizon" className={styles.label}>
                  {t("step1.horizonLabel")}
                </label>
                <input
                  id="onboarding-horizon"
                  type="number"
                  min={ONBOARDING_MIN_HORIZON_YEARS}
                  max={ONBOARDING_MAX_HORIZON_YEARS}
                  step={1}
                  value={horizonInput}
                  onChange={(e) => setHorizonInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="onboarding-monthly" className={styles.label}>
                  {t("step1.monthlyLabel")}
                </label>
                <input
                  id="onboarding-monthly"
                  type="number"
                  min={0}
                  step="any"
                  value={monthlyInput}
                  onChange={(e) => setMonthlyInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="onboarding-rate" className={styles.label}>
                  {t("step1.rateLabel")}
                </label>
                <input
                  id="onboarding-rate"
                  type="number"
                  min={-49}
                  max={100}
                  step="any"
                  value={ratePctInput}
                  onChange={(e) => setRatePctInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
            </div>

            <details className={styles.detailsBox}>
              <summary className={styles.detailsSummary}>{t("step1.advancedToggle")}</summary>
              <div className={styles.formGrid} style={{ marginTop: 12 }}>
                <div className={styles.field}>
                  <label htmlFor="onboarding-fees" className={styles.label}>
                    {t("step1.feesLabel")}
                  </label>
                  <input
                    id="onboarding-fees"
                    type="number"
                    min={0}
                    max={10}
                    step="any"
                    value={feesPctInput}
                    onChange={(e) => setFeesPctInput(e.target.value)}
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="onboarding-inflation" className={styles.label}>
                    {t("step1.inflationLabel")}
                  </label>
                  <input
                    id="onboarding-inflation"
                    type="number"
                    min={0}
                    max={15}
                    step="any"
                    value={inflationPctInput}
                    onChange={(e) => setInflationPctInput(e.target.value)}
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="onboarding-spread" className={styles.label}>
                    {t("step1.spreadLabel")}
                  </label>
                  <input
                    id="onboarding-spread"
                    type="number"
                    min={0}
                    max={10}
                    step="any"
                    value={spreadPctInput}
                    onChange={(e) => setSpreadPctInput(e.target.value)}
                    className={styles.input}
                  />
                </div>
              </div>
            </details>

            {stepError && (
              <p role="alert" className={styles.errorText}>
                {stepError}
              </p>
            )}

            <div className={styles.actionsRow} style={{ justifyContent: "flex-end" }}>
              <button type="submit" disabled={isSavingCap} className={styles.primaryButton}>
                {isSavingCap ? t("step1.saving") : t("step1.submit")}
              </button>
            </div>
          </form>
        </div>
      )}

      {step === 2 && (
        <div className={styles.card}>
          <div>
            <h1 className={styles.heading}>{t("step2.title")}</h1>
            <p className={styles.subheading}>{t("step2.subtitle")}</p>
          </div>

          <form
            onSubmit={handleStep2Submit}
            noValidate
            className={styles.field}
            style={{ gap: 16 }}
          >
            <div className={styles.formGrid}>
              <div className={styles.field}>
                <label htmlFor="onboarding-ms-capital" className={styles.label}>
                  {t("step2.capitalLabel")}
                </label>
                <input
                  id="onboarding-ms-capital"
                  type="number"
                  min={1}
                  max={MAX_TARGET_CAPITAL_EUR}
                  step="any"
                  value={milestoneCapitalInput}
                  onChange={(e) => setMilestoneCapitalInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="onboarding-ms-year" className={styles.label}>
                  {t("step2.yearLabel", { min: milestoneMinYear, max: milestoneMaxYear })}
                </label>
                <input
                  id="onboarding-ms-year"
                  type="number"
                  min={milestoneMinYear}
                  max={milestoneMaxYear}
                  step={1}
                  value={milestoneYearInput}
                  onChange={(e) => setMilestoneYearInput(e.target.value)}
                  required
                  className={styles.input}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="onboarding-ms-label" className={styles.label}>
                {t("step2.labelLabel")}
              </label>
              <input
                id="onboarding-ms-label"
                type="text"
                maxLength={MAX_LABEL_LENGTH}
                value={milestoneLabelInput}
                onChange={(e) => setMilestoneLabelInput(e.target.value)}
                className={styles.input}
              />
            </div>

            {stepError && (
              <p role="alert" className={styles.errorText}>
                {stepError}
              </p>
            )}

            <div className={styles.actionsRow}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setStepError(null);
                  setStep(1);
                }}
              >
                {t("step2.back")}
              </button>
              <button type="submit" disabled={isSavingMilestone} className={styles.primaryButton}>
                {isSavingMilestone ? t("step2.saving") : t("step2.submit")}
              </button>
            </div>
          </form>
        </div>
      )}

      {step === 3 && (
        <div className={styles.card}>
          <div>
            <h1 className={styles.heading}>{t("step3.title")}</h1>
            <p className={styles.subheading}>{t("step3.subtitle")}</p>
          </div>

          <div className={styles.tabList} role="tablist" aria-label={t("step3.title")}>
            <button
              type="button"
              role="tab"
              aria-selected={accountTab === "manual"}
              className={`${styles.tabButton} ${
                accountTab === "manual" ? styles.tabButtonActive : ""
              }`}
              onClick={() => {
                setStepError(null);
                setAccountTab("manual");
              }}
            >
              {t("step3.tabManual")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={accountTab === "csv"}
              className={`${styles.tabButton} ${accountTab === "csv" ? styles.tabButtonActive : ""}`}
              onClick={() => {
                setStepError(null);
                setAccountTab("csv");
              }}
            >
              {t("step3.tabCsv")}
            </button>
          </div>

          {accountTab === "manual" ? (
            <form
              onSubmit={handleStep3ManualSubmit}
              noValidate
              className={styles.field}
              style={{ gap: 16 }}
            >
              <div className={styles.formGrid}>
                <div className={styles.field}>
                  <label htmlFor="onboarding-acc-label" className={styles.label}>
                    {t("step3.accountLabel")}
                  </label>
                  <input
                    id="onboarding-acc-label"
                    type="text"
                    placeholder={t("step3.accountPlaceholder")}
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    required
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="onboarding-acc-type" className={styles.label}>
                    {t("step3.typeLabel")}
                  </label>
                  <select
                    id="onboarding-acc-type"
                    value={accountType}
                    onChange={(e) => setAccountType(e.target.value as AccountType)}
                    className={styles.select}
                  >
                    {ACCOUNT_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {t(`step3.types.${opt}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label htmlFor="onboarding-acc-balance" className={styles.label}>
                    {t("step3.balanceLabel")}
                  </label>
                  <input
                    id="onboarding-acc-balance"
                    type="number"
                    min={0}
                    step="any"
                    value={accountBalanceInput}
                    onChange={(e) => setAccountBalanceInput(e.target.value)}
                    required
                    className={styles.input}
                  />
                </div>
                <div className={styles.field}>
                  <label htmlFor="onboarding-acc-currency" className={styles.label}>
                    {t("step3.currencyLabel")}
                  </label>
                  <select
                    id="onboarding-acc-currency"
                    value={accountCurrency}
                    onChange={(e) => setAccountCurrency(e.target.value as AccountCurrency)}
                    className={styles.select}
                  >
                    {ACCOUNT_CURRENCIES.map((cur) => (
                      <option key={cur} value={cur}>
                        {cur}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {stepError && (
                <p role="alert" className={styles.errorText}>
                  {stepError}
                </p>
              )}

              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => {
                    setStepError(null);
                    setStep(4);
                  }}
                >
                  {t("step3.continueZero")}
                </button>
                <button type="submit" disabled={isSavingAccount} className={styles.primaryButton}>
                  {isSavingAccount ? t("step3.savingAccount") : t("step3.submitManual")}
                </button>
              </div>
            </form>
          ) : (
            <div className={styles.field} style={{ gap: 16 }}>
              <p className={styles.subheading}>{t("step3.csvHint")}</p>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setCsvOpen(true)}
                >
                  {t("step3.openCsv")}
                </button>
                <button type="button" className={styles.primaryButton} onClick={() => setStep(4)}>
                  {t("step3.goVerdict")}
                </button>
              </div>
              <CsvImportForm open={csvOpen} onOpenChange={setCsvOpen} />
            </div>
          )}
        </div>
      )}

      {step === 4 && verdictData && (
        <div className={styles.card}>
          <div>
            <h1 className={styles.heading}>{t("verdict.title")}</h1>
            <p className={styles.subheading}>{t("verdict.subtitle")}</p>
          </div>

          <div className={styles.kpiGrid}>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t("verdict.wealthLabel")}</span>
              <span className={styles.kpiValue}>{eur0.format(currentWealthEur)}</span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t("verdict.progressLabel")}</span>
              <span className={styles.kpiValue}>
                {pct1.format(Math.min(100, (currentWealthEur / savedCap.objectif) * 100))} %
              </span>
            </div>
            <div className={styles.kpiCard}>
              <span className={styles.kpiLabel}>{t("verdict.milestoneLabel")}</span>
              <span className={styles.kpiValue}>
                {savedMilestone
                  ? `${eur0.format(savedMilestone.targetCapital)} · ${savedMilestone.targetYear}`
                  : eur0.format(savedCap.objectif)}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <PekuloSegmentedControl<HypothesisDisplayMode>
              value={displayMode}
              onChange={setDisplayMode}
              ariaLabel={tHyp("displayMode.ariaLabel")}
              options={[
                { value: "real", label: tHyp("displayMode.real"), icon: Coins },
                { value: "nominal", label: tHyp("displayMode.nominal"), icon: LineChart },
              ]}
            />
          </div>
          <span role="status" aria-live="polite" className={styles.srOnly}>
            {tHyp("displayMode.announcement", {
              mode: tHyp(displayMode === "real" ? "displayMode.real" : "displayMode.nominal"),
            })}
          </span>

          <PekuloProjectionChart
            years={verdictData.chart.years}
            actual={verdictData.chart.actual}
            required={verdictData.chart.required}
            pessimistic={verdictData.chart.pessimistic}
            optimistic={verdictData.chart.optimistic}
            nowMarker={verdictData.chart.nowMarker}
            capMarker={verdictData.chart.capMarker}
            ariaLabel={tHyp("card.chartAria", {
              mode: tHyp(displayMode === "real" ? "displayMode.real" : "displayMode.nominal"),
            })}
          />

          <PekuloHypothesisVerdict
            reaches={verdictData.reaches}
            headline={tHyp(verdictData.reaches ? "verdict.reaches" : "verdict.misses", {
              year: String(currentYear + savedCap.horizonYears),
            })}
            deltaLabel={tHyp("verdict.delta", {
              delta: (() => {
                const absDelta = verdictData.reaches
                  ? Math.round(verdictData.deltaAtCapEur)
                  : Math.ceil(Math.abs(verdictData.deltaAtCapEur));
                return absDelta === 0
                  ? eur0.format(0)
                  : `${verdictData.reaches ? "+" : "−"}${eur0.format(absDelta)}`;
              })(),
            })}
            gapLabel={
              !verdictData.reaches && Math.round(verdictData.gap.gapEurPerMonth) > 0
                ? tHyp("verdict.gap", { amount: eur0.format(verdictData.gap.gapEurPerMonth) })
                : undefined
            }
          />

          <details className={styles.detailsBox}>
            <summary className={styles.detailsSummary}>{t("verdict.explainerSummary")}</summary>
            <p className={styles.disclaimer} style={{ marginTop: 8 }}>
              {tHyp("realBasis.formula", {
                inflation: pct2.format(savedCap.inflationRate * 100),
                fees: pct2.format(savedCap.annualFeeDrag * 100),
                spread: pct2.format(savedCap.scenarioSpread * 100),
              })}
            </p>
          </details>

          <p className={styles.disclaimer}>{tHyp("realBasis.disclaimer")}</p>

          {showPostVerdictPaywall && (
            <UpgradePrompt
              context="post_verdict"
              founderSpotsRemaining={entitlement.founderSpotsRemaining}
            />
          )}

          <div className={styles.actionsRow} style={{ justifyContent: "flex-end" }}>
            <button type="button" className={styles.primaryButton} onClick={onComplete}>
              {t("verdict.cta")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
