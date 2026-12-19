---
name: cadenz-receive-review
keep-coding-instructions: true
description: 'Use when receiving code review feedback or when cadenz-dev hands back review comments to address. Invoked from cadenz-dev after cadenz-review reports issues, or standalone when user pastes external review feedback (PR comments, GitHub thread, senior engineer Slack message). Triggers on phrases like "address review", "address PR comments", "fix the review feedback", "the reviewer said", "received PR comments".'
allowed-tools: Read Edit Bash Grep Glob Agent
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
disable-model-invocation: true
superseded-by: cadenz-review
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-review`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-receive-review` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-receive-review/workflow.md`.
