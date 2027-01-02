"use client";

import { View, Text } from "tamagui";

export interface PekuloProjectionChartProps {
  years: number[];
  actual: number[];
  required: number[];
  /** Optional pessimistic band edge (same length as `years`). */
  pessimistic?: number[];
  /** Optional optimistic band edge (same length as `years`). */
  optimistic?: number[];
  /** Filled marker year value (where the user is now). */
  nowMarker?: { year: number; value: number };
  /** Outlined marker at horizon (the cap). */
  capMarker?: { year: number; value: number };
  /**
   * Story 8-2 i18n — accessible name for the chart. The consumer passes the
   * translated string; defaults to the FR source so the pure-UI package keeps
   * a sensible fallback without depending on next-intl.
   */
  ariaLabel?: string;
}

export function PekuloProjectionChart({
  years,
  actual,
  required,
  pessimistic,
  optimistic,
  nowMarker,
  capMarker,
  ariaLabel = "Projection par rapport au cap requis",
}: PekuloProjectionChartProps) {
  const width = 600;
  const height = 220;
  const padding = 12;
  const hasBand =
    years.length > 0 &&
    pessimistic != null &&
    optimistic != null &&
    pessimistic.length === years.length &&
    optimistic.length === years.length &&
    pessimistic.every(Number.isFinite) &&
    optimistic.every(Number.isFinite);
  // Include the markers in the Y domain — otherwise a now/cap value that sits
  // outside the [min,max] of the two series renders off-canvas (clipped above
  // or below the plot). Only fold the band series in when the band is valid.
  const all = [
    ...actual,
    ...required,
    ...(hasBand ? pessimistic! : []),
    ...(hasBand ? optimistic! : []),
    ...(nowMarker ? [nowMarker.value] : []),
    ...(capMarker ? [capMarker.value] : []),
  ].filter(Number.isFinite);
  const min = all.length > 0 ? Math.min(...all) : 0;
  const max = all.length > 0 ? Math.max(...all) : 1;
  const range = Math.max(max - min, 1);
  const xStep = (width - 2 * padding) / Math.max(years.length - 1, 1);
  const toX = (i: number) => padding + i * xStep;
  const toY = (v: number) => padding + (height - 2 * padding) * (1 - (v - min) / range);
  // Quantize path coordinates to 2 decimals so the SSR HTML and the client
  // render emit byte-identical `d` attributes (full-precision floats can
  // differ in the last digits across JS engines → React hydration warning).
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const toPath = (d: number[]) => {
    const segments: string[] = [];
    let hasStart = false;
    d.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      segments.push(`${hasStart ? "L" : "M"} ${round2(toX(i))} ${round2(toY(v))}`);
      hasStart = true;
    });
    return segments.join(" ");
  };
  const bandPath = hasBand
    ? [
        ...pessimistic!.map((v, i) => `${i === 0 ? "M" : "L"} ${round2(toX(i))} ${round2(toY(v))}`),
        ...[...optimistic!].reverse().map((v, ri) => {
          const i = optimistic!.length - 1 - ri;
          return `L ${round2(toX(i))} ${round2(toY(v))}`;
        }),
        "Z",
      ].join(" ")
    : undefined;
  const idxOf = (y: number) => Math.max(0, years.indexOf(y));
  return (
    // Story 8-2 — the chart FILLS its card on desktop (the bento cell has a
    // definite height) and is a fixed 220 px tall on the mobile auto-height
    // column. The SVG scales to its box (`height="100%"`, default `meet` keeps
    // the markers round) so a short cell scales the chart down instead of
    // letting the fixed-height plot bleed out the bottom of the card — the
    // overflow seen when the Hypothèse widget is sized to a single row.
    // `flexBasis: "auto"` keeps the fixed 220px height as the flex base size:
    // in a definite-height bento cell the chart still grows to fill (`flexGrow:
    // 1`, shrinkable via `minHeight: 0`), while in an auto-height card it keeps
    // its intrinsic 220px instead of collapsing to 0px on desktop.
    <View flexDirection="column" $lg={{ flexGrow: 1, flexBasis: "auto", minHeight: 0 }}>
      <View height={height} $lg={{ flexGrow: 1, flexBasis: "auto", minHeight: 0 }}>
        <svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={ariaLabel}
          style={{ display: "block" }}
        >
          {bandPath && <path d={bandPath} fill="var(--chartProjection)" stroke="none" />}
          <path
            d={toPath(required)}
            stroke="var(--chartPlan)"
            strokeWidth={2}
            strokeDasharray="4 4"
            fill="none"
          />
          <path d={toPath(actual)} stroke="var(--chartActual)" strokeWidth={2} fill="none" />
          {nowMarker && Number.isFinite(nowMarker.value) && (
            <circle
              cx={round2(toX(idxOf(nowMarker.year)))}
              cy={round2(toY(nowMarker.value))}
              r={5}
              fill="var(--chartActual)"
            />
          )}
          {capMarker && Number.isFinite(capMarker.value) && (
            <circle
              cx={round2(toX(idxOf(capMarker.year)))}
              cy={round2(toY(capMarker.value))}
              r={5}
              fill="none"
              stroke="var(--chartActual)"
              strokeWidth={2}
            />
          )}
        </svg>
      </View>
      <View flexDirection="row" justifyContent="space-between" marginTop="$1">
        <Text color="$colorTertiary" fontSize="$11" fontVariant={["tabular-nums"]}>
          {years[0] ?? ""}
        </Text>
        <Text color="$colorTertiary" fontSize="$11" fontVariant={["tabular-nums"]}>
          {years[years.length - 1] ?? ""}
        </Text>
      </View>
    </View>
  );
}
