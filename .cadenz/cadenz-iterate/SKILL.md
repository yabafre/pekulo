---
name: cadenz-iterate
keep-coding-instructions: true
description: 'Use when user says "iterate", "rework", "after merge", "post-ship", "what now after merge", "we shipped X, now we need Y", "address the gap", or invokes cadenz-iterate. Routes a post-ship delta to the right downstream skill — does not implement the change itself.'
argument-hint: "[short delta description]"
allowed-tools: "Read Grep Glob Bash"
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
disable-model-invocation: true
license: MIT
metadata:
  author: yabafre
  version: 7.6.1
superseded-by: cadenz-build
---

> **Compatibility alias (v7.5):** Superseded by `cadenz-build`. Automatic model routing is disabled (`disable-model-invocation: true`); explicit `/cadenz-iterate` invocation remains supported through v7.x and is scheduled for retirement in v8.0 (see `.cadenz/retired.toml`).

Follow the instructions in `.cadenz/cadenz-iterate/workflow.md`.
