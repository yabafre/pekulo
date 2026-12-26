"use client";

// apps/web/src/app/(cap)/dashboard/_billing/_components/billing-section.tsx
// Story 14-4 (AC-1, AC-3, ADR-0021). Settings billing & subscription section:
//   - Server-authoritative plan status (Free / Founder / Plus / past_due grace).
//   - Stripe Checkout with explicit Code de la consommation Art. L.221-28
//     14-day withdrawal waiver checkbox + `checkout_started` funnel event.
//   - Stripe Billing Portal link for invoices & payment method management.
//   - Dedicated ≤ 3-click Settings cancellation (`Résilier mon abonnement` ->
//     confirm dialog -> Stripe `cancel_at_period_end` + native confirmation email).
//   - Strictly excludes Epic 12 private advisory from paid claims (ADR-0016 §2).

import { useEffect, useRef, useState, type ComponentRef, type CSSProperties } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ExternalLink, XCircle } from "lucide-react";
import type { BillingCheckoutPlan } from "@pekulo/validators";
import { PekuloSettingRow, Section, pekuloFontSizes, pekuloRadius } from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import { trackFunnelEvent } from "@/lib/analytics/funnel";
import type { BillingActionErrorCode } from "../_actions/billing-actions";
import {
  useBillingEntitlement,
  useCreateBillingPortalSession,
  useCreateCheckoutSession,
} from "../_hooks/use-billing";
import { CancelSubscriptionConfirm } from "./cancel-subscription-confirm";
import styles from "./billing-section.module.css";

const FOCUS_RING = {
  outlineWidth: 2,
  outlineColor: "$color",
  outlineStyle: "solid",
  outlineOffset: 2,
} as const;

const primaryBtn = (disabled: boolean): CSSProperties => ({
  alignSelf: "flex-start",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  backgroundColor: "var(--color)",
  color: "var(--background)",
  height: 40,
  padding: "0 18px",
  borderRadius: pekuloRadius.full,
  border: "none",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.45 : 1,
  fontSize: pekuloFontSizes.bodySm,
  fontWeight: 500,
});

const planOptionBtn = (selected: boolean, disabled: boolean): CSSProperties => ({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: 2,
  padding: "10px 14px",
  borderRadius: pekuloRadius.md,
  backgroundColor: selected ? "var(--backgroundElevated)" : "transparent",
  color: "var(--color)",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.45 : 1,
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: selected ? "var(--color)" : "var(--borderDefault)",
  textAlign: "left",
});

const WAIVER_CHECKBOX_ID = "billing-withdrawal-waiver";

