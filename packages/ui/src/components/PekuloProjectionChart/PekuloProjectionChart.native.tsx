// packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.native.tsx
// Native hypothesis projection vs cap-required SVG chart using react-native-svg + useTheme().

import Svg, { Circle, Path } from "react-native-svg";
import { Text, View, useTheme } from "tamagui";

export interface PekuloProjectionChartProps {
  years: number[];
  actual: number[];
  required: number[];
  /** Optional pessimistic band edge (same length as `years`). */
  pessimistic?: number[];
  /** Optional optimistic band edge (same length as `years`). */
  optimistic?: number[];
  nowMarker?: { year: number; value: number };
  capMarker?: { year: number; value: number };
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
  const theme = useTheme();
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
  const toPath = (d: number[]) => {
    const segments: string[] = [];
    let hasStart = false;
    d.forEach((v, i) => {
      if (!Number.isFinite(v)) return;
      segments.push(`${hasStart ? "L" : "M"} ${toX(i)} ${toY(v)}`);
      hasStart = true;
    });
    return segments.join(" ");
  };
  const bandPath = hasBand
    ? [
        ...pessimistic!.map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(v)}`),
        ...[...optimistic!].reverse().map((v, ri) => {
          const i = optimistic!.length - 1 - ri;
          return `L ${toX(i)} ${toY(v)}`;
        }),
        "Z",
      ].join(" ")
    : undefined;
  const idxOf = (y: number) => Math.max(0, years.indexOf(y));

  return (
    <View flexDirection="column">
      <View height={height} accessibilityRole="image" accessibilityLabel={ariaLabel}>
        <Svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`}>
          {bandPath && <Path d={bandPath} fill={theme.chartProjection.val} stroke="none" />}
          <Path
            d={toPath(required)}
            stroke={theme.chartPlan.val}
            strokeWidth={2}
            strokeDasharray={[4, 4]}
            fill="none"
          />
          <Path d={toPath(actual)} stroke={theme.chartActual.val} strokeWidth={2} fill="none" />
          {nowMarker && Number.isFinite(nowMarker.value) && (
            <Circle
              cx={toX(idxOf(nowMarker.year))}
              cy={toY(nowMarker.value)}
              r={5}
              fill={theme.chartActual.val}
            />
          )}
          {capMarker && Number.isFinite(capMarker.value) && (
            <Circle
              cx={toX(idxOf(capMarker.year))}
              cy={toY(capMarker.value)}
              r={5}
              fill="none"
              stroke={theme.chartActual.val}
              strokeWidth={2}
            />
          )}
        </Svg>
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
