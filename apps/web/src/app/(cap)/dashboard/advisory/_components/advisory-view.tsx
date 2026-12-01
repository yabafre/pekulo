"use client";

// AC-1 (verbatim from story 12-4-advisory-private-page:17):
//   Given an allowlisted user (status: "active" or owner: true), When they open /dashboard/advisory,
//   Then the analysis + recommendations render with the prominent "private internal tool — not regulated investment advice" notice visible.
// AC-3 (verbatim from story 12-4-advisory-private-page:19):
//   Given the rendered advisory page, When analysis and recommendations are shown,
//   Then the active provider, model, EU-region posture, and no-train guarantee are surfaced for transparency.

import { useFormatter, useTranslations } from "next-intl";
import { PekuloButton, PekuloEmptyState, PekuloSkeleton, Section, useToast } from "@pekulo/ui";
import type { AdvisoryRecommendation, AdvisoryStatus } from "@pekulo/validators";
import { AlertTriangle, FileText } from "lucide-react";
import {
  useAdvisoryLatestSession,
  useAdvisoryStatus,
  useGenerateAdvisoryAnalysis,
} from "../_hooks/use-advisory";
import { AdvisoryDisclaimer } from "./advisory-disclaimer";
import { AdvisoryProviderBadge } from "./advisory-provider-badge";
import { AdvisoryRecommendationCard } from "./advisory-recommendation-card";
import styles from "./advisory.module.css";

export interface AdvisoryViewProps {
  initialStatus: AdvisoryStatus;
}

function sanitizeItem(text: string): string {
  return text.replace(/^\s*(?:⚠️|[•\-*])\s*/u, "").trim();
}

// LLM output is not guaranteed unique; disambiguate duplicates without using
// the array index as the React key.
function withStableKeys<T>(items: readonly T[], keyOf: (item: T) => string) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = keyOf(item);
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { item, key: `${base}-${occurrence}` };
  });
}

const PRIORITY_RANK: Record<AdvisoryRecommendation["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
};

// Stable sort: the LLM's own order is kept inside a priority level.
function byPriority(recs: readonly AdvisoryRecommendation[]) {
  return [...recs].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]);
}

