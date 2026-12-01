"use client";

// AC-1 (verbatim from story 12-4-advisory-private-page:17):
//   Given an allowlisted user (status: "active" or owner: true), When they open /dashboard/advisory,
//   Then the analysis + recommendations render with the prominent "private internal tool — not regulated investment advice" notice visible.

import { useTranslations } from "next-intl";
import styles from "./advisory.module.css";

export interface AdvisoryDisclaimerProps {
  /** One-line notice under the page title; the full text then lives in the page footer. */
  compact?: boolean;
}

export function AdvisoryDisclaimer({ compact = false }: AdvisoryDisclaimerProps) {
  const t = useTranslations("advisory");

  if (compact) {
    return (
      <aside role="region" aria-label={t("disclaimer.title")} className={styles.notice}>
        {t("disclaimer.title")}
      </aside>
    );
  }

  return (
    <aside role="region" aria-label={t("disclaimer.title")} className={styles.disclaimer}>
      <h2 className={styles.disclaimerTitle}>{t("disclaimer.title")}</h2>
      <p className={styles.disclaimerBody}>{t("disclaimer.body")}</p>
    </aside>
  );
}
