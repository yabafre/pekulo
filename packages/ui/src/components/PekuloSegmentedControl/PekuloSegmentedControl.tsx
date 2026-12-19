"use client";

import { useRef, type ComponentType, type KeyboardEvent } from "react";
import { Text, View, styled } from "tamagui";

type LucideIcon = ComponentType<{ size?: number; color?: string }>;

export interface PekuloSegmentedOption<T extends string> {
  value: T;
  label: string;
  icon: LucideIcon;
}

export interface PekuloSegmentedControlProps<T extends string> {
  value: T;
  onChange: (v: T) => void;
  options: PekuloSegmentedOption<T>[];
  ariaLabel: string;
}

// Track geometry — kept in sync between the pill and the segments. The track
// has `padding: PAD` and the segments sit flush (no gap), so each segment is
// `(100% - 2*PAD) / n` wide and the pill of the SAME width slides by whole
// segment widths.
const PAD = 4; // $1

const Segment = styled(View, {
  name: "PekuloSegmented",
  render: "button",
  role: "radio",
  // Above the absolutely-positioned pill (positioned siblings paint over the
  // earlier-in-source pill), so the icon + label stay readable.
  position: "relative",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  flex: 1,
  minWidth: 0,
  minHeight: 36,
  paddingHorizontal: "$3",
  borderRadius: "$md",
  cursor: "pointer",
  backgroundColor: "transparent",
  focusVisibleStyle: {
    outlineColor: "$borderFocus",
    outlineStyle: "solid",
    outlineWidth: 2,
  },
});

export function PekuloSegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
}: PekuloSegmentedControlProps<T>) {
  const n = options.length;
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  if (n === 0) return null;
  const handleKeyDown = (index: number) => (event: KeyboardEvent<HTMLElement>) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % n;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + n) % n;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = n - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextOption = options[nextIndex];
    if (!nextOption) return;
    onChange(nextOption.value);
    buttonRefs.current[nextIndex]?.focus();
  };
  return (
    <View
      role="radiogroup"
      aria-label={ariaLabel}
      position="relative"
      flexDirection="row"
      padding={PAD}
      backgroundColor="$backgroundMuted"
      borderRadius="$lg"
    >
      {/* Sliding highlight. A single persistent element whose `transform`
          changes — so the move is a reliable CSS transition (the per-segment
          background toggle did NOT animate). translateX is in units of the
          pill's own width, so step i = i * 100%. Decorative (aria-hidden) and
          click-through (pointerEvents none). prefers-reduced-motion collapses
          the transition to instant via reset.css. */}
      <View
        aria-hidden
        pointerEvents="none"
        position="absolute"
        top={PAD}
        bottom={PAD}
        left={PAD}
        width={`calc((100% - ${2 * PAD}px) / ${n})`}
        backgroundColor="$backgroundElevated"
        borderRadius="$md"
        style={{
          transform: `translateX(calc(${activeIndex} * 100%))`,
          transition: "transform 220ms ease",
        }}
      />
      {options.map((opt, index) => {
        const Icon = opt.icon;
        const active = value === opt.value;
        const colorToken = (active ? "$color" : "$colorSecondary") as never;
        // Web switches theme via data-theme CSS variables while Tamagui's JS
        // theme stays pinned to pekulo-dark; use CSS vars so icons stay legible
        // in both light and dark modes.
        const iconColor = active ? "var(--color)" : "var(--colorSecondary)";
        return (
          <Segment
            key={opt.value}
            ref={(el: unknown) => {
              buttonRefs.current[index] = el as HTMLButtonElement | null;
            }}
            onPress={() => onChange(opt.value)}
            onKeyDown={handleKeyDown(index)}
            aria-checked={active}
            tabIndex={index === activeIndex ? 0 : -1}
          >
            <Icon size={14} color={iconColor} />
            <Text
              color={colorToken}
              fontSize="$caption"
              fontWeight="500"
              whiteSpace="nowrap"
              numberOfLines={1}
            >
              {opt.label}
            </Text>
          </Segment>
        );
      })}
    </View>
  );
}
