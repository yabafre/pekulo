---
name: cadenz-prd
keep-coding-instructions: true
description: 'Use when user says "create PRD", "generate PRD", "draft requirements", "product requirement", "write the prd", "cadenz prd", or invokes cadenz-prd. Headless mode available via --headless.'
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "[--headless]"
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-prd/workflow.md`.
