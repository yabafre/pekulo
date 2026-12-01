"use client";

// AC-1 (verbatim from story 12-4-advisory-private-page:17):
//   Given an allowlisted user (status: "active" or owner: true), When they open /dashboard/advisory,
//   Then the analysis + recommendations render with the prominent "private internal tool — not regulated investment advice" notice visible.
// AC-3 (verbatim from story 12-4-advisory-private-page:19):
//   Given the rendered advisory page, When analysis and recommendations are shown,
//   Then the active provider, model, EU-region posture, and no-train guarantee are surfaced for transparency.

import { useTranslations } from "next-intl";
import type { AdvisoryRecommendation } from "@pekulo/validators";
import styles from "./advisory.module.css";

export interface AdvisoryRecommendationCardProps {
  recommendation: AdvisoryRecommendation;
  /** Position in the priority-sorted list, shown as 01, 02… */
  index?: number;
}

export function AdvisoryRecommendationCard({
  recommendation,
  index,
}: AdvisoryRecommendationCardProps) {
  const t = useTranslations("advisory.recommendations");

  const isHighPriority = recommendation.priority === "high";

  return (
    <article className={styles.move}>
      {index !== undefined && (
        <span className={styles.moveNumber} aria-hidden>
          {String(index + 1).padStart(2, "0")}
        </span>
      )}
      <div className={styles.moveBody}>
        <p className={styles.moveAction}>{t(`action.${recommendation.action}`)}</p>
        <h3 className={styles.moveTitle}>{recommendation.title}</h3>
        <p className={styles.moveMeta}>
          <span>{t("target", { target: recommendation.target })}</span>
          <span className={isHighPriority ? styles.priorityHigh : undefined}>
            {t(`priority.${recommendation.priority}`)}
          </span>
        </p>
        <p className={styles.bodyText}>{recommendation.rationale}</p>
        {recommendation.instrumentRecommendation && (
          <p className={styles.instrument}>
            <span className={styles.instrumentSymbol}>
              {recommendation.instrumentRecommendation.symbol}
            </span>
            {recommendation.instrumentRecommendation.isin && (
              <span className={styles.instrumentIsin}>
                {recommendation.instrumentRecommendation.isin}
              </span>
            )}
            <span className={styles.instrumentRationale}>
              {recommendation.instrumentRecommendation.rationale}
            </span>
          </p>
        )}
      </div>
    </article>
  );
}
