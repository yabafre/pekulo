---
step: 7
reads:
  - ".cadenz/skills/cadenz-skills/checklist-ux.md"
  - ".cadenz/cadenz-ux/scripts/validate-ux.sh"
  - ".cadenz/scripts/lint-placeholders.sh"
writes:
  - "docs/ux/design-spec.md"
  - "docs/ux/screen-inventory.md"
  - "docs/ux/components.md"
  - "docs/ux/flows.md"
  - "state.yaml#pipeline.phases.ux"
  - "mcp/cadenz_state.advance"
  - "subagent/spec-reviewer"
mutates_state: true
---

# Step 7: Write UX Spec, Lint, Review, Validate, Update State, Completion Gate

## MANDATORY EXECUTION RULES (READ FIRST):

- 🛑 The preview app stays at `docs/ux-preview/` — it's the live source of truth
- 🛑 Spec-reviewer dispatched AFTER the 4 spec files are written and self-review passes; HALT on persistent NACK
- 🛑 BEFORE declaring complete, Read `.cadenz/skills/cadenz-skills/checklist-ux.md` fresh
- 🚫 Do NOT auto-chain `cadenz-arch` or `cadenz-epics` — the user decides

## YOUR TASK

Write the 4-file UX spec, run placeholder lint + inline self-review + spec-reviewer, run `validate-ux.sh`, update state.yaml, walk the completion gate.

## OUTPUT — 4 FILES

```bash
mkdir -p docs/ux
```

1. **`docs/ux/design-spec.md`** — design tokens (colors, typo, spacing, radius), UI library + version, screen inventory with routes, component tree with props, layout specifications, responsive breakpoints.
2. **`docs/ux/screen-inventory.md`** — all screens with FR mapping (PRD FR IDs verbatim).
3. **`docs/ux/components.md`** — component catalog from the preview app.
4. **`docs/ux/flows.md`** — navigation flow diagrams.

The preview app at `docs/ux-preview/` IS the source of truth for downstream skills. Use React Grab to inspect it rather than static screenshots.

## INLINE SELF-REVIEW (after the 4 spec files are written)

1. **Placeholder lint** — loop over `docs/ux/`:
   ```bash
   for f in docs/ux/*.md; do
     bash .cadenz/scripts/lint-placeholders.sh "$f" || exit 1
   done
   ```
   Every file must exit 0; abort on first failure and present output.
2. **Screen/flow consistency** — every screen referenced by a flow exists; every flow only references existing screens.
3. **Component inventory complete** — every component used in a screen mock appears in components inventory with props and states.
4. **Accessibility check** — focus order matches visual order; icon buttons have `aria-label`; semantic tokens (not hardcoded) used; touch targets ≥44×44pt.
5. **Viewport assumptions explicit** — spec names breakpoints supported (e.g. 375 / 768 / 1440) and what changes per breakpoint.

If issues, fix inline. No re-review.

## SPEC-REVIEWER DISPATCH

Use the `Agent` tool (`subagent_type: "general-purpose"`) with this verbatim prompt (substitute `[ARTEFACT_FILE_PATH]` with `docs/ux/design-spec.md` and mention the sibling files in `docs/ux/`):

```
You are a spec document reviewer. Verify this UX spec is complete and ready for planning.

**Spec to review:** [ARTEFACT_FILE_PATH]

## What to Check

| Category | What to Look For |
|----------|------------------|
| Completeness | TODOs, placeholders, missing screens referenced by flows, missing component entries |
| Consistency | Screen/flow mismatches, components in mocks but absent from inventory |
| Clarity | Screens whose purpose can't be inferred from the spec alone |
| Accessibility | Focus order gaps, missing aria-labels, hardcoded colors instead of semantic tokens |
| YAGNI | Screens or components no flow or FR requires |

Approve unless serious gaps would lead to a flawed implementation.

## Output Format

## Spec Review

**Status:** Approved | Issues Found

**Issues (if any):**
- [Section X]: [specific issue]

**Recommendations (advisory):** ...
```

When the reviewer returns:

- **Approved** → proceed to `validate-ux.sh` below.
- **Issues Found** → fix flagged issues inline (or `[O]verride` with reason), then re-dispatch ONCE. If second pass still flags, HALT and present to user.

## SELF-REVIEW CHECKLIST

Each `[ ]` must flip to `[x]` or HALT.

- [ ] **Placeholder lint** — all `ux/*.md` files exit 0.
- [ ] **Design tokens declared** — colour, typography, spacing scales explicitly listed.
- [ ] **Screen → flow** — every screen has at least one flow that references it.
- [ ] **Component inventory complete** — every component used in a screen mock appears in inventory.
- [ ] **PRD FR coverage** — every PRD FR with a UI surface has at least one mocked screen.
- [ ] **No lorem ipsum** — every mock uses real or realistic content drawn from the PRD.
- [ ] **Spec-reviewer dispatched** — Approved (or `[O]verride` recorded).

## VALIDATION

```bash
bash .cadenz/cadenz-ux/scripts/validate-ux.sh docs/ux
```

If validation fails: fix missing files or content and re-validate.

## STATE UPDATE

**Prefer MCP**: `cadenz_state.advance(phase: "ux", status: "done")`.

**Fallback**: edit `docs/state.yaml` (preview path and design-system details live in `docs/ux/design-spec.md`, not in `state.yaml`, per schema v4):

```yaml
pipeline:
  current_phase: "ux"
  phases:
    ux:
      status: "done"
      output: "docs/ux/"
```

## NEXT-STEP MESSAGE

> UX design is ready. Run `cadenz-arch` to design the architecture (or `cadenz-epics` if architecture has already been done).

The next phase reads `docs/ux/` (all 4 spec files) and inspects the live preview app via React Grab to enrich stories with component / screen / token references.

**Do NOT auto-chain.**

## COMPLETION GATE

1. Read `.cadenz/skills/cadenz-skills/checklist-ux.md` fresh.
2. Walk every item; flip each to `[x]` only when satisfied.
3. If any item is unchecked, return to the relevant step.

## SUCCESS METRICS

✅ 4 spec files written and pass `validate-ux.sh`.
✅ Preview app at `docs/ux-preview/` left intact.
✅ State advanced to `done`.
✅ Checklist Read fresh; every item `[x]`.

## FAILURE MODES

❌ Deleting the preview app — downstream loses React Grab inspection capability.
❌ Skipping `validate-ux.sh` — `cadenz-epics` cannot consume malformed UX spec.
❌ Auto-chaining — bypasses user gate.

## DONE

Once every checklist item is `[x]`, the skill is complete.
