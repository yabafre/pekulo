---
name: cadenz-retro
keep-coding-instructions: true
context: fork
description: 'Use when user says "retro", "retrospective", "epic done — what did we learn", "cadenz retro", or invokes cadenz-retro. Runs after the last story of an epic ships.'
when_to_use: 'Use when user says "retro", "retrospective", "review the epic".'
argument-hint: "[epic-number]"
allowed-tools: Read Write Edit Glob Grep Bash Agent TaskCreate TaskUpdate
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-retro/workflow.md`.
