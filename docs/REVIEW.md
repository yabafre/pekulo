# Cadenz Project Review Rubric (`REVIEW.md`)

Read automatically by `cadenz-review` and PR review loops. Customize for your repository — preserved across `cadenz --update`.

## Priority Order

1. **Correctness & Spec Compliance** — every acceptance criterion has real test evidence; edge cases and error paths are handled.
2. **Security & Data Integrity** — auth/authz boundaries, injection safety, secret hygiene, race conditions, migrations.
3. **Architecture & Depth** — follows project conventions (`CLAUDE.md`, `epic-N-context.md`, `lessons.md`); avoids shallow pass-through wrappers and duplicate logic.
4. **Verification Quality** — real assertions (no mock-only or tautology tests), runtime verification executed.
5. **UI Craft & Accessibility** _(frontend changes)_ — passes `cadenz-rt.mjs ui-lint`, honors `DESIGN.md`, desktop + mobile states checked.

## Nit Policy

- Cap pure style/naming nits at **3 per review** and mark them `LOW`.
- Never block a PR on formatting already enforced by the project formatter/linter.
