"use client";

// apps/web/src/app/(cap)/dashboard/_billing/_components/cancel-subscription-confirm.tsx
// Story 14-4 (AC-3, ADR-0021, Loi n° 2022-1158). Dedicated ≤ 3-click
// subscription cancellation confirmation dialog. Single confirm click cancels
// at period end via Stripe API and triggers Stripe's native customer
// cancellation confirmation email.

import { useState, type CSSProperties } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  PekuloDialog,
  PekuloDialogCloseX as DialogCloseX,
  pekuloFontSizes,
  pekuloRadius,
} from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import type { BillingActionErrorCode } from "../_actions/billing-actions";
import { useCancelSubscription } from "../_hooks/use-billing";
import styles from "./billing-section.module.css";

const FOCUS_RING = {
  outlineWidth: 2,
  outlineColor: "$color",
  outlineStyle: "solid",
  outlineOffset: 2,
} as const;

const dangerBtn = (disabled: boolean): CSSProperties => ({
  alignSelf: "flex-start",
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  backgroundColor: "var(--danger)",
  color: "var(--colorOnAccent)",
  height: 40,
  padding: "0 16px",
  borderRadius: pekuloRadius.full,
  border: "none",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.5 : 1,
  fontSize: pekuloFontSizes.bodySm,
  fontWeight: 500,
});

export interface CancelSubscriptionConfirmProps {
  open: boolean;
  currentPeriodEnd: string | null;
  onOpenChange: (next: boolean) => void;
  onCanceled: (currentPeriodEnd: string | null) => void;
}

export function CancelSubscriptionConfirm({
  open,
  currentPeriodEnd,
  onOpenChange,
  onCanceled,
}: CancelSubscriptionConfirmProps) {
  const t = useTranslations("settings.billing");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { mutate, isPending, error, reset } = useCancelSubscription();
  const [envelopeCode, setEnvelopeCode] = useState<BillingActionErrorCode | null>(null);

  const formattedDate = (() => {
    if (!currentPeriodEnd) return null;
    const parsed = new Date(currentPeriodEnd);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(parsed);
  })();

  const handleClose = (next: boolean) => {
    if (!next) {
      setEnvelopeCode(null);
      reset();
    }
    onOpenChange(next);
  };

  const handleConfirm = () => {
    if (isPending) return;
    setEnvelopeCode(null);
    mutate(undefined, {
      onSuccess: (result) => {
        if (result.ok) {
          onCanceled(result.currentPeriodEnd);
          handleClose(false);
          return;
        }
        setEnvelopeCode(result.code);
      },
    });
  };

  const errorMessage = (() => {
    if (envelopeCode === "BILLING_NOT_CONFIGURED") return t("errorNotConfigured");
    if (envelopeCode === "SUBSCRIPTION_NOT_FOUND") return t("errorNoSubscription");
    if (envelopeCode || error) return t("errorProvider");
    return null;
  })();

  return (
    <PekuloDialog open={open} onOpenChange={handleClose}>
      <PekuloDialog.Portal>
        <PekuloDialog.Overlay />
        <PekuloDialog.Content>
          <DialogCloseX />
          <View flexDirection="column" gap="$3" padding="$4">
            <PekuloDialog.Title>{t("cancelTitle")}</PekuloDialog.Title>
            <PekuloDialog.Description>
              {formattedDate
                ? t("cancelDescriptionWithDate", { date: formattedDate })
                : t("cancelDescription")}
            </PekuloDialog.Description>

            {errorMessage && (
              <Text role="alert" color="$danger" fontSize="$caption">
                {errorMessage}
              </Text>
            )}

            <View flexDirection="row" gap="$3" alignItems="center">
              <button
                type="button"
                className={`${styles.focusRing} font_body`}
                onClick={handleConfirm}
                disabled={isPending}
                aria-busy={isPending}
                style={dangerBtn(isPending)}
              >
                {isPending ? t("cancelLoading") : t("cancelConfirm")}
              </button>
              <PekuloDialog.Close asChild>
                <View
                  render="button"
                  aria-label={tCommon("cancel")}
                  paddingVertical="$2"
                  cursor="pointer"
                  backgroundColor="transparent"
                  borderWidth={0}
                  style={{ minHeight: 24 }}
                  focusVisibleStyle={FOCUS_RING}
                >
                  <Text
                    color="$colorSecondary"
                    fontSize="$caption"
                    hoverStyle={{ color: "$color" }}
                  >
                    {tCommon("cancel")}
                  </Text>
                </View>
              </PekuloDialog.Close>
            </View>
          </View>
        </PekuloDialog.Content>
      </PekuloDialog.Portal>
    </PekuloDialog>
  );
}
