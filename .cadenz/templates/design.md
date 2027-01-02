---
version: alpha
name: "{{project_name}}"
description: "Product-specific visual system with machine-readable design tokens and concise craft rationale."
colors:
  primary: "#1d4ed8"
  on-primary: "#ffffff"
  canvas: "#fafaf9"
  surface-1: "#ffffff"
  surface-2: "#f4f4f2"
  hairline: "#e4e4e0"
  ink: "#18181b"
  ink-muted: "#52525b"
  semantic-success: "#15803d"
  semantic-danger: "#b91c1c"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 600
    lineHeight: 1.15
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: 4px
  md: 8px
  lg: 12px
  pill: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.md}"
---

## Product Direction

- **Product:** <!-- One plain sentence: what it does and for whom -->
- **Character:** <!-- 2–3 concrete adjectives -->
- **World:** <!-- Natural material or domain world setting neutral tint & accent -->
- **Moments:** <!-- 1–2 focal product moments carrying color -->
- **Signature:** <!-- One consistent product-specific detail -->

## Note on Font Substitutes

Use real, licensed or open web fonts with explicit system fallbacks (never reference proprietary unavailable brand typefaces).

## Do's and Don'ts

- **Do:** Keep chrome neutral, stay on the 4px spacing scale, use `tabular-nums` for aligned numbers, and verify with `node .cadenz/scripts/cadenz-rt.mjs ui-lint`.
- **Don't:** Introduce undeclared hardcoded hex colors, multi-hue surface gradients, `transition-all`, or decorative emojis.
