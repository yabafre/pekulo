---
name: cadenz-lead
keep-coding-instructions: true
description: 'Use when user says "lead", "check approvals", "check sprint check-ins", "cadenz lead", or invokes cadenz-lead. Runs from the main project, not a worktree.'
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.1
superseded-by: cadenz-orchestrate
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-orchestrate`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-lead` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-lead/workflow.md`.
