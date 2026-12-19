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
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-ship/workflow.md`.
