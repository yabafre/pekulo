"use client";

import { View, Text } from "@pekulo/ui/client";
import type { Holding } from "@pekulo/validators";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

const nativePriceFormatters = new Map<Holding["currency"], Intl.NumberFormat>();
function formatNativePrice(amount: number, currency: Holding["currency"]): string {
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

function signed(amount: number): string {
  return `${amount >= 0 ? "+" : ""}${eur0.format(amount)}`;
}

export interface HoldingRowProps {
  holding: Holding;
  accountLabel: string | null;
  marketValueEur: number;
  unrealisedPnlEur: number;
  unrealisedPnlPct: number;
  /** Optional kebab menu (passed in by parent — keeps the row free of dialog state). */
  trailing?: React.ReactNode;
}

export function HoldingRow({
  holding,
  accountLabel,
  marketValueEur,
  unrealisedPnlEur,
  unrealisedPnlPct,
  trailing,
}: HoldingRowProps) {
  const isGain = unrealisedPnlEur >= 0;
  return (
    <View flexDirection="row" alignItems="center" gap="$3" paddingVertical="$3">
      <View flex={1} flexDirection="column" minWidth={0}>
        <View flexDirection="row" alignItems="baseline" gap="$2">
          <Text color="$color" fontSize="$bodySm" fontWeight="500" numberOfLines={1}>
            {holding.ticker ?? holding.label}
          </Text>
          <Text color="$colorTertiary" fontSize="$11" textTransform="uppercase" letterSpacing={1}>
            {holding.kind}
          </Text>
        </View>
        <Text
          color="$colorTertiary"
          fontSize="$caption"
          fontVariant={["tabular-nums"]}
          numberOfLines={1}
        >
          {holding.label} · {accountLabel ?? "—"}
        </Text>
        <Text
          display="none"
          $lg={{ display: "flex" }}
          color="$colorTertiary"
          fontSize="$caption"
          fontVariant={["tabular-nums"]}
        >
          {holding.quantity} × {formatNativePrice(holding.lastPrice, holding.currency)}
        </Text>
      </View>
      <View flexDirection="column" alignItems="flex-end" flexShrink={0}>
        <Text color="$color" fontSize="$bodySm" fontWeight="500" fontVariant={["tabular-nums"]}>
          {eur0.format(marketValueEur)}
        </Text>
        <Text
          color={isGain ? "$accent" : "$danger"}
          fontSize="$caption"
          fontVariant={["tabular-nums"]}
        >
          {signed(unrealisedPnlEur)} ({(unrealisedPnlPct * 100).toFixed(2)} %)
        </Text>
      </View>
      {trailing}
    </View>
  );
}
