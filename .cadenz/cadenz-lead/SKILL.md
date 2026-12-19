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
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-lead/workflow.md`.
