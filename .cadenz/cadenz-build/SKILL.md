---
name: cadenz-build
keep-coding-instructions: true
description: 'Use when user says "build this", "implement feature", "cadenz build", "ship story end to end", "oneshot fix", or invokes cadenz-build. Adaptive end-to-end build harness with oneshot/full routing, token-budgeted Plan Contract, context-free implementation, code-simplifier pass, and cascading multi-lens review.'
allowed-tools: "Read Write Edit Bash Grep Glob Agent"
allowed-paths:
  write: ["src/**", "tests/**", "package.json", "docs/**", ".cadenz/**"]
  read-only: ["docs/prd.md", "docs/architecture.md"]
argument-hint: "[story-key or task description]"
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.5
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Build — Adaptive Interactive Build Harness

Implements a story, feature, or bug fix through the disciplined pipeline: **story → build → review → done** (for epic stories, `cadenz-build` hands off at `status: review` so `cadenz-review` runs in a fresh context before marking `done`; ad-hoc fixes without a story key run inline via `oneshot`).

## Step 1 — Branch Gate, Story Artifact & Route (`oneshot` vs `full`)
1. Resolve 5-layer overrides:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs custom-config --skill cadenz-build
   ```
2. **Branch & Story Artifact Guarantee (when working on a `<story-key>`)**:
   - Check the current branch (`git symbolic-ref --short HEAD`). Refuse to implement directly on a protected branch (`main`, `master`, `prod`, `develop`, `release/*`) — create or switch to a feature branch first.
   - Verify `docs/stories/<story-key>.md` exists on disk. If it is missing, invoke `cadenz-story <story-key>` (or materialize `docs/stories/<story-key>.md` from `epics.md` + the Plan Contract with ACs, Tasks, and Code Map before writing any application code).
   - Record work start: `node .cadenz/scripts/cadenz-rt.mjs state append --story <story-key> --kind status --status in-progress`.
3. Load relevant project context & upstream epic continuity when present:
   - Run `node .cadenz/scripts/cadenz-rt.mjs ticket-tree continuity --output-dir docs` to inherit `Code Map`, `Design Notes`, and `Plan Change Log` from completed sibling stories (avoids rediscovering the codebase).
   - `docs/epics-context/epic-{N}-context.md` (locked per-epic decisions)
   - `docs/lessons.md` (scoped pitfalls)
   - `DESIGN.md` / `docs/ux/design-spec.md` (if UI surface is touched)
4. Dispatch `cadenz-locator` (read-only, `haiku`) to map exact touchpoints into `## Code Map`.
5. Choose route:
   - **`oneshot`**: estimated <= 100 LOC and <= 5 files, zero schema/API breaks → implement inline with TDD `Confirmed RED:`, run `cadenz-code-simplifier`, run quick review. Escalate to `full` immediately if an unseen gap appears.
   - **`full`**: write a **900–1600 token Plan Contract** (inside `docs/stories/<story-key>.md` or its companion plan) containing:
     - `<frozen-after-approval>`: verbatim intent, `[LOCKED]` `REQ`/`AC` traces, Always/Never boundaries, I/O & edge-case matrix (immutable once approved — verified by `cadenz-rt.mjs verify-diff`).
     - `## Code Map`: exact `file:line (symbol)` table from `cadenz-locator`.
     - `## Plan Change Log`: append-only amendments with explicit `KEEP` preservation notes.
     - Optional Default-FAIL Sprint Contract (`docs/feature_list.json`, all items initialized `"passes": false`): only `"passes": false` → `"passes": true` transitions are permitted; deleting or rewriting criteria fails the `verify-diff` feature ratchet.
   - ⏸ **GATE**: pause for human approval on `<frozen-after-approval>` before implementing.

## Step 2 — Context-Free Implementation + Simplifier
1. Execute TDD strictly (`Confirmed RED:` failing test first → minimal GREEN → REFACTOR).
2. On 3 consecutive failed fix attempts on the same failure: STOP and invoke `cadenz-debug`.
3. If frontend files were edited, run:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs ui-lint <changed-ui-files>
   ```
4. Invoke `cadenz-code-simplifier` on `git diff --name-only` to eliminate duplication and shallow wrappers while keeping all tests green.

## Step 3 — Cascading Review Loopback & Verifier Voting (max 5 iterations)
1. Run deterministic anti-gaming diff check first:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs verify-diff
   ```
2. Save diff to a temp file and dispatch `cadenz-blind-hunter`, `cadenz-edge-case-hunter`, `cadenz-verify-app` (plus `cadenz-ui-auditor` for frontend) in one parallel turn, passing file paths (never inline diff blobs) and reading `REVIEW.md` from the immutable base branch.
3. Run dependent post-hunt verification via `cadenz-verifier-voter` over the merged candidate findings (`cadenz-rt.mjs merge-findings`) to disprove false positives, preserve multi-lens overlap as signal, and tag survivors as `Important`, `Nit`, or `Pre-existing` in `## Review Triage Log`.
4. Classify survivors:
   - `intent_gap`: revert and ⏸ HALT to human.
   - `bad_plan`: extract `KEEP` instructions, revert, amend non-frozen plan sections, log in `## Plan Change Log`, re-implement.
   - `patch`: apply surgical fix in the same implementation context, re-run verification.
   - `defer`: record `Pre-existing` or deferred items in `docs/deferred-work.md` (or plan frontmatter inside a worktree).
5. **Opt-in Black-Box Judge (`cadenz-judge`)**:
   - For standard deterministic coding changes, run a single final black-box pass right before shipping when live runtime/UI verification adds signal (avoid multi-pass judge loops on routine changes).
   - For autonomous or subjective UI/product builds, run `cadenz-judge` (preferring `playwright-cli` for live browser checks) and record findings via `node .cadenz/scripts/cadenz-rt.mjs judge record` (capped at Top-10 Worst-First; anti-polish gate blocks `Nit` tweaks while any `P0`/`P1` remains open).
6. **Story Record & Review Handoff (do not mark story `done` here)**:
   - Write `## Dev Agent Record` (model, tests run, and `### File List`) into `docs/stories/<story-key>.md`.
   - Preview PR risk tier via `node .cadenz/scripts/cadenz-rt.mjs approvals`.
   - Transition the story to `review` via `node .cadenz/scripts/cadenz-rt.mjs state append --story <story-key> --kind status --status review` (interactive stories follow `story → build → review → done`; only `cadenz-review` in a fresh session — or `cadenz-build-auto` after writing `## Review Record` — marks a story `done`).
   - Present a concise summary (including **Merge Danger**: `One-way` vs `Two-way door`, **Blast Radius**, and **Before / After** verification evidence), instruct the user to run `/clear` then `cadenz-review <story-key>`, and stop.
