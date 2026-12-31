---
name: cadenz-build-auto
keep-coding-instructions: true
description: 'Use when user says "build auto", "run unattended", "headless build", "ralph loop", "cadenz build auto", or invokes cadenz-build-auto. Autonomous unattended story execution with fresh-context iteration loop, blocking subagent verification, and strict failure circuit breakers.'
allowed-tools: "Read Write Edit Bash Grep Glob Agent"
allowed-paths:
  write: ["src/**", "tests/**", "package.json", "docs/**", ".cadenz/**"]
  read-only: ["docs/prd.md", "docs/architecture.md"]
argument-hint: "<story-key> [--loop] [--max-iterations=5]"
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.5
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Build Auto — Headless Unattended Execution & Fresh-Context Loop

Executes a single approved story end to end with zero interactive prompts, designed for autonomous runners, worktree workers, and CI pipelines.

## Non-Negotiable Headless Rules
- **Blocking subagents only**: never dispatch background agents that require an event loop to resume.
- **Immutable `<intent-contract>`**: never alter acceptance criteria or boundaries. If an `intent_gap` is detected, save a `.patch` beside the plan, revert working tree changes, record `blocked` via `cadenz-rt.mjs state append --story <key> --kind blocked --status blocked`, and HALT with a structured JSON result.
- **Multi-worker safe state**: append events ONLY to `docs/events/<story-key>.jsonl` via `node .cadenz/scripts/cadenz-rt.mjs state append` and record deferred items in the story plan frontmatter — never mutate shared sprint files.
- **Circuit breaker**: halt `blocked` after 3 identical test failures or when `max_iterations` (default `5`) is reached.
- **Harness defect reporting**: if an environment, missing-file, credential, or tool defect blocks progress, log it via `node .cadenz/scripts/cadenz-rt.mjs report-issue --story <key> --kind <kind> --summary "<reason>"` so `cadenz dream` and `cadenz audit-harness` surface it.

## Execution Sequence
1. **Verify story artifact exists first**: read `docs/stories/<story-key>.md`, `docs/epics-context/epic-{N}-context.md` (if present), and `docs/lessons.md`. If `docs/stories/<story-key>.md` is missing, log `cadenz-rt.mjs report-issue --story <story-key> --kind missing-file --summary "Missing story file"`, append `status: blocked`, and halt immediately (do not invent a story headlessly).
2. Record work start (`node .cadenz/scripts/cadenz-rt.mjs state append --story <story-key> --kind status --status in-progress`) and verify plan contract completeness (if `--halt-after-plan` was passed, write plan, set `ready-for-dev`, and exit cleanly).
3. Implement with TDD (`Confirmed RED:` witness) inside the isolated worktree.
4. Run `cadenz-code-simplifier` and `node .cadenz/scripts/cadenz-rt.mjs verify-diff`, then run `cadenz-verify-app` (default-FAIL) + `cadenz-blind-hunter` + `cadenz-edge-case-hunter` (and `cadenz-ui-auditor` if UI touched) in fresh context windows, followed by `cadenz-verifier-voter` to eliminate false positives.
5. **Fresh-context loop (`--loop`)**: if verification fails and iteration < `max_iterations`, compact the exact failing test/review ledger into the plan's `## Plan Change Log` and invoke the next clean iteration with a fresh context window.
6. **Persist records & finalize (`done` allowed only here with `## Review Record`)**: write `## Dev Agent Record` (with `### File List` and test commands) and `## Review Record` (verifier-voter verdict + `## Review Triage Log`) into `docs/stories/<story-key>.md`, verify clean `git status`, append `done` via `node .cadenz/scripts/cadenz-rt.mjs state append --story <story-key> --kind done --status done` (enforced mechanically by the runtime), and emit final JSON status (`complete` | `ready-for-dev` | `blocked`).