export function BillingSection() {
  const t = useTranslations("settings.billing");
  const locale = useLocale();
  const { data: entitlement, isLoading, refetch } = useBillingEntitlement();
  const checkoutMutation = useCreateCheckoutSession();
  const portalMutation = useCreateBillingPortalSession();

  const [selectedPlan, setSelectedPlan] = useState<BillingCheckoutPlan>("founder");
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [errorCode, setErrorCode] = useState<BillingActionErrorCode | "GENERIC" | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [returnBanner, setReturnBanner] = useState<"success" | "cancel" | null>(null);
  const cancelTriggerRef = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const status = new URLSearchParams(window.location.search).get("billing");
    if (status === "success") {
      setReturnBanner("success");
      if (typeof refetch === "function") void refetch();
    } else if (status === "cancel") {
      setReturnBanner("cancel");
    }
  }, [refetch]);

  useEffect(() => {
    if (entitlement && entitlement.founderSpotsRemaining === 0 && selectedPlan === "founder") {
      setSelectedPlan("plus_annual");
    }
  }, [entitlement, selectedPlan]);

  const formatDate = (iso: string | null): string | null => {
    if (!iso) return null;
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(parsed);
  };

  const resolveErrorText = (code: BillingActionErrorCode | "GENERIC" | null): string | null => {
    if (!code) return null;
    switch (code) {
      case "FOUNDER_SOLD_OUT":
        return t("errorFounderSoldOut");
      case "SUBSCRIPTION_ALREADY_ACTIVE":
        return t("errorAlreadyActive");
      case "BILLING_NOT_CONFIGURED":
        return t("errorNotConfigured");
      case "SUBSCRIPTION_NOT_FOUND":
        return t("errorNoSubscription");
      default:
        return t("errorProvider");
    }
  };

  const handleCheckout = () => {
    if (!waiverAccepted || checkoutMutation.isPending) return;
    setErrorCode(null);
    trackFunnelEvent("checkout_started");
    checkoutMutation.mutate(
      { plan: selectedPlan, withdrawalWaiverAccepted: true },
      {
        onSuccess: (result) => {
          if (result.ok) {
            window.location.assign(result.url);
            return;
          }
          setErrorCode(result.code);
        },
        onError: () => {
          setErrorCode("GENERIC");
        },
      },
    );
  };

  const handleOpenPortal = () => {
    if (portalMutation.isPending) return;
    setErrorCode(null);
    portalMutation.mutate(undefined, {
      onSuccess: (result) => {
        if (result.ok) {
          window.location.assign(result.url);
          return;
        }
        setErrorCode(result.code);
      },
      onError: () => {
        setErrorCode("GENERIC");
      },
    });
  };

  const handleCancelOpenChange = (next: boolean) => {
    setCancelOpen(next);
    if (!next) {
      requestAnimationFrame(() => cancelTriggerRef.current?.focus());
    }
  };

  const planLabel = (plan: string): string => {
    switch (plan) {
      case "founder":
        return t("planFounder");
      case "plus_annual":
        return t("planPlusAnnual");
      case "plus_monthly":
        return t("planPlusMonthly");
      default:
        return t("planFree");
    }
  };

  const errorText = resolveErrorText(errorCode);
  const activeGrant = entitlement?.activeGrant ?? null;
  const isStripeSubscriber = Boolean(activeGrant && activeGrant.provider === "stripe");
  const founderSoldOut = (entitlement?.founderSpotsRemaining ?? 0) <= 0;
  const effectivePlan = entitlement?.effectivePlan ?? "free";
  const periodEndFormatted = formatDate(activeGrant?.currentPeriodEnd ?? null);
  const graceUntilFormatted = formatDate(activeGrant?.graceUntil ?? null);

  return (
    <View id="abonnement" width="100%" style={{ scrollMarginTop: 80 }}>
      <Section ariaLabel={t("title")} title={t("title")}>
        <View flexDirection="column" gap="$3">
          {returnBanner === "success" && (
            <Text role="status" color="$color" fontSize="$caption">
              {t("checkoutSuccessNotice")}
            </Text>
          )}
          {returnBanner === "cancel" && (
            <Text role="status" color="$colorSecondary" fontSize="$caption">
              {t("checkoutCancelNotice")}
            </Text>
          )}
          {cancelConfirmed && (
            <Text role="status" color="$color" fontSize="$caption">
              {t("cancelConfirmedNotice")}
            </Text>
          )}

          {isLoading && !entitlement ? (
            <Text color="$colorSecondary" fontSize="$caption">
              {t("loading")}
            </Text>
          ) : activeGrant ? (
            <View flexDirection="column">
              <View flexDirection="column" gap={2} paddingBottom="$3">
                <Text color="$color" fontSize="$bodySm" fontWeight="500">
                  {planLabel(effectivePlan)}
                </Text>
                {activeGrant.status === "past_due" && graceUntilFormatted ? (
                  <Text color="$danger" fontSize="$caption">
                    {t("statusPastDueGrace", { date: graceUntilFormatted })}
                  </Text>
                ) : activeGrant.cancelAtPeriodEnd && periodEndFormatted ? (
                  <Text color="$colorSecondary" fontSize="$caption">
                    {t("statusCancelScheduled", { date: periodEndFormatted })}
                  </Text>
                ) : periodEndFormatted ? (
                  <Text color="$colorSecondary" fontSize="$caption">
                    {t("statusActiveUntil", { date: periodEndFormatted })}
                  </Text>
                ) : (
                  <Text color="$colorSecondary" fontSize="$caption">
                    {t("statusActive")}
                  </Text>
                )}
              </View>

              {isStripeSubscriber && (
                <>
                  <PekuloSettingRow
                    label={t("portalLabel")}
                    sub={t("portalSub")}
                    action={
                      <View
                        render="button"
                        onPress={handleOpenPortal}
                        aria-label={t("portalLabel")}
                        cursor="pointer"
                        backgroundColor="transparent"
                        borderWidth={0}
                        padding={0}
                        style={{ minHeight: 24 }}
                        hoverStyle={{ opacity: 0.8 }}
                        pressStyle={{ opacity: 0.6 }}
                        focusVisibleStyle={FOCUS_RING}
                      >
                        <Text
                          display="flex"
                          flexDirection="row"
                          alignItems="center"
                          gap="$2"
                          color="$color"
                          fontSize="$caption"
                        >
                          <ExternalLink
                            size={14}
                            strokeWidth={2}
                            color="currentColor"
                            aria-hidden
                          />
                          {portalMutation.isPending ? t("portalLoading") : t("portalAction")}
                        </Text>
                      </View>
                    }
                  />

                  {!activeGrant.cancelAtPeriodEnd && (
                    <PekuloSettingRow
                      label={t("cancelLabel")}
                      sub={t("cancelSub")}
                      destructive
                      action={
                        <View
                          ref={cancelTriggerRef}
                          render="button"
                          onPress={() => setCancelOpen(true)}
                          aria-label={t("cancelLabel")}
                          cursor="pointer"
                          backgroundColor="transparent"
                          borderWidth={0}
                          padding={0}
                          style={{ minHeight: 24 }}
                          hoverStyle={{ opacity: 0.8 }}
                          pressStyle={{ opacity: 0.6 }}
                          focusVisibleStyle={FOCUS_RING}
                        >
                          <Text
                            display="flex"
                            flexDirection="row"
                            alignItems="center"
                            gap="$2"
                            color={"$danger" as never}
                            fontSize="$caption"
                          >
                            <XCircle size={14} strokeWidth={2} color="currentColor" aria-hidden />
                            {t("cancelAction")}
                          </Text>
                        </View>
                      }
                    />
                  )}
                </>
              )}

              <CancelSubscriptionConfirm
                open={cancelOpen}
                currentPeriodEnd={activeGrant.currentPeriodEnd}
                onOpenChange={handleCancelOpenChange}
                onCanceled={() => setCancelConfirmed(true)}
              />
            </View>
          ) : (
            <View flexDirection="column" gap="$3">
              <View flexDirection="column" gap={2}>
                <Text color="$color" fontSize="$bodySm" fontWeight="500">
                  {t("planFree")}
                </Text>
                <Text color="$colorSecondary" fontSize="$caption">
                  {t("freeSubtitle")}
                </Text>
              </View>

              <View flexDirection="row" flexWrap="wrap" gap="$2">
                <button
                  type="button"
                  className={`${styles.focusRing} font_body`}
                  style={planOptionBtn(selectedPlan === "founder", founderSoldOut)}
                  disabled={founderSoldOut}
                  aria-pressed={selectedPlan === "founder"}
                  onClick={() => setSelectedPlan("founder")}
                >
                  <Text color="$color" fontSize="$bodySm" fontWeight="500">
                    {t("planFounder")}
                  </Text>
                  <Text color="$colorSecondary" fontSize="$caption">
                    {founderSoldOut
                      ? t("founderSoldOutBadge")
                      : t("founderSpotsRemaining", {
                          remaining: entitlement?.founderSpotsRemaining ?? 0,
                          total: entitlement?.founderSpotsTotal ?? 100,
                        })}
                  </Text>
                </button>

                <button
                  type="button"
                  className={`${styles.focusRing} font_body`}
                  style={planOptionBtn(selectedPlan === "plus_annual", false)}
                  aria-pressed={selectedPlan === "plus_annual"}
                  onClick={() => setSelectedPlan("plus_annual")}
                >
                  <Text color="$color" fontSize="$bodySm" fontWeight="500">
                    {t("planPlusAnnual")}
                  </Text>
                  <Text color="$colorSecondary" fontSize="$caption">
                    {t("planPlusAnnualSub")}
                  </Text>
                </button>

                <button
                  type="button"
                  className={`${styles.focusRing} font_body`}
                  style={planOptionBtn(selectedPlan === "plus_monthly", false)}
                  aria-pressed={selectedPlan === "plus_monthly"}
                  onClick={() => setSelectedPlan("plus_monthly")}
                >
                  <Text color="$color" fontSize="$bodySm" fontWeight="500">
                    {t("planPlusMonthly")}
                  </Text>
                  <Text color="$colorSecondary" fontSize="$caption">
                    {t("planPlusMonthlySub")}
                  </Text>
                </button>
              </View>

              <label
                htmlFor={WAIVER_CHECKBOX_ID}
                className="font_body"
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 10,
                  cursor: "pointer",
                  color: "var(--colorSecondary)",
                  fontSize: pekuloFontSizes.caption,
                  lineHeight: 1.5,
                }}
              >
                <input
                  id={WAIVER_CHECKBOX_ID}
                  type="checkbox"
                  className={styles.checkbox}
                  checked={waiverAccepted}
                  onChange={(event) => setWaiverAccepted(event.target.checked)}
                />
                <span>
                  {t("waiverPrefix")}{" "}
                  <Link href="/cgv" className={styles.inlineLink}>
                    {t("waiverCgvLink")}
                  </Link>
                  .
                </span>
              </label>

              <button
                type="button"
                className={`${styles.focusRing} font_body`}
                style={primaryBtn(
                  !waiverAccepted ||
                    checkoutMutation.isPending ||
                    entitlement?.stripeConfigured === false,
                )}
                disabled={
                  !waiverAccepted ||
                  checkoutMutation.isPending ||
                  entitlement?.stripeConfigured === false
                }
                aria-busy={checkoutMutation.isPending}
                onClick={handleCheckout}
              >
                {checkoutMutation.isPending ? t("checkoutLoading") : t("checkoutAction")}
              </button>

              {entitlement?.stripeConfigured === false && (
                <Text color="$colorSecondary" fontSize="$caption">
                  {t("errorNotConfigured")}
                </Text>
              )}
            </View>
          )}

          {errorText && (
            <Text role="alert" color="$danger" fontSize="$caption">
              {errorText}
            </Text>
          )}
        </View>
      </Section>
    </View>
  );
}
