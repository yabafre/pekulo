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
  version: 7.6.1
superseded-by: cadenz-build
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-build`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-dev` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-dev/workflow.md`.
