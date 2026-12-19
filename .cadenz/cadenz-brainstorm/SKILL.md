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
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-brainstorm/workflow.md`.
