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
  version: 7.6.2
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Build — Adaptive End-to-End Build Harness

Implements a bounded story, feature, or bug fix end to end: clarify → plan contract → TDD implement → simplify → multi-lens review → verify.

## Step 1 — Ground Context & Route (`oneshot` vs `full`)
1. Resolve 5-layer overrides:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs custom-config --skill cadenz-build
   ```
2. Load relevant project context & upstream epic continuity when present:
   - Run `node .cadenz/scripts/cadenz-rt.mjs ticket-tree continuity --output-dir docs` to inherit `Code Map`, `Design Notes`, and `Plan Change Log` from completed sibling stories (avoids rediscovering the codebase).
   - `docs/epics-context/epic-{N}-context.md` (locked per-epic decisions)
   - `docs/lessons.md` (scoped pitfalls)
   - `DESIGN.md` / `docs/ux/design-spec.md` (if UI surface is touched)
3. Dispatch `cadenz-locator` (read-only, `haiku`) to map exact touchpoints into `## Code Map`.
4. Choose route:
   - **`oneshot`**: estimated <= 100 LOC and <= 5 files, zero schema/API breaks → implement inline with TDD `Confirmed RED:`, run `cadenz-code-simplifier`, run quick review. Escalate to `full` immediately if an unseen gap appears.
   - **`full`**: write a **900–1600 token Plan Contract** containing:
     - `<frozen-after-approval>`: verbatim intent, `REQ`/`AC` traces, Always/Never boundaries, I/O & edge-case matrix (immutable once approved).
     - `## Code Map`: exact `file:line (symbol)` table from `cadenz-locator`.
     - `## Plan Change Log`: append-only amendments with explicit `KEEP` preservation notes.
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
5. Preview PR risk tier via `node .cadenz/scripts/cadenz-rt.mjs approvals`, record story completion event via `node .cadenz/scripts/cadenz-rt.mjs state append --story <key> --kind done --status done`, present summary, and stop.
