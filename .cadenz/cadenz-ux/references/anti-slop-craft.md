# Cadenz UX — Anti-Slop Craft & Visual Verification Playbook

## 1. Action Modes
Pick the mode matching the request (never turn a small polish into a full workshop):
- **`new-work`** — Greenfield screen or approved redesign: lock the 5-line Direction + root `DESIGN.md` (hybrid YAML frontmatter tokens `colors`, `typography`, `rounded`, `spacing`, `components` + concise Markdown rationale; seed from `.cadenz/templates/design.md`) before coding.
- **`operate`** — Dense SaaS app or dashboard: 240–280px sidebar, fluid content (capped ~1440–1600px), quiet neutral chrome, `tabular-nums`, asymmetric grid rhythm.
- **`polish`** — Existing screen with light/heavy visual slop: audit first, fix only what fails (never change a good screen just to make it different).
- **`distill`** — Strip clutter, badges, redundant borders, and decorative widgets.
- **`audit`** — Read-only review across web, mobile/iOS, RTL, and WCAG accessibility.

## 2. Mandatory 5-Line Product Direction (Before Writing UI Code)
Derive from the product itself, never from generic templates:
1. **Product** — What it does and for whom, in one plain sentence.
2. **Character** — 2–3 concrete adjectives (ban *"clean, modern, sleek, minimal, premium"*).
3. **World** — Natural material or domain world setting the neutral ramp tint and accent.
4. **Moments** — 1–2 focal elements carrying color/craft (a chart, rendered product object, or real preview) while chrome stays quiet.
5. **Signature** — Exactly one consistent product-specific detail (e.g., keycaps, live status dot, route line).

## 3. Nine Ordered Craft Passes
Apply in order across the screen:
1. **Spacing** — 4px rhythm scale (2px nudges only inside compact controls); equal things share equal size; zero off-grid values (`mt-[13px]`).
2. **Color** — One neutral ramp tinted toward the world, 3 text roles, 1 accent (`>= 4.5:1` contrast). Zero multi-hue surface gradients, gradient text (`bg-clip-text text-transparent`), colored glows, or decorative blobs.
3. **Icons** — One consistent line-icon set (e.g. Lucide, 16–18px, 1.5 stroke), zero raw emojis in chrome.
4. **Copy** — Specific product headlines, sentence case, zero exclamation marks in chrome, zero hype words (`supercharge`, `revolutionize`, `game-changing`), plausible domain data (never lorem ipsum).
5. **Type** — Weights 400–600 (no `font-extrabold`/`font-black`), hierarchy from size + color, `tabular-nums` for numbers, zero `uppercase tracking-widest` labels, zero negative tracking on small text.
6. **Layout** — Real app proportions, asymmetric visual balance, one primary + at most one secondary action in hero, clean responsive stacking on mobile.
7. **Details** — Nested radii (`inner = outer - padding`, min 4px), quiet hairline borders (6–10% opacity), one primary chart with clear hierarchy, explicit hover + `focus-visible` states.
8. **Visuals** — Show real product surfaces or crafted moments; never decorative filler orbs/grids.
9. **Motion** — Explicit property transitions (`transition-colors`, `transition-[transform,opacity]`); zero `transition-all`, zero decorative `animate-pulse`/`bounce`, zero animated layout properties.

## 4. Mechanical & Visual Verification Gate
1. Run deterministic lint:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs ui-lint <changed-ui-files>
   ```
2. Render at desktop and mobile viewports using the host's browser/Playwright tool (or `visual-companion` preview). Exercise loading, empty, error, long-text, keyboard focus, and RTL states where applicable.
3. **Template Test**: *"If you swapped the product name for another product's, would this screen still fit?"* If yes, push the Direction harder in copy, visual moment, and signature detail.
4. Attach a concise **Visual Verification Receipt** (viewports rendered, states tested, `ui-lint` issue count, and explicit note if browser runtime was unavailable).
