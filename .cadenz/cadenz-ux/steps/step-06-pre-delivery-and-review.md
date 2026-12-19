---
step: 6
reads:
  - ".cadenz/cadenz-ux/references/ux-patterns.md"
  - "docs/ux-preview/**"
  - "mcp/react-grab.get_element_context"
writes:
  - "docs/ux-preview/**"
mutates_state: false
---

# Step 6: F4 Pre-Delivery Checklist + F5 User Review

## MANDATORY EXECUTION RULES (READ FIRST):

- ✋ HALT for the user's `[C]` on the A/C menu — do NOT proceed without it
- 🚫 NEVER write the UX spec before user `[C]`

## YOUR TASK

Run the pre-delivery checklist and iterate user review on the live preview app until `[C]`. (Spec file writing, placeholder linting, inline self-review, and spec-reviewer dispatch run in step 07 once the 4 spec files exist on disk.)

## F4 — PRE-DELIVERY CHECKLIST

Read the full Pre-Delivery Checklist from `.cadenz/cadenz-ux/references/ux-patterns.md`.

Run through ALL checks BEFORE presenting to the user:

- **Visual Quality** — SVG icons, consistent family, no press jitter, semantic tokens, brand assets.
- **Interaction** — press feedback, touch targets, micro-interaction timing, disabled states, focus order.
- **Light/Dark Mode** — contrast ratios in both, dividers visible, scrim legibility.
- **Layout** — safe areas, fixed bars, tested 3 devices, spacing rhythm, text readability.
- **Accessibility** — labels, hints, errors, color independence, reduced motion, ARIA.
- **Anti-Slop Lint** — run `node .cadenz/scripts/cadenz-rt.mjs ui-lint <preview-src>` and resolve every `HIGH`/`MEDIUM` finding; pass the Template Test from `.cadenz/cadenz-ux/references/anti-slop-craft.md`.

If any check fails: fix before showing to user.

## F5 — USER REVIEW CYCLE (load-bearing)

1. Run `npm run dev` and give the user the local URL.
2. **Visual inspection** — inspect rendered screens at desktop + mobile viewports using the available browser tool (Playwright, browser preview, or optional DOM inspector MCP if configured) to verify layout, tokens, spacing, and interactive states.
3. Present pre-delivery checklist results.
4. Ask: _"Review each screen. What needs to change?"_
5. Categories of feedback: Layout / Content / Style / Flow / Components / Dark mode.
6. Iterate until user picks `[C]` on the menu below.
7. Each iteration: apply feedback → React Grab to inspect changed elements → run checklist again → present → redisplay menu.

After running the checklist + initial walkthrough, present the A/C menu:

```
UX prototype ready for sign-off. Choose your next move:
[A] Advanced elicitation — invoke cadenz-elicit on the prototype
    (Feynman test for clarity; Devil's Advocate on flows; Hindsight: "if a real
    user breaks this in 30 days, what did we miss?")
[C] Continue — accept the prototype, write the UX spec, update state.yaml
[Other] Direct feedback — describe layout / content / style / flow / component /
        dark-mode change; I apply it, re-run the checklist, redisplay
```

⏸ **HALT — wait for `[C]`. Do NOT write the UX spec or update state before `[C]`.**

`TaskUpdate: "F — Fill: user review" → completed` once `[C]` is selected.

## NEXT STEP

Load `.cadenz/cadenz-ux/steps/step-07-write-and-completion.md`.
