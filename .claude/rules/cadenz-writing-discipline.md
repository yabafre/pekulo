---
paths:
  - "docs/**"
  - "docs/**"
  - "*.md"
---

# Cadenz Specification & Writing Rules

- Requirement clauses (`FR-*`, `NFR-*`, `REQ-*`, `AC-*`) use active EARS syntax (`When/While/If ..., <system> shall ...`), one `shall` per clause, <= 25 words, and verifiable metrics (no `fast`, `seamlessly`, `robust`, `TODO`, `TBD`).
- Keep `CLAUDE.md` and `AGENTS.md` under 100 lines: put invariants and commands there, never directory dumps or linter-enforced style rules.
- Validate spec files with `node .cadenz/scripts/cadenz-rt.mjs spec-lint <file>`.
