# Quick Spec: Unslop the advisory page (web)

**Date:** 2026-11-30
**Author:** Alex
**Type:** refactor (visual + copy polish, no behaviour change)
**Status:** done

## What

Strip the "AI-generated" tells from `/dashboard/advisory` (web) — visual chrome and FR/EN copy — while keeping the incumbent Pekulo design system, data contract and every AC of story 12-4 (disclaimer visible, provider/model/EU/no-train posture surfaced).

## Why

The page reads like a template: sparkles on the CTA and empty state, an icon on every block, uppercase tracked micro-badges, pills everywhere, a pompous title and legalese-heavy copy. For a private tool used by Alex, it erodes trust in the analysis itself. References: heydamir/unslop SKILL.md, Uizze ui-taste anti-slop + polish playbooks.

## Diagnosis (current → target)

| Slop tell (source)                                                                    | Where                                                                                                                                     | Fix                                                                                                                       |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Sparkles icon = AI house style                                                        | CTA button, empty state                                                                                                                   | Plain-text button; empty state uses a neutral icon (`FileText`) or none                                                   |
| Decorative icon on every block                                                        | `PieChart` on allocation, `Tag` on target, `ArrowRight` on instrument, `Cpu`/`ShieldCheck` in provider pills, `ShieldAlert` on disclaimer | Drop decorative icons; keep only the strengths/risks markers (they carry meaning) at one size + colour of their text role |
| Uppercase, tracked micro-labels                                                       | `.statLabel`, `.actionBadge`, `.disclaimerBadge`                                                                                          | Sentence case, weight 500, no letter-spacing                                                                              |
| Pills/badges for meta                                                                 | provider pills, priority pill, "Outil interne privé" badge                                                                                | Quiet inline text separated by `·`; priority as plain text, colour only for "high"                                        |
| 700 weights                                                                           | badges                                                                                                                                    | Max 600                                                                                                                   |
| Off-grid values (14/18/10/7/3 px)                                                     | paddings, radii                                                                                                                           | 4px grid; radius scale stated: tiles/cards 12, inner boxes 8, badges 6                                                    |
| Hover bg on non-interactive card                                                      | `.recommendationCard:hover`                                                                                                               | Remove (card is not clickable)                                                                                            |
| Title "Conseil patrimonial IA — Espace Privé", subtitle "strictement confidentielles" | i18n                                                                                                                                      | "Analyse patrimoniale" / one plain line saying what it is                                                                 |
| Title Case in labels ("Priorité Haute", "Points de vigilance & Risques")              | i18n                                                                                                                                      | Sentence case, shorter: "Points forts", "Risques", "Priorité haute"                                                       |
| Count in section title "(3)"                                                          | recommendations                                                                                                                           | Keep count but as quiet text, or drop                                                                                     |
| Legalese disclaimer (CIF/MIF II, "en aucun cas")                                      | i18n                                                                                                                                      | Keep the legal meaning + "not regulated investment advice" wording required by AC-1, shorter and plainer                  |
| Trailing periods on labels/captions                                                   | i18n                                                                                                                                      | Remove except multi-sentence paragraphs                                                                                   |

## Acceptance Criteria

- [ ] AC-1/AC-3 of story 12-4 still hold: disclaimer region visible with "not regulated investment advice" meaning; provider, model, EU hosting, no-train surfaced.
- [ ] Slop pre-flight counts = 0: Sparkles icons, uppercase+tracked labels, font-weight ≥ 700, decorative icons (non-semantic), hover effects on non-interactive cards.
- [ ] All spacing/radii in `advisory.module.css` on the 4px grid, radii from the stated scale (12 / 8 / 6).
- [ ] FR + EN copy rewritten: sentence case, no hype/redundant qualifiers, no trailing periods on labels; same i18n keys (no key removed that tests or other code use — or tests updated accordingly).
- [ ] Gain/loss and warning semantic colours preserved; single accent (button) unchanged.
- [ ] Loading/empty/error states still render; existing advisory tests green (updated where they assert old copy/icons).
- [ ] Visual pass on the tunnel (desktop + mobile width) with screenshots, light + dark.

## Files to Change

- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-view.tsx` — drop Sparkles/PieChart, simplify header & stats markup
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-recommendation-card.tsx` — drop Tag/ArrowRight, quiet priority/target meta
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-disclaimer.tsx` — remove icon + badge, plain notice
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory-provider-badge.tsx` — inline text meta line, no pills/icons
- `apps/web/src/app/(cap)/dashboard/advisory/_components/advisory.module.css` — grid, radii, weights, case, remove hover
- `apps/web/messages/fr.json`, `apps/web/messages/en.json` — `advisory.*` copy only
- Tests touched as needed: `advisory-view.test.tsx`, `advisory-subcomponents.test.tsx`, `page.test.tsx`

⚠️ Scope note: 7 source files (+ tests), above the quick-mode limit of 5. All are confined to one route folder + its i18n namespace, no new pattern, no new dependency — proposed to proceed in quick mode anyway.

## Test Plan

- RED: update component tests to assert the new copy and the absence of decorative icons / disclaimer badge; assert disclaimer + posture text still present (AC-1/AC-3).
- GREEN: implement; `bunx vitest run` in `apps/web` on the advisory folder.
- Visual: tunnel `pekulo-dev.trafijs.com/dashboard/advisory`, 1440px and 390px, light + dark, with a generated session.

## Result

**Outcome:** done, uncommitted on `feature/171-13-1-advisory-crypto-and-consent`.

- Components: Sparkles / PieChart / Tag / ArrowRight / Cpu / ShieldCheck / ShieldAlert removed; strengths/risks markers kept (semantic, 14px). Disclaimer = plain title + body (badge key `advisory.disclaimer.badge` dropped). Provider meta and card meta = one line of quiet text, `·` separators drawn by CSS (`span + span::before`) so a wrap never strands a lone dot. Card is an `<article>`, no hover. Section title no longer carries the count.
- CSS: shape lock 12 / 8 / 6, 4px grid, weights 500/600 only, no uppercase/tracking, no hover on non-interactive cards; the warning side-stripe tried mid-pass was removed (side-stripe on a rounded card is itself a slop tell).
- Copy FR/EN rewritten in sentence case, no trailing periods on labels; FR switched to "tu" to match the rest of the app. AC-1 meaning ("pas un conseil en investissement réglementé") and AC-3 posture (provider/model, EU, zero retention, no training) kept.
- Tests updated: `advisory-view.test.tsx`, `advisory-subcomponents.test.tsx`, `lib/i18n/__tests__/advisory-messages.test.ts` (new copy + no decorative `svg` in button / notice / meta / card). 27/27 green, `tsc` clean, oxlint 0.
- Visual pass via tunnel, real session: desktop (~1280) + mobile 375, dark theme. Light theme NOT verified (account theme is dark; class swap gives a mixed, invalid render).
- Out of scope, noticed: LLM output is English on a French UI; "Objectif Cap 200 000 € / 27,7 %" alongside a 2.68 M€ total reads inconsistently (snapshot data, not this change).
