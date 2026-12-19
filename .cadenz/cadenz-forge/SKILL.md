---
name: cadenz-forge
keep-coding-instructions: true
description: 'Use when user says "forge idea", "pressure test", "stress test my idea", "challenge this proposal", "cadenz forge", or invokes cadenz-forge. Anti-sycophancy idea pressure-testing with dual-voice questioning and explicit HARDENED, KILLED, or CLARIFIED verdicts.'
allowed-tools: "Read Write Grep Glob"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[idea or proposal]"
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Forge — Anti-Sycophancy Idea Pressure Test

Stress-tests a half-formed idea before investing engineering cycles in specs or code.

## Rules

- **Zero praise or sycophancy**: never flatter the premise; probe the load-bearing assumptions first.
- **Dual-voice turn**: combine 1 technical/architectural lens + 1 skeptical outsider/user lens, synthesized into **one** focused, dependency-ordered question per turn.
- Support live mode switches requested by the user: `"attack this"`, `"defend this"`, `"switch roles"`.
- Check `docs/out-of-scope/` and `docs/lessons.md` if present to surface previously rejected ideas or known pitfalls early.

## Terminal Verdicts (3 First-Class Outcomes)

Write a concise record to `docs/forge/<slug>.md` with one explicit status:

1. **`HARDENED`** — Ultra-short surviving decision list + falsifiable risks, ready to feed `cadenz-facilitate intent`.
2. **`KILLED`** — _"Idea Death Certificate"_ stating exact cause of death and what would have to change to revive it (explicitly celebrated as a high-leverage win).
3. **`CLARIFIED`** — Scoped down to a smaller, testable experiment or prototype.

⏸ **HALT** after recording the verdict — never auto-chain into implementation.
