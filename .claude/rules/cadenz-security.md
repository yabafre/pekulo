---
paths:
  - "src/**"
  - "app/**"
  - "server/**"
  - "api/**"
---

# Cadenz Security-First Engineering Rules

- Validate and sanitize untrusted inputs at system boundaries (HTTP, CLI args, file paths, webhooks).
- Never concatenate untrusted strings into SQL, shell commands, or HTML sinks; use parameterized APIs or array-arg `spawn`.
- Never commit secrets, API keys, tokens, or private keys; read credentials from environment or secret stores.
- Fail closed on auth/authz checks and verify tenant/resource ownership on every mutation.
