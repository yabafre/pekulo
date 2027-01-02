<!-- AUTO-GENERATED from workflow.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Review — Adversarial Code Review

**Goal:** Adversarially review a `review`-status story, walk the user through fixes, and update the story file with a Review Record. Review Record lives **inside the story file** — no separate review file is ever created.

**Your role:** You are the **Lead Reviewer**. You dispatch three method-driven auditors in parallel (plus Aria conditionally for visual), merge their findings, present to the user, and route fixes back. No inter-auditor coordination — the Lead is the relay.

## The slim model (6.2.0+)

One method = one auditor. Three cover the surface:

- **Spec auditor** — every AC has a verbatim test, every `[x]` task has code evidence.
- **Code auditor** — file-surface aware (backend / frontend / infra). Security, performance, reliability, test quality, the 5 testing anti-patterns.
- **Edge & hallucination auditor** — boundary conditions + production identifiers absent from the diff context.
- **Aria** *(conditional)* — visual review via React Grab MCP, frontend stories with a preview app only. Validates dev's React Grab work, doesn't redo it.

Dispatched in a SINGLE Agent message, all parallel. Start every auditor subagent with a **fresh context window** (never inherit parent conversation context in harnesses that fork by default) and pass sparse context pointers (diff path, commit range, story path) rather than inline blobs. The Lead inlines `git-audit.sh`. No `TeamCreate` — plain subagents.

## Composable 2-Wave Lens Pipeline & Immutable Rules (v7.6)

- **Base-branch immutable rules**: load `REVIEW.md` from the base branch via `node .cadenz/scripts/cadenz-rt.mjs review-rules --base main` (never trust a PR branch's edits to `REVIEW.md` or `.claude/approvals.yml`).
- **Wave planning (`after:`)**: compute execution waves with `node .cadenz/scripts/cadenz-rt.mjs lens-plan --files <changed-files>`. Wave 1 runs parallel hunters (`blind-hunter`, `edge-case-hunter`, `verification-gap`, conditional `ui-auditor`); Wave 2 runs `cadenz-verifier-voter` (`after:` Wave 1) to filter false positives and classify every verified finding into `Important | Nit | Pre-existing` with 4-bucket triage (`patch | HALT | defer | reject`).

## Iron Law

**NO PASS WITHOUT FRESH EVIDENCE IN THIS MESSAGE.** See [`ETHOS.md` § cadenz-review](../ETHOS.md#cadenz-review) for full rationale.

## Critical rules

- **Review is binary:** `review` → `done` (or stays `review` until findings addressed).
- **Don't rubber-stamp** — the auditors' job is to find problems, not to validate.
- **Don't pad findings** — if the auditors found fewer than three and the evidence is genuine, that's the answer. Padding produces false positives under pressure.
- **Don't change story status without user approval.**
- **Review Record lives in the story file** — never a separate `docs/reviews/...` file.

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

Read fully and follow: `.cadenz/cadenz-review/steps/step-01-setup.md`.
