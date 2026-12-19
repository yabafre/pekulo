---
name: cadenz-ship
keep-coding-instructions: true
description: 'Use when user says "ship", "sprint pr", "pre-push", "cadenz ship", "open the umbrella PR", "end of sprint", "composite review", or invokes cadenz-ship. Only runs from the main project on the base branch — never from inside a worktree. HALTs before push.'
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
superseded-by: cadenz-build
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-build`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-ship` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-ship/workflow.md`.
