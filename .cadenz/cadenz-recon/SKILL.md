---
name: cadenz-recon
keep-coding-instructions: true
description: 'Use when user says "deep recon", "research codebase", "research how X works", "audit architecture depth", "market research", "verify citations", or invokes cadenz-recon. Decision-grade blinded codebase and domain reconnaissance with git-anchored citations and staleness verification.'
context: fork
allowed-tools: "Read Bash Grep Glob Agent WebSearch"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[topic or codebase question] [--audit-arch]"
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Recon — Blinded Codebase & Domain Reconnaissance

Produces cited, evidence-backed research notes (`docs/recon/<slug>.md`) without confirmation bias.

## Research Firewall (Mandatory)

- Dispatch `cadenz-locator` (`haiku`, read-only) **blinded** to the user's desired solution: ask only what exists, where it lives, and how data/control flows today.
- Never allow research subagents to read planning drafts in `docs/` unless explicitly auditing existing docs.
- Record every codebase claim with a git-anchored citation:
  `` `path/to/file.ts:42 (symbolName) @ <short-sha>` ``

## Modes

- **Codebase Recon (default)**: map entry points, invariants, dependencies, and historical trade-offs (using `git log`). Surface unrecorded historical decisions as concise 1-paragraph ADR candidates.
- **Architecture Depth (`--audit-arch`)**: inspect modules for shallow pass-through wrappers, tight coupling, and deletion candidates (produces a report and HALTs — never auto-refactors).
- **Domain / Market Recon**: gather verifiable primary sources and distinguish confirmed facts from assumptions.

## Deterministic Verification Gate

Before presenting the recon note, run:

```bash
node .cadenz/scripts/cadenz-rt.mjs recon-citations docs/recon/<slug>.md
```

Fix every invalid citation (`invalid > 0`) and clearly flag any `stale > 0` claims when refreshing an older recon note.
