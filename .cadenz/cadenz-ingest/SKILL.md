---
name: cadenz-ingest
keep-coding-instructions: true
description: 'Use when user says "ingest this", "process transcript", "distill meeting notes", "capture thread", "cadenz ingest", or invokes cadenz-ingest. Archives raw sources verbatim and distills cited notes audited by a blind second reader.'
allowed-tools: "Read Write Bash Grep Glob Agent"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[file path, URL, or pasted transcript]"
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

<!-- AUTO-GENERATED from SKILL.md.tmpl. Edits will be overwritten. Run: npm run gen:skill-docs -->

**Activation guard (6.2.0):** Before any other action, run `bash .cadenz/scripts/check-enabled.sh`. If it exits non-zero, print "Cadenz disabled — run cadenz enable" and HALT.

# Cadenz Ingest — Verbatim Raw Archive & Audited Distillation

Turns messy transcripts, threads, voice memos, or long documents into reliable, cited notes that downstream agents can trust.

## Step 1 — Immutable Raw Archive

1. Determine the event date accurately (from the source or `date`, never from guesswork).
2. Save the raw input verbatim to `docs/ingest/raw/YYYY-MM-DD-<slug>.md` — never edit this file after saving.

## Step 2 — Cited Distillation

Write `docs/ingest/notes/YYYY-MM-DD-<slug>.md` with strictly separated sections:

- **Decisions** (only items explicitly agreed upon, with speaker/quote citation)
- **Open Proposals** (items discussed but NOT decided)
- **Constraints & Risks**
- **Action Items** (owner + verifiable outcome)
- **Quotes & Provenance** (relative links back to the raw archive)

## Step 3 — Mandatory Blind Second-Reader Audit

Dispatch a fresh read-only subagent given ONLY the raw archive and the distilled note to hunt specifically for:

1. Proposals misrepresented as decisions.
2. Reversed items still shown in their earlier state.
3. Misattributed speakers or fabricated quotes.
4. Unsupported claims lacking a raw citation.

Fix every audit defect before presenting the note.
