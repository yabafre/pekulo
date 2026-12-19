---
name: cadenz-dev
keep-coding-instructions: true
description: 'Use when user says "start dev", "implement story", "cadenz dev", "TDD", "TDD cycle", "red green refactor", "failing test first", "generate unit tests", or invokes cadenz-dev. Not for hotfixes or single-file isolated changes — see cadenz-quick for those. Not for E2E tests — see cadenz-qa for that.'
allowed-paths:
  write: ["src/**", "tests/**", "package.json", "docs/**", ".cadenz/**"]
  read-only: ["docs/prd.md", "docs/architecture.md"]
argument-hint: "[story-key]"
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-dev/workflow.md`.
