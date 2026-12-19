---
step: 9
reads: []
writes:
  - "docs/architecture.md"
  - "state.yaml#pipeline.phases.architecture"
mutates_state: true
---

# Step 9: Finalisation (state structured fields, NOT regeneration)

## MANDATORY EXECUTION RULES (READ FIRST):

- 🛑 `architecture.md` is already populated by per-gate appends; this step is FINALISATION
- 🛑 Do NOT regenerate `architecture.md` — fill any incomplete section in place
- 🚫 NEVER blow away `councils_dispatched` / `adrs` lists — they're append-only across the run

## CONTEXT BOUNDARIES

- All 5 phases validated and written.
- Self-review + final A/C gate passed.
- `current_subphase: validation`.

## YOUR TASK

Populate Phase 5 results, bump frontmatter to `done`, write structured state fields.

## 1. Populate Phase 5 results

Append the coherence checklist results from step 08 under `## Phase 5 — Validation` in `architecture.md`.

## 2. Bump frontmatter

```yaml
current_subphase: done
completed_subphases: [...all that actually ran...]
last_updated: <ISO 8601 now>
```

## 3. State.yaml — structured fields

**Prefer MCP**: `cadenz_state.advance(phase: "arch", status: "done")` plus `cadenz_state.update` for the structured fields below.

**Fallback**: edit `docs/state.yaml` under `pipeline.phases.architecture`:

```yaml
pipeline:
  current_phase: "architecture"
  phases:
    architecture:
      status: "done"
      current_subphase: "done"
      completed_subphases:
        [
          context-analysis,
          technology-decisions,
          implementation-patterns,
          structure-mapping,
          validation,
        ]
      output: "docs/architecture.md"
      last_updated: "<ISO 8601 now>"
      mode: "interactive" # interactive | headless
      councils_dispatched:
        - id: "D1"
          subject: "<one-line decision name>"
          specialists: ["winston", "lena", "raj"]
          verdict: "<final pick + 1-line rationale>"
      adrs:
        - id: "ADR-001"
          subject: "<one-line subject>"
          path: "docs/adr/001-<slug>.md"
          author: "<persona/specialist or human>"
      watch_items: ["W-1", "W-2"]
      residual_gaps: ["G-1"]
      epic_zero_stories: ["E0.1", "E0.2"]
```

`completed_subphases` includes `council-dispatches` only if at least one major decision ran through Council.

### Field derivation

- **`mode`** — `interactive` (default) or `headless` if a `--headless` flag was passed.
- **`councils_dispatched`** — populated incrementally by step 05's gate; just verify the list at finalisation. NEVER rewrite past entries.
- **`adrs`** — populated as ADRs are written. NEVER rewrite past entries.
- **`watch_items`** — string array of W-item IDs from `architecture.md` §6 (Watch Items / risks), e.g. `["W-1", "W-2"]`.
- **`residual_gaps`** — string array of G-item IDs from `architecture.md` §7 (Residual Gaps), e.g. `["G-1"]`.
- **`epic_zero_stories`** — string array of E0.x story keys from `architecture.md` §8 (Epic Zero / foundation stories), e.g. `["E0.1", "E0.2"]`.

If §6 / §7 / §8 are empty (or have no items), set the corresponding field to `[]` — the field is mandatory and MUST be an array of strings (schema v4; counts are derived via `.length`).

## SUCCESS METRICS

✅ Phase 5 results populated.
✅ Frontmatter bumped to `current_subphase: done`.
✅ State.yaml structured fields written (or MCP advance succeeded).
✅ `councils_dispatched` and `adrs` lists preserved (not overwritten).

## FAILURE MODES

❌ Regenerating `architecture.md` from scratch — loses incremental write trail.
❌ Forgetting `mode` field — downstream tooling cannot detect headless vs interactive.
❌ Setting `councils_dispatched: []` on finalisation — overwrites the run's actual dispatches.

## NEXT STEP

Load `.cadenz/cadenz-arch/steps/step-10-completion.md`.
