---
paths:
  - "**/*.tsx"
  - "**/*.jsx"
  - "**/*.css"
  - "**/*.vue"
  - "**/*.svelte"
  - "**/*.html"
---

# Cadenz UI Anti-Slop & Craft Rules

- Respect `DESIGN.md` and `docs/ux/design-spec.md` when present; derive new designs from the product direction (never generic templates).
- **Spacing**: stay on the 4px rhythm scale (2px nudges only inside compact controls); no arbitrary off-grid values like `mt-[13px]`.
- **Color**: one neutral ramp tinted toward the product world, 3 text roles, 1 accent (>= 4.5:1 contrast). No multi-hue surface gradients, gradient text (`bg-clip-text text-transparent`), colored glows, or decorative blobs.
- **Icons & Copy**: one consistent line-icon set (no raw UI emojis); plain product copy (no hype words, no exclamation marks in chrome, sentence case — no `uppercase tracking-widest` labels).
- **Type & Numbers**: weights 400–600 (no `font-extrabold`/`font-black`), `tabular-nums` for aligned figures.
- **Motion & A11y**: never use `transition-all` or decorative `animate-pulse`; animate explicit properties (`transition-colors`, `opacity`, `transform`). Always provide `alt` on `<img>` and visible `focus-visible` rings.
- Run `node .cadenz/scripts/cadenz-rt.mjs ui-lint <paths>` before finishing UI changes.
