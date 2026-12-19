---
name: cadenz-customize
keep-coding-instructions: true
description: 'Use when user says "customize cadenz", "override a skill", "add custom rule", "custom toml", "new custom skill", or invokes cadenz-customize. Manages 5-layer .cadenz/custom/*.toml overrides and scaffolds custom project skills without mutating engine files.'
allowed-tools: "Read Write Edit Glob Grep Bash"
allowed-paths:
  write: [".cadenz/custom/**", ".claude/rules/**", "docs/REVIEW.md"]
  read-only: [".cadenz/**", "CLAUDE.md", "AGENTS.md"]
argument-hint: "[--skill <name>] [--new-skill <name>] [--reset]"
license: MIT
metadata:
  author: yabafre
  version: 7.6.1
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Customize — 5-Layer Overrides & Custom Skill Scaffolder

Keep shipped engine files under `.cadenz/cadenz-*` immutable so `cadenz --update` never overwrites team or personal preferences.

## 5-Layer Override Precedence
1. Built-in skill defaults
2. `.cadenz/custom/rules.toml` (team-wide global rules & glob-scoped overlays)
3. `.cadenz/custom/<skill>.toml` (team per-skill overrides)
4. `.cadenz/custom/rules.user.toml` (personal global overrides, gitignored)
5. `.cadenz/custom/<skill>.user.toml` (personal per-skill overrides, gitignored)

## Workflow
1. **Inspect active resolution**: run `node .cadenz/scripts/cadenz-rt.mjs custom-config --skill <name>` (or omit `--skill` for global) to show the merged layers and detect unknown keys.
2. **Edit safely**: write changes ONLY to `.cadenz/custom/*.toml` (or `.claude/rules/*.md` for path-scoped rules, or `docs/REVIEW.md` for review policies). Remind the user that `*.user.toml` stays gitignored and automatically resolves from the main git worktree inside secondary worktrees.
3. **Scaffold a new custom skill (`--new-skill <name>`)**: create `.cadenz/custom/skills/<name>/SKILL.md` with valid frontmatter (`name`, `description`, `allowed-tools`, `allowed-paths`), matching `.cadenz/custom/<name>.toml`, and a smoke test prompt.
4. **Instruction Ledger & Single-Source `CLAUDE.md`**: run `cadenz audit-harness --ledger` to classify every directive in `CLAUDE.md` / `AGENTS.md` into `retain | rewrite | relocate | automate | delete` and catch dead path references. Keep `CLAUDE.md` pointing at `@AGENTS.md` to avoid paying twice for duplicated rules.
5. **Environment substrate**: install OS Sandbox + hard deny rules via `cadenz sandbox-setup` and native semantic Prompt/Agent hooks via `cadenz semantic-review-hook`.
6. **Validate**: re-run `node .cadenz/scripts/cadenz-rt.mjs custom-config` and `cadenz audit-harness` to confirm zero schema errors.
