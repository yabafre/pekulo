---
name: cadenz-orchestrate
keep-coding-instructions: true
description: 'Use when user says "orchestrate epic", "run parallel stories", "dispatch worktrees", "cadenz orchestrate", or invokes cadenz-orchestrate. Native worktree, subagent, and Agent Teams orchestrator backed by conflict-free JSONL event state without requiring tmux or workmux.'
context: fork
allowed-tools: "Read Write Edit Bash Grep Glob Agent"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "<epic-number> [--mode=worktree|sequential|team] [--limit=3]"
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.1
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Orchestrate — Native Multi-Worktree & Agent Teams Coordinator

Coordinates parallel or sequential execution of an epic's stories using native git worktrees, isolated subagents, and conflict-free per-story event logs.

## Step 1 — Compute Ready DAG (Zero Conflict)
1. Query deterministic story readiness:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs state next
   ```
2. Verify `docs/epics-context/epic-{N}-context.md` exists (if missing and epic has >= 3 stories, recommend running `cadenz-discuss-epic` first to lock cross-cutting decisions).
3. Present the DAG waves (parallel limit from `.cadenz/config.yaml`, default `3`) and ⏸ **GATE** for human dispatch approval.

## Step 2 — Choose Execution Backend
- **`worktree` (default)**: dispatch up to `parallel_limit` isolated workers in separate git worktrees (`isolation: "worktree"` or `git worktree add` + headless `claude -p` / `codex exec`), each running `cadenz-build-auto <story-key>`.
- **`team` (opt-in for cross-layer FE+BE co-editing)**: launch an Agent Team with a Team Lead coordinating shared contract changes across backend, frontend, and verification teammates.
- **`sequential`**: single shared worktree executing waves strictly in DAG order.

## Step 3 — Verify, Merge & Reconcile
1. For each completed worker, run `node .cadenz/scripts/cadenz-rt.mjs verify-diff` and `node .cadenz/scripts/cadenz-rt.mjs approvals`, and inspect its `cadenz-verify-app` + `cadenz-verifier-voter` receipts (`PASS` required).
2. Squash-merge approved story branches into the epic umbrella branch. Because runtime state lives in per-story `docs/events/<story-key>.jsonl` files, merges never collide on a shared `state.yaml`.
3. Re-run `node .cadenz/scripts/cadenz-rt.mjs state next` to unlock downstream DAG waves until the epic is complete, then hand off to `cadenz-ship`, `cadenz-retro`, and `cadenz dream` (offline memory consolidation & rule pruning).
