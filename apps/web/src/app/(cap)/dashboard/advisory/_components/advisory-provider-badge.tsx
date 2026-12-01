"use client";

// AC-3 (verbatim from story 12-4-advisory-private-page:19):
//   Given the rendered advisory page, When analysis and recommendations are shown,
//   Then the active provider, model, EU-region posture, and no-train guarantee are surfaced for transparency.

import { useFormatter, useTranslations } from "next-intl";
import styles from "./advisory.module.css";

export interface AdvisoryProviderBadgeProps {
  provider: string;
  model: string;
  generatedAt?: string;
}

export function AdvisoryProviderBadge({
  provider,
  model,
  generatedAt,
}: AdvisoryProviderBadgeProps) {
  const t = useTranslations("advisory.providerBadge");
  const format = useFormatter();

  const formattedDate = generatedAt
    ? format.dateTime(new Date(generatedAt), {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Paris",
      })
    : null;

  return (
    <p role="note" aria-label={t("posture")} className={styles.providerMeta}>
      <span>
        {provider} / {model}
      </span>
      <span>{t("posture")}</span>
      {formattedDate && <span>{t("generatedAt", { date: formattedDate })}</span>}
    </p>
  );
}
