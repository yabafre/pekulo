---
name: cadenz-review
keep-coding-instructions: true
context: fork
description: 'Use when user says "review code", "run review", "cadenz review", or invokes cadenz-review.'
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[story-key]"
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
---

Follow the instructions in `.cadenz/cadenz-review/workflow.md`.
