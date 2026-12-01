# Quick Spec: Advisory page as a memo, not a dashboard

**Date:** 2026-11-30
**Author:** Alex
**Type:** refactor (layout + hierarchy; no data/API change)
**Status:** done

## What

Restructure `/dashboard/advisory` (web) from a stack of section cards into one calm reading column: a short memo that leads with the suggested moves. Follows `2026-11-30-advisory-page-unslop.md`, which only polished surfaces and left the template structure in place.

## Why

Alex still reads the page as AI slop after the polish pass. The structure itself is the tell (ui-taste `craft.md` "habitual design"; unslop `signs.md` layout signs):

- every block wrapped in an identical rounded card (Synthèse, Points forts, Risques, Allocation, Arbitrages), cards nested in cards;
- big-number / small-label stat-tile row (4 tiles) used as a hero — and it duplicates the Cap page, which already owns these figures;
- two equal columns for strengths / risks;
- the content is LLM prose: a reading task, laid out like a KPI dashboard.

## Direction contract

- **Authority:** preserve — Pekulo's monochrome world (black ground, white type, large tabular numbers, Geist, gain/loss/warning semantic colours, white pill primary button as on the Cap page). Structure is replaced.
- **Purpose:** read. The reader's question: "what should I do, and why?"
- **Thesis:** a dated private memo. One reading column (~68ch, left-aligned in the content area), grouped by spacing and hairlines, zero section cards. Avoids: card grid + KPI tiles.
- **Order:** title + date + relaunch button → one-line notice (AC-1) → Synthèse (overview paragraph) → **Arbitrages proposés** (lead content) → Points forts / Risques (stacked plain lists) → Allocation (paragraph) → footer: full disclaimer + provider/model/posture (AC-3).
- **Figures:** the 4 tiles become one quiet inline line under Synthèse (`Patrimoine 2 685 348 € · Investissable 55 348 € · Plus-values +18 479 €`), tabular, no boxes. Cap target/gap dropped here (owned by the Cap page).
- **Arbitrages:** numbered list sorted by priority (high → low), hairline-separated rows, no card. Row = `01` number · action word in its semantic colour (text only, no pill) · title (16/600); meta line `Cible : cash · Priorité haute`; rationale; instrument as an indented line `BTC-USD  IE00…  — rationale`, no box.
- **Points forts / Risques:** two short headed lists, stacked, small semantic marker (existing icons at 14px) — no columns, no cards.
- **Notice:** AC-1 needs it prominent → one short line under the title in secondary text with the warning dot; full legal body in the footer.
- **Target image:** no authorised image-generation tool in this session → no generated target; built from this contract and the Cap page as identity anchor. No 1:1 claim.

## Acceptance Criteria

- [ ] No `Section` card wrappers and no stat tiles on the loaded page; content is a single column ≤ 72ch.
- [ ] Arbitrages appear before strengths/risks and are sorted high → medium → low priority, numbered.
- [ ] AC-1 (notice visible above the fold) and AC-3 (provider, model, EU, no-train visible) still hold.
- [ ] Loading skeleton matches the new single-column shape; empty and error states unchanged in behaviour.
- [ ] Tests updated/green; tsc + oxlint clean.
- [ ] Visual pass via tunnel (stale-chunk refetch first), desktop + 375px, dark; light unverified unless account theme switched.

## Files to Change

- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx` — new order, drop Section/tiles, sort recs
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-recommendation-card.tsx` — row instead of card
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-disclaimer.tsx` — short line + footer variant
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-provider-badge.tsx` — moves to footer
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory.module.css`
- `apps/web/messages/fr.json`, `en.json` — notice short line, figures line labels
- tests in the same folder

## Test Plan

- RED: recommendations rendered in priority order with numbers; no stat tiles; notice short line present; footer holds posture.
- GREEN + visual pass as above.

## Result

**Outcome:** done, uncommitted.

- `advisory-view.tsx`: one `<article>` memo — header (title, "Analyse du {date}", relaunch), one-line notice, then native `<section>`/`<h2>` blocks in order Synthèse → Arbitrages proposés → Points forts → Risques → Allocation. No DS `Section` cards on the loaded page (kept only around empty/error states), no stat tiles. Recommendations stably sorted high → medium → low, rendered in an `<ol>`.
- `advisory-recommendation-card.tsx`: hairline-separated row, `01` number, action word in its semantic colour (no pill), meta line, rationale, instrument as an indented hairline note.
- `advisory-disclaimer.tsx`: `compact` one-line notice (warning dot) at the top; full legal text in the footer.
- Deviation from the contract, decided at the visual pass: the key figures are not an inline line under Synthèse but a label/value `<dl>` in the `<footer>`, which becomes a sticky right margin column (240px) at ≥1200px with the AI posture and legal note — at 1440 the single 720px column left half the screen empty. Below 1200px the footer stacks at the end of the memo.
- `loading.tsx` + in-view skeleton: single-column shape.
- i18n: `subtitle` replaced by `generatedOn`; unused `stats.compass*`, `financialPortfolio`, `cashAndInvestments`, `recommendations.instrument/rationale` removed (FR + EN).
- Tests: 2 new view tests (memo structure: h2 sections, no tiles, footer holds legal + posture; priority order + numbering + moves before strengths). 29/29 green with i18n suite, tsc clean, oxlint 0, oxfmt applied.
- Visual pass via tunnel after forced chunk refetch: 1440×900 (rail sticky while scrolling), ~800px, 375px (no horizontal overflow), dark theme. Light theme not verified. No generated target image (no image tool) — no 1:1 claim.

### Audit pass (ui-taste `audit.md` + `craft.md`, unslop `signs.md`)

Measured on the rendered page (1440×900, dark), then fixed:

| Finding                                                               | Source rule                                                                             | Fix                                                                                                                                                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5 text hues: action words green / amber / blue / red + icons coloured | anti-slop "one accent", unslop "icons take their text colour", "everything highlighted" | Action words neutral; strengths/risks icons replaced by a neutral 4px dot. Colour left only where it means something: amber (notice dot, high priority), green/red (gain figure) |
| 7 font sizes (28/18/17/15/14/13/12)                                   | unslop "a few sizes"                                                                    | 4 sizes: 28 / 17 / 15 / 13                                                                                                                                                       |
| Section titles as loud as the content (18/600)                        | craft "hierarchy"                                                                       | Section labels quiet (13/500, tertiary) so the moves and prose lead                                                                                                              |
| Reading measure ~88ch at 720px                                        | craft "65–75ch"                                                                         | Column 640px (~75ch)                                                                                                                                                             |
| Relaunch (paid LLM call) was the most prominent element               | unslop "one primary action", craft "primary task reads first"                           | `outline` button once an analysis exists; `default` only in the empty state                                                                                                      |
| Model id broke the 240px rail awkwardly                               | craft "layout"                                                                          | `overflow-wrap: anywhere`                                                                                                                                                        |

Checks that passed as-is: contrast ≥ 5.3:1 for every text role (tertiary 5.32, secondary 8.13, primary 17.9); weights 400/500/600 only; one radius (12, DS button); focus ring provided by `PekuloButton` (`:focus-visible` 2px outline); landmarks header/aside/footer present.

Not covered: light theme, keyboard focus walk (only one focusable on the page; ring is DS-owned, not re-captured), Uizze reference research and generated target (no Uizze MCP / image tool in this session).

Visual evidence receipt (integrity check passed, `verify-visual-evidence.mjs`, 11 files): `/private/tmp/claude-501/-Users-fredyaba-Documents-Saas-projects-pekulo/ee0d07fe-7656-4aed-8c81-7f23a87228c3/scratchpad/advisory-evidence/visual-evidence.json` (scratchpad, not committed).
