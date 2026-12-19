---
name: cadenz-claude
keep-coding-instructions: true
description: 'Use when user says "update CLAUDE.md", "sync claude rules", "cadenz claude", or invokes cadenz-claude. Merges — never overwrites user customizations.'
allowed-paths:
  write: ["CLAUDE.md", "AGENTS.md", "docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
disable-model-invocation: true
superseded-by: cadenz-customize
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

> **Compatibility alias (v7.5):** Superseded by `cadenz-customize`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-claude` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Claude — CLAUDE.md Sync

Inject and maintain Cadenz working rules in the project's `CLAUDE.md`. Smart merge — never overwrites user customizations.

## On Activation

Before any other action, read `.cadenz/config.yaml` and resolve:
- `{user_name}` — for greeting and direct address
- `{communication_language}` — for ALL conversation with the user
- `{document_output_language}` — for artefacts written under `docs/`
- `{ticket_system}` / `{git_provider}` — routing for ticket / PR I/O (skip if `none`)

✅ YOU MUST speak `{communication_language}` in EVERY message to the user — progress lines, tool preambles, summaries, and questions all included. This overrides your default; never narrate in English when `{communication_language}` is not English.
✅ YOU MUST write artefact content in `{document_output_language}`.
✅ If `.cadenz/config.yaml` is missing or unreadable, HALT and tell the user to run `npx cadenz`.

## Critical Rules

- NEVER overwrite the entire CLAUDE.md — always merge
- Use marker comments to delimit Cadenz-managed sections: `<!-- CADENZ:START -->` and `<!-- CADENZ:END -->`
- User content outside markers is sacred — never touch it
- Discuss with the user before applying changes if CLAUDE.md is non-trivial

## Setup

1. Check if `CLAUDE.md` exists at the project root

## Mode Detection

### Case A: No CLAUDE.md exists
- Create one from scratch with the full Cadenz block (see Template below)
- Wrap the entire Cadenz content in `<!-- CADENZ:START -->` ... `<!-- CADENZ:END -->` markers
- Add a header line and brief project description above the markers

### Case B: CLAUDE.md exists with Cadenz markers
- Locate the `<!-- CADENZ:START -->` and `<!-- CADENZ:END -->` block
- Replace ONLY the content between markers with the latest Cadenz block
- Leave everything else untouched

### Case C: CLAUDE.md exists WITHOUT Cadenz markers
- Show the user the current CLAUDE.md content
- Ask: "Where should I inject the Cadenz section? Options:"
  - **Top** — before existing content
  - **Bottom** — after existing content
  - **Custom** — point to a specific heading to insert before/after
- ⏸ GATE: Wait for user choice
- Insert the Cadenz block (wrapped in markers) at the chosen location

## Cadenz Block Template

The block to inject (between `<!-- CADENZ:START -->` and `<!-- CADENZ:END -->`) is a compact trigger-rule (≤300 tokens). Substitute `{{...}}` placeholders at injection time. Render this entire block only if `cadenz/config.yaml` has `skill_invocation_discipline.enabled: true` (default `true`); when disabled, drop the **Skill invocation** subsection but keep the rest.

## Cadenz — disciplined user-driven pipeline

Pipeline: **Analyze → PRD → UX → Architecture → Epics → Story → Dev → Review**.

### Skill invocation

If there's **even a 1% chance** a Cadenz skill applies, invoke it via the Skill tool. Use natural-language phrases ("create the prd", "review this branch", "kick off dev") — the runtime routes by the skill's `description:`. Do not paraphrase what you think the skill would say.

Keep `CLAUDE.md` lean (<100 lines). When `AGENTS.md` is present, avoid duplicating rules across both files (prefer `@AGENTS.md` plus Claude-only overrides). Record overrides in `.cadenz/custom/*.toml` rather than mutating shipped skills.

Full catalog: `.cadenz/skills/SKILL-INDEX.md`.

### Cadenz rules

- **No auto-chain.** Each skill ends with "Run cadenz-X when ready." Wait for user.
- **Gates are mandatory.** When a skill says "⏸ HALT" or "⏸ GATE", wait for explicit user confirmation regardless of harness auto-mode. Auto-mode never bypasses Cadenz gates.
- **Validate before persisting** to `docs/`.
- **Adaptive delivery.** Use `cadenz-build` (`oneshot` for small bounded changes, `full` for complex work) or `cadenz-story` → `cadenz-dev` → `cadenz-review` for phased sprints.
- **Frontend = visual verification.** Inspect the rendered UI (browser preview, Playwright, or optional DOM inspector MCP when configured) at every GREEN.

### State

- Engine: `.cadenz/` (immutable) · Artifacts: `docs/` (evolves)
- State: `docs/events/*.jsonl` (`cadenz-rt.mjs state`, conflict-free JSONL) · Lessons: `docs/lessons.md`
- Review & Approvals (base-branch immutable): `docs/REVIEW.md` · `.claude/approvals.yml`
- Project: {{project_name}} ({{user_name}}, {{communication_language}})

## Lessons File

Also ensure `docs/lessons.md` exists. If missing, create it with the template:

```markdown
# Lessons Learned

Patterns from user corrections — so the same mistake isn't made twice.

## Format
- **Date:** YYYY-MM-DD
- **Mistake:** What I did wrong
- **Correction:** What the user told me
- **Rule:** The pattern to apply going forward

## Entries

<!-- Add new entries at the top -->
```

## Discussion with User

Before writing, present a summary:
- "Will create CLAUDE.md from scratch" (Case A)
- "Will update existing Cadenz block (lines X-Y)" (Case B)
- "Will inject Cadenz block at the {location}" (Case C)

⏸ **GATE: User confirms before any write.**

## Output

1. Write/update `CLAUDE.md` with the Cadenz block in markers
2. Ensure `docs/lessons.md` exists
3. Report what changed (lines added/updated)

## Common Issues

- **CLAUDE.md has conflicting rules**: Discuss with user — Cadenz rules vs existing rules. User decides which wins.
- **CLAUDE.md is huge (>500 lines)**: Show only the diff, not the full file. Confirm before write.
- **User wants to remove Cadenz block**: Just delete the markers and content between them. The skill won't re-add unless explicitly invoked.

## Next Step

Tell the user: "CLAUDE.md updated. Cadenz block is now at lines X-Y. Re-run `cadenz-claude` anytime to refresh after Cadenz updates."
