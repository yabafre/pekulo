---
paths:
  - "**/*.test.*"
  - "**/*.spec.*"
  - "tests/**"
  - "__tests__/**"
---

# Cadenz TDD & Verification Rules

- Write the failing test first and record a `Confirmed RED:` witness before implementing production code.
- Assert real observable behavior — never ship mock-call-only tests, tautologies (`expect(x ?? DEF).toBe(DEF)`), or snapshot-only substitutes for logic assertions.
- Every bug fix gets a regression test that fails without the fix and passes with it.
- After 3 consecutive failed fix attempts on the same failure, STOP and invoke `cadenz-debug`.
