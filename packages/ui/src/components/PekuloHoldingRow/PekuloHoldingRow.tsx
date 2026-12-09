"use client";

import { Text, View } from "tamagui";
import type { HoldingCardItem, HoldingCurrency, HoldingKind } from "@pekulo/types";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});
const nativePriceFormatters = new Map<HoldingCurrency, Intl.NumberFormat>();
function formatNativePrice(amount: number, currency: HoldingCurrency = "EUR"): string {
  let fmt = nativePriceFormatters.get(currency);
  if (!fmt) {
    fmt = new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    });
    nativePriceFormatters.set(currency, fmt);
  }
  return fmt.format(amount);
}
const KIND_LABEL: Record<HoldingKind, string> = {
  etf: "ETF",
  action: "Action",
  crypto: "Crypto",
  autre: "Autre",
};

export interface PekuloHoldingRowProps {
  holding: HoldingCardItem;
  /** Localised kind label (defaults to the French label). */
  kindLabel?: string;
}

export function PekuloHoldingRow({ holding, kindLabel }: PekuloHoldingRowProps) {
  const sign = holding.pnlEur >= 0 ? "+" : "−";
  const tone = holding.pnlEur >= 0 ? "$success" : "$danger";
  const pctSign = holding.pnlPct >= 0 ? "+" : "−";
  return (
    <View
      flexDirection="row"
      alignItems="flex-start"
      justifyContent="space-between"
      paddingVertical="$3"
      gap="$3"
    >
      <View flex={1}>
        <View flexDirection="row" alignItems="baseline" gap={6}>
          <Text color="$color" fontSize="$bodySm" fontWeight="600">
            {holding.ticker}
          </Text>
          <Text color="$colorTertiary" fontSize="$11" fontWeight="500">
            {(kindLabel ?? KIND_LABEL[holding.kind]).toUpperCase()}
          </Text>
        </View>
        <Text color="$colorTertiary" fontSize="$xs">
          {holding.label} · {holding.account}
        </Text>
        <Text color="$colorTertiary" fontSize="$11" display="none" $lg={{ display: "flex" }}>
          {holding.quantity} × {formatNativePrice(holding.pricePerUnit, holding.currency ?? "EUR")}
        </Text>
      </View>
      <View alignItems="flex-end">
        <Text color="$color" fontSize="$bodySm" fontWeight="500">
          {eur0.format(holding.marketValueEur)}
        </Text>
        <Text color={tone as never} fontSize="$xs">
          {sign}
          {eur0.format(Math.abs(holding.pnlEur))} ({pctSign}
          {Math.abs(holding.pnlPct).toFixed(1)}%)
        </Text>
      </View>
    </View>
  );
}
