---
name: cadenz-from-ticket
keep-coding-instructions: true
description: 'Use when user says "from ticket", "pickup ticket", "pickup from Linear", "pickup from Jira", "work on this ticket", "start the GitHub issue", "ingest ticket", references an external ticket ID, "cadenz from-ticket", or invokes cadenz-from-ticket.'
allowed-paths:
  write: ["docs/**", ".cadenz/**"]
  read-only: ["src/**", "tests/**", "package.json"]
argument-hint: "<ticket-id-or-url>"
license: MIT
metadata:
  author: yabafre
  version: 7.3.2
---

Follow the instructions in `.cadenz/cadenz-from-ticket/workflow.md`.
