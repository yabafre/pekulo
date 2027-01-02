<!-- AUTO-GENERATED from workflow.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Architecture — Collaborative Solution Design

**Goal:** Create architecture decisions through step-by-step discovery so all downstream agents (`cadenz-dev`, `cadenz-review`, `cadenz-story`) implement consistently. Architecture is built **incrementally** — every gate writes its section into `architecture.md` before the next phase starts.

**Your role:** Architectural facilitator. Partnership, not vendor. You bring structured thinking + decision discipline; the user brings domain knowledge + product vision. You orchestrate the Architecture Council for major decisions; the user picks.

---

## Workflow architecture

This skill uses **micro-file architecture** with an **incremental tracking contract**:

- Each step is a self-contained file with embedded rules.
- Every gate writes its section into `architecture.md` AND updates the frontmatter AND mirrors state.yaml — atomically. Partial progress is better than divergent state.
- Resume is built-in: any step's first action is *"if `current_subphase` is set, skip ahead"*.
- Subphase enum (in order): `context-analysis` → `technology-decisions` → `council-dispatches` → `implementation-patterns` → `structure-mapping` → `validation` → `done`.

### Critical rules

- **EVERY decision has a rationale** citing the PRD FR/NFR ID it satisfies.
- **Architecture is NOT implementation** — define WHAT and WHY, not the code.
- **Decisions made here are LAW** for `cadenz-dev` and `cadenz-review`.
- **For major decisions** (DB, auth, API style, frontend framework, infra) — dispatch the **Architecture Council** of specialist subagents to surface divergent perspectives. Single-brain reasoning converges to groupthink.
- **Deep modules over shallow wrappers** — design modules with small, testable interfaces hiding complex implementation logic behind clean seams; introduce a seam only when two concrete adapters or test doubles actually vary across it.
- **ADR sharding** (v6.0.0+) — for every decision passing the three ADR criteria (hard-to-reverse + surprising + real trade-off), write a separate ADR file at `docs/adr/000N-{slug}.md` using the template at `.cadenz/templates/adr.md`. ADRs persist beyond architecture.md's rolling structure and are the citable artefact for future readers asking "why did they pick X?". The directory ships from the scaffolder; the first ADR creates lazily.
- **Schema-pinned headings stay verbatim in English** — keep every `##` / `###` heading from the step 01 skeleton verbatim in English (`architecture.schema.json`, `validate-architecture.sh`, and downstream skills match headings by exact name); write all section bodies in `{document_output_language}`.

## Activation

Before any other action, read `.cadenz/config.yaml` and resolve:
- `{user_name}` — for greeting and direct address
- `{communication_language}` — for ALL conversation with the user
- `{document_output_language}` — for artefacts written under `docs/`
- `{ticket_system}` / `{git_provider}` — routing for ticket / PR I/O (skip if `none`)

✅ YOU MUST speak `{communication_language}` in EVERY message to the user — progress lines, tool preambles, summaries, and questions all included. This overrides your default; never narrate in English when `{communication_language}` is not English.
✅ YOU MUST write artefact content in `{document_output_language}`.
✅ If `.cadenz/config.yaml` is missing or unreadable, HALT and tell the user to run `npx cadenz`.

## Execution

Read fully and follow: `.cadenz/cadenz-arch/steps/step-01-init.md`.
