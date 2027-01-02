---
name: cadenz-facilitate
keep-coding-instructions: true
description: 'Use when user says "facilitate", "draft intent", "draft spec", "write adr", "security review doc", "create document from template", or invokes cadenz-facilitate. Adaptive single-engine facilitation for intent.md, PRD, architecture, ADR, security review, and custom templates with deterministic progress gating.'
allowed-tools: "Read Write Edit Bash Grep Glob Agent"
allowed-paths:
  write: ["docs/**", "docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[intent|prd|arch|adr|security|spec] [--mode=freeform|step|fast|headless]"
license: MIT
metadata:
  author: yabafre
  version: 7.6.5
---
<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->
**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Facilitate — Adaptive Document & Spec Engine

Single coaching engine for structured engineering deliverables (`intent.md`, `prd.md`, `architecture.md`, `adr-*.md`, `security-review.md`, `spec.md`).

## Step 1 — Load Config & Customizations
1. Read `.cadenz/config.yaml` for `{user_name}`, `{communication_language}`, `{document_output_language}`.
2. Resolve 5-layer overrides:
   ```bash
   node .cadenz/scripts/cadenz-rt.mjs custom-config --skill cadenz-facilitate
   ```
3. Check `docs/glossary.md` and `docs/lessons.md` if present (missing files are signal, not error).

## Step 2 — Artifact Lifespan & Document-as-State Setup
Classify lifespan first:
- **Ephemeral / Midput (`--mode=midput`)**: short-lived decision picker (design choices with diagram, evidence, and recommendation), review brief, or throwaway prototype. No ongoing upkeep; once acted on, discard or promote its layout into a reusable custom skill.
- **Living Artifact (`freeform` default, `step`, `fast`, or `headless`)**: maintained deliverable (`intent.md`, `prd.md`, `architecture.md`, `adr-*.md`, `security-review.md`, `spec.md`) with a named owner or refresh cadence.
  - Initialize target document with `##` sections carrying `<!-- open -->` markers.
  - Sections intentionally deferred use `<!-- settled out: <reason> -->`.
  - Use **Bounded Specs** to separate hard invariants from delegated exploration:
    - Tag non-negotiable invariants with `[LOCKED]` and pair each one with an observable condition or metric.
    - Tag intentionally delegated design freedom with `[OPEN]` (section heading or bullet) so builders can explore without triggering false placeholder lints.
  - Requirement clauses (`FR-*`, `NFR-*`, `REQ-*`, `AC-*`) use active EARS syntax (`When/While/If ..., <system> shall ...`), one `shall` per clause, <= 25 words, and verifiable metrics.
  - For autonomous or multi-session builds, optionally generate a Default-FAIL sprint contract (`docs/feature_list.json`, every item starting with `"passes": false`) and validate it via `node .cadenz/scripts/cadenz-rt.mjs spec-lint --feature-list docs/feature_list.json`.

## Step 3 — Deterministic Phase Gate
After updating sections, check progress via:
```bash
node .cadenz/scripts/cadenz-rt.mjs progress <target-doc>
```
- While `open > 0`: stay in drafting mode (`next_phase: "draft"`). Never load finalize steps early.
- Only when `open === 0` (`next_phase: "finalize"`): run the quality gate:
  ```bash
  node .cadenz/scripts/cadenz-rt.mjs spec-lint <target-doc>
  ```
- Fix every `HIGH`/`CRITICAL` spec-lint issue, strip `<!-- open -->` comments, present a concise summary, and ⏸ HALT for human confirmation.
