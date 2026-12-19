---
name: cadenz-debug
keep-coding-instructions: true
description: 'Use when user says "debug", "diagnose", "troubleshoot", "why is X failing", "find the root cause", "feedback loop", "hypothesise", "cadenz debug", or invokes cadenz-debug. Also invoked from cadenz-dev on persistent test red (≥3 failed attempts) and from cadenz-review on findings that need root-cause investigation.'
allowed-tools: Read Edit Bash Grep Glob Agent
allowed-paths:
  write: ["src/**", "tests/**", "package.json", "docs/**", ".cadenz/**"]
  read-only: ["docs/prd.md", "docs/architecture.md"]
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-debug/workflow.md`.
