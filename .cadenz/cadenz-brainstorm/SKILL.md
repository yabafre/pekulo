---
name: cadenz-brainstorm
keep-coding-instructions: true
description: 'Use when user says "brainstorm", "ideate", "generate ideas", "divergent thinking", or invokes cadenz-brainstorm. Horizontal — invokable at any phase.'
when_to_use: 'Use when user says "brainstorm", "help me ideate", "explore ideas". Runs before cadenz-analyze when the idea is still fuzzy.'
argument-hint: "[topic]"
allowed-tools: Read Write Edit Glob Grep Bash TaskCreate TaskUpdate
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
disable-model-invocation: true
superseded-by: cadenz-forge
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-forge`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-brainstorm` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-brainstorm/workflow.md`.