export function AdvisoryView({ initialStatus }: AdvisoryViewProps) {
  const t = useTranslations("advisory");
  const format = useFormatter();
  const toast = useToast();
  const { data: status } = useAdvisoryStatus({ initialData: initialStatus });
  const { data: session, isLoading, isError, refetch } = useAdvisoryLatestSession();
  const generateMutation = useGenerateAdvisoryAnalysis();

  const eur0 = (amount: number) =>
    format.number(amount, {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 0,
    });
  const signed = (amount: number) => `${amount >= 0 ? "+" : ""}${eur0(amount)}`;

  const handleGenerate = () => {
    // Both the header button and the empty-state CTA land here; a double click
    // must not fire two paid LLM generations.
    if (generateMutation.isPending) return;

    generateMutation.mutate(
      { forceRefresh: true },
      {
        onSuccess: (result) => {
          if (!result.ok) {
            toast.danger(
              t("errors.optInRequiredTitle"),
              t("errors.optInRequiredDescription"),
              6000,
            );
          }
        },
        onError: (error) => toast.danger(t("errors.generate"), error.message),
      },
    );
  };

  // Defence in depth: the server gate already redirected non-allowlisted users,
  // but if access is revoked while the page is open, stop rendering the analysis.
  if (status && status.access !== "active") return null;

  const wealth = session?.sessionData?.snapshot?.wealth;
  const analysis = session?.sessionData.analysis;
  const generatedAt = session?.sessionData.generatedAt;

  return (
    <article className={`${styles.memo} font_body`}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.pageTitle}>{t("title")}</h1>
          {generatedAt && (
            <p className={styles.dateLine}>
              {t("generatedOn", {
                date: format.dateTime(new Date(generatedAt), {
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  timeZone: "Europe/Paris",
                }),
              })}
            </p>
          )}
        </div>

        <PekuloButton
          variant={session ? "outline" : "default"}
          size="default"
          onClick={handleGenerate}
          loading={generateMutation.isPending}
          loadingLabel={t("actions.generating")}
          className="font_body"
        >
          {session ? t("actions.refresh") : t("actions.generate")}
        </PekuloButton>
      </header>

      <AdvisoryDisclaimer compact />

      {isLoading ? (
        <div className={styles.skeleton} role="status" aria-live="polite">
          <span className={styles.srOnly}>{t("actions.generating")}</span>
          <PekuloSkeleton width="30%" height={16} />
          <PekuloSkeleton lines={3} height={14} />
          <PekuloSkeleton width="30%" height={16} />
          <PekuloSkeleton lines={4} height={14} />
        </div>
      ) : !session || !analysis ? (
        isError ? (
          <Section ariaLabel={t("errors.loadTitle")}>
            <PekuloEmptyState
              icon={AlertTriangle}
              title={t("errors.loadTitle")}
              message={t("errors.loadDescription")}
              ctaLabel={t("errors.retry")}
              onCta={() => {
                void refetch();
              }}
            />
          </Section>
        ) : (
          <Section ariaLabel={t("emptyState.title")}>
            <PekuloEmptyState
              icon={FileText}
              title={t("emptyState.title")}
              message={t("emptyState.description")}
              ctaLabel={generateMutation.isPending ? undefined : t("actions.generate")}
              onCta={handleGenerate}
            />
          </Section>
        )
      ) : (
        <>
          <section className={styles.block} aria-labelledby="advisory-overview">
            <h2 id="advisory-overview" className={styles.blockTitle}>
              {t("sections.overview")}
            </h2>
            <p className={styles.bodyText}>{analysis.overview}</p>
          </section>

          <section className={styles.block} aria-labelledby="advisory-moves">
            <h2 id="advisory-moves" className={styles.blockTitle}>
              {t("sections.recommendations")}
            </h2>
            <ol className={styles.moves}>
              {withStableKeys(byPriority(analysis.recommendations), (rec) => rec.id).map(
                ({ item, key }, index) => (
                  <li key={key}>
                    <AdvisoryRecommendationCard recommendation={item} index={index} />
                  </li>
                ),
              )}
            </ol>
          </section>

          <section className={styles.block} aria-labelledby="advisory-strengths">
            <h2 id="advisory-strengths" className={styles.blockTitle}>
              {t("sections.strengths")}
            </h2>
            {analysis.strengths.length === 0 ? (
              <p className={styles.bodyText}>{t("errors.emptyStrengths")}</p>
            ) : (
              <ul className={styles.notes}>
                {withStableKeys(analysis.strengths, sanitizeItem).map(({ item, key }) => (
                  <li key={key} className={styles.note}>
                    <span>{sanitizeItem(item)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.block} aria-labelledby="advisory-risks">
            <h2 id="advisory-risks" className={styles.blockTitle}>
              {t("sections.risks")}
            </h2>
            {analysis.risks.length === 0 ? (
              <p className={styles.bodyText}>{t("errors.emptyRisks")}</p>
            ) : (
              <ul className={styles.notes}>
                {withStableKeys(analysis.risks, sanitizeItem).map(({ item, key }) => (
                  <li key={key} className={styles.note}>
                    <span>{sanitizeItem(item)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.block} aria-labelledby="advisory-allocation">
            <h2 id="advisory-allocation" className={styles.blockTitle}>
              {t("sections.allocationAdvice")}
            </h2>
            <p className={styles.bodyText}>{analysis.allocationAdvice}</p>
          </section>
        </>
      )}

      <footer className={styles.rail}>
        {wealth && (
          <dl className={styles.figures}>
            <div>
              <dt>{t("stats.totalWealth")}</dt>
              <dd>{eur0(wealth.totalEur)}</dd>
            </div>
            <div>
              <dt>{t("stats.investable")}</dt>
              <dd>{eur0(wealth.investableEur)}</dd>
            </div>
            <div>
              <dt>{t("stats.unrealizedPnl")}</dt>
              <dd className={wealth.unrealizedPnlEur >= 0 ? styles.gain : styles.loss}>
                {signed(wealth.unrealizedPnlEur)}
              </dd>
            </div>
          </dl>
        )}
        {session && <AdvisoryProviderBadge provider={session.provider} model={session.model} />}
        <p className={styles.footnote}>{t("disclaimer.body")}</p>
      </footer>
    </article>
  );
}
