"use client";

// 5-5 cloture section. Three branches:
//   - loading        → skeleton
//   - signed off     → "Clôturé le {date}" + no CTA (reopen lives on the
//                      historique row, per AC-3 surface placement)
//   - not signed     → SignOffButton (active inside close window, disabled
//                      otherwise with the formatWindow sublabel)
//
// The CTA itself + close-window gate live in SignOffButton ; this section
// owns the loading/skeleton + signed-off announcement. R13 hydration guard
// (lesson 2026-05-24) — `!isHydrated || isLoading`.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Section, PekuloSkeleton } from "@pekulo/ui";
import { View, Text } from "@pekulo/ui/client";
import { useMonthly } from "../_hooks/use-monthly";
import { useBillingEntitlement } from "../../_billing/_hooks/use-billing";
import { UpgradePrompt } from "../../_billing/_components/upgrade-prompt";
import { SignOffButton } from "./sign-off-button";

const MONTH_LABELS_FR = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];

interface ClotureSectionProps {
  year: number;
  monthNum: number;
}

export function ClotureSection({ year, monthNum }: ClotureSectionProps) {
  const t = useTranslations("mensuel");
  const [isHydrated, setIsHydrated] = useState(false);
  const monthly = useMonthly(year, monthNum);
  const { data: entitlement } = useBillingEntitlement();
  const isFree = entitlement !== undefined && !entitlement.hasPlus;

  useEffect(() => setIsHydrated(true), []);

  const monthName = MONTH_LABELS_FR[monthNum - 1] ?? "";

  if (!isHydrated || monthly.isLoading) {
    return (
      <Section ariaLabel={t("cloture.sectionAria")}>
        <PekuloSkeleton width="30%" height={12} />
        <View height={12} />
        <PekuloSkeleton lines={2} height={14} />
      </Section>
    );
  }

  if (!monthly.data) {
    return (
      <Section ariaLabel={t("cloture.sectionAria")}>
        <Text color="$danger" fontSize="$bodySm">
          {t("common.loadError")}
        </Text>
      </Section>
    );
  }

  if (monthly.data.source === "persisted" && monthly.data.record.signedOffAt !== null) {
    const signedAt = new Date(monthly.data.record.signedOffAt).toLocaleDateString("fr-FR", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
    const monthLabel = monthName ?? "";
    const capitalised = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);
    return (
      <Section ariaLabel={t("cloture.sectionAria")}>
        <Text color="$colorTertiary" fontSize="$caption">
          {t("cloture.heading")}
        </Text>
        <View flexDirection="row" alignItems="center" gap="$2" marginTop="$2">
          <Check size={14} strokeWidth={2} aria-hidden={true} />
          <Text color="$color" fontSize="$bodySm">
            {t("cloture.signedOff", { month: capitalised, date: signedAt })}
          </Text>
        </View>
        <Text color="$colorTertiary" fontSize="$caption" marginTop="$3">
          {t("cloture.reopenHint")}
        </Text>
      </Section>
    );
  }

  return (
    <Section ariaLabel={t("cloture.sectionAria")}>
      <Text color="$colorTertiary" fontSize="$caption">
        {t("cloture.heading")}
      </Text>
      <Text color="$color" fontSize="$bodySm" marginTop="$2">
        {t("cloture.freezeHint", { month: monthName })}
      </Text>
      {isFree ? (
        <View marginTop="$3">
          <UpgradePrompt
            context="monthly_signoff"
            founderSpotsRemaining={entitlement.founderSpotsRemaining}
            compact
          />
        </View>
      ) : (
        <SignOffButton
          year={year}
          monthNum={monthNum}
          derivedIncomeEur={monthly.data.record.incomeEur}
          derivedSpendingEur={monthly.data.record.spendingEur}
          derivedTransfersEur={monthly.data.record.transfersEur}
          derivedNetChangeEur={monthly.data.record.netChangeEur}
        />
      )}
    </Section>
  );
}
