---
name: cadenz-arch-audit
keep-coding-instructions: true
description: 'Use when user says "audit architecture", "find shallow modules", "deepen modules", "deletion test", "depth analysis", "leverage analysis", "scan for refactor opportunities", "improve codebase architecture", "pass-through wrappers", "audit module depth", "cadenz arch audit", or invokes cadenz-arch-audit. Surfaces deepening candidates in an existing codebase — produces a report and HALTs; never auto-refactors.'
argument-hint: "[area or module to audit]"
allowed-tools: "Read Grep Glob Bash Agent"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.2
superseded-by: cadenz-arch
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-arch`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-arch-audit` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-arch-audit/workflow.md`.
