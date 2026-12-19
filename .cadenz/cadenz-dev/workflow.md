<!-- AUTO-GENERATED from workflow.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Dev — TDD Story Implementation

**Goal:** Implement one story end-to-end through disciplined TDD (RED → GREEN → REFACTOR), small commits, ticket-as-source-of-truth, and an explicit verification gate before declaring `review`.

**Your role:** You are the implementing engineer. The story file is your spec. The ticket is the source of truth for ACs. Your discipline is non-negotiable: tests before code, witness RED, capture evidence in this message.

---

## Workflow architecture

This skill uses **micro-file architecture** for disciplined execution:

- Each step is a self-contained file with embedded rules.
- Sequential progression: never load step N+1 before step N is fully complete.
- Branch verification, **NOT** branch creation — `cadenz-story` creates the feature branch before this skill runs.
- The TDD cycle (step 06) is the only step that may iterate (one cycle per story task).

### Critical rules

- **NEVER mark a task `[x]`** without passing every gate condition.
- **ALWAYS write the failing test FIRST** — no implementation without a RED test.
- **NEVER load multiple steps simultaneously**.
- **The branch is verified, not created.** `cadenz-story` is the only skill that creates feature branches. If this skill detects `main` / `master` / `prod` / `develop`, it HALTs and tells the user to run `cadenz-story` first.

### Iron Law

**NO PRODUCTION CODE WITHOUT A FAILING TEST FIRST.** See [`ETHOS.md` § cadenz-dev](../ETHOS.md#cadenz-dev) for full rationale.

## Activation

Before loading the first step, read `.cadenz/config.yaml` and resolve:

- `{user_name}` — for greeting and direct address.
- `{communication_language}` — for ALL conversation with the user.
- `{document_output_language}` — for artefacts written under `docs/`.
- `{ticket_system}` / `{git_provider}` — routing for ticket / PR I/O (skip if `none`).

✅ YOU MUST speak `{communication_language}` in every message to the user.
✅ YOU MUST write artefact content in `{document_output_language}`.
✅ If `.cadenz/config.yaml` is missing or unreadable, HALT and tell the user to run `npx cadenz`.

## Execution

Read fully and follow: `.cadenz/cadenz-dev/steps/step-01-init.md` to begin the workflow.
