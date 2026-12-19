---
name: cadenz-arch
keep-coding-instructions: true
description: 'Use when user says "create architecture", "technical architecture", "solution design", "system design", "design the architecture", or invokes cadenz-arch. Runs between PRD and Epics.'
allowed-tools: Read Write Edit Glob Grep Bash Agent TaskCreate TaskUpdate
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.1
---

Follow the instructions in `.cadenz/cadenz-arch/workflow.md`.
