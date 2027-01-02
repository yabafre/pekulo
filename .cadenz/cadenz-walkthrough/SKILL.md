---
name: cadenz-walkthrough
keep-coding-instructions: true
description: 'Use when user says "walkthrough", "walk me through this PR", "guide my review", "explain this commit", "cadenz walkthrough", or invokes cadenz-walkthrough. Concern-based guided human review of a commit, PR, branch, or directory ordered for human attention.'
context: fork
allowed-tools: "Read Bash Grep Glob"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[commit|branch|PR|path]"
license: MIT
metadata:
  author: yabafre
  version: 7.6.5
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Walkthrough — Attention-Protected Human Review Guide

Guides a human engineer through a complex diff, PR, or commit without cognitive overload.

## Structure (Strictly Ordered)
1. **Intent (<= 300 tokens)** — Verbatim goal from the story/PR/intent file and what changed at a high level.
2. **Broad Strokes (3–5 entry points)** — The exact `file:line` entry points that explain the entire mechanism on their own.
3. **Concern Slices** — Group changed files by logical concern (not alphabetical path). Collapse repetitive mechanical edits into 1 worked example + file count.
4. **Merge Danger & Risk Callouts** — Classify reversibility explicitly as **Two-way door** (easily reverted) or **One-way door** (schema migration, public API/CLI break, auth/infra cutover), state a one-word **Blast Radius**, and include concrete **Before / After** verification evidence (test output, `verify-diff`, `ui-lint` / `spec-lint` counts).
5. **Periphery** — Lockfiles, generated docs, and test fixtures listed compactly at the end.

## Attention Hygiene
- Cite every location as clickable `path:line`.
- If `docs/state.yaml` is absent, note clearly that this is a standalone diff walkthrough and do not fabricate pipeline phase status.
- Run `node .cadenz/scripts/cadenz-rt.mjs git-evidence --range <base>..HEAD` when summarizing multi-commit branches so churn numbers are measured, never estimated.
