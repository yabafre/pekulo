# Spike — Encryption, Hardened Security, Rust, and E2EE

**Date:** 2026-11-26 · **Status:** proposal. Retained decisions will become ADRs via `cadenz-arch` (ADR-0019 onward).
**Read:** `docs/security.md`, `docs/architecture.md`, ADR-0003, ADR-0013, ADR-0015, ADR-0018, `apps/api/src/common/derive/*`.

---

## 0. One-line verdicts

| Topic                                      | Verdict                       | Why                                                                                                                                                                                                               |
| ------------------------------------------ | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Full E2EE**                              | **No**                        | Incompatible with Pekulo's core value: server-side Bridge sync while the user is offline, monthly email digest, categorization, verdict computation. A forgotten password = permanent data loss with no recovery. |
| **Per-user encryption + crypto-shredding** | **Yes, before public launch** | Protects against DB or backup leaks and makes account deletion effective even inside backups. Current data volume is tiny: this is the cheapest time to do it.                                                    |
| **Hardened security**                      | **Yes, ordered by risk**      | Risk #1 is not cryptography, it is cross-user data access (IDOR — currently a single API-side barrier).                                                                                                           |
| **Rust**                                   | **Not before 50 clients**     | Measured: the worst envisioned computation (Monte Carlo) takes 70–95 ms in Bun. Pekulo's latency comes from network and DB I/O, not CPU.                                                                          |
| **Targeted E2EE ("private vault")**        | **Later, optional**           | Useful for notes or documents the server never needs to read.                                                                                                                                                     |

---

## 1. What already exists

- TLS 1.2+ (Vercel, Caddy on Dokploy); HSTS preload planned for public launch.
- Supabase database encrypted at rest (AES-256 disk encryption).
- Bridge tokens kept on Bridge's side (Pekulo stores no banking credentials).
- Encrypted PWA offline cache (IndexedDB, key derived via Web Crypto), cleared on sign-out.
- Mobile tokens in Keychain (`AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`).
- Data isolation: `no-prisma-query-without-user-id` lint rule + mandatory `where: { userId }`; RLS enabled on 100% of tables, but **bypassed by the API's service role** (ADR-0013).
- CI checks: migration RLS audit, cascade-delete reachability, pre-commit secret scanning.
- PII scrubbing in error reporting (GlitchTip); backup restore drill.
- Signed Bridge webhook (HMAC); login rate limit (Supabase) and local rate limit on `bankAggregator.refreshConnection` _(corrected 2026-11-27: global per-user rate limit and CORS on `apps/api` are not yet mounted in `app.ts` — tracked in Lot A, `docs/triage-decision.md`)_.

**The real weakness:** anyone who obtains a database dump, a backup, or `DATABASE_URL` reads everything in plaintext (IBANs, transaction labels containing people's names, property addresses). Disk encryption only protects against physical disk theft.

---

## 2. E2EE: why not, and what to do instead

### 2.1 What would break

| Feature                                    | Server-side requirement                                 |
| ------------------------------------------ | ------------------------------------------------------- |
| Bridge sync (cron + webhook)               | Write transactions while the user is offline            |
| 1st-of-month digest email (13-7)           | Compute the verdict and send email without user present |
| Internal transfer rule, monthly aggregates | Read amounts and accounts                               |
| Categorization (Ollama / third-party API)  | Read transaction labels                                 |
| Customer support                           | Diagnose a reported issue                               |
| Account recovery                           | Forgotten password = lost key = lost data               |

`docs/security.md` ("Encryption strategy") had already ruled out zero-knowledge for these reasons. Research confirms this choice.

### 2.2 Marketing risk

Claiming "end-to-end encryption" while the server computes over the data would be **false** and constitutes deceptive commercial practice. What we can honestly claim is in §6.

### 2.3 Targeted E2EE (V2, optional)

A client-side encrypted "private vault" (key derived from a passkey or passphrase) for data the server **never** needs to read: free-form notes, documents (deeds, loan contracts), detailed personal goals. Strong premium differentiator without breaking the rest of the product.

---

## 3. Encryption recommendation: per-user key + crypto-shredding

### 3.1 Principle (envelope encryption)

```
KEK (master key, OUTSIDE DB)  ──encrypts──▶  User DEK (1 per account, in DB, wrapped)
User DEK                      ──encrypts──▶  sensitive fields for that user
```

- **KEK**: stored outside Postgres. First in a Dokploy environment variable (versioned `KEK_V1`, `KEK_V2`…), then in an EU-hosted KMS (Scaleway Key Manager, OVH KMS, or AWS KMS `eu-west-3`) when volume justifies it. Supabase warns against keeping keys in the same database as the data, and **pgsodium is being deprecated**: do not use it.
- **DEK**: 32 random bytes per user, stored wrapped by the KEK in a `user_keys` table (`user_id`, `wrapped_dek`, `kek_version`).
- **Algorithm**: AES-256-GCM via `node:crypto` (native in Bun) or XChaCha20-Poly1305 via libsodium. **Never** write custom cryptographic primitives.
- **Integration**: a Prisma extension encrypting on write and decrypting on read for listed fields, modeled on the existing `prefixed-ids` extension. Cost: a few microseconds per field.

### 3.2 Which fields to encrypt

| Encrypt                                         | Keep plaintext (and why)                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------- |
| IBANs, account numbers                          | Amounts: SQL aggregates, verdict, cron. Pseudonymous without identifiers. |
| Raw transaction labels (contain people's names) | Category, normalized merchant: filters and logos.                         |
| Real-estate addresses and notes                 | Valuation, loan, rent: calculations.                                      |
| Free-form notes, custom display names           | Dates, technical identifiers.                                             |

For an encrypted field that must support equality lookups (IBAN deduplication), add a **blind index** (HMAC-SHA-256 with a dedicated key).

### 3.3 The strong argument: crypto-shredding

On account deletion, **destroy the DEK**. Copies of the user's data remaining in backups (PITR, dumps) become unreadable. This cleanly answers the GDPR question "what about backups?" and gives a concrete trust statement: **"your deletion is permanent, even in our backups."**

### 3.4 Cost and timeline

M-to-L story (3–4 days): `user_keys` table, Prisma extension, migration of existing data (a few accounts today), DEK destruction inside account deletion (11-2), KEK rotation, tests. **Do this before public launch**: retroactively encrypting thousands of accounts is far riskier.

---

## 4. Hardened security — risk-ordered plan

### P0 — before taking payments (≤ Dec 14)

| Measure                                                                                                                                     | Risk mitigated                                                   | Size     |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------- |
| **Automated cross-user isolation tests**: for every oRPC route, user B tries to access user A's IDs → must fail                             | Cross-tenant leak (IDOR), risk #1 with a single API-side barrier | S–M      |
| **CI security pipeline**: dependency scanning (`osv-scanner`), static analysis (Semgrep or CodeQL), automated updates (Renovate/Dependabot) | Known vulnerability in a dependency                              | S        |
| **Signed Stripe webhook** with idempotent replay handling                                                                                   | Spoofed payments, double activation                              | in 13-2  |
| **HSTS preload, `security.txt`** _(corrected 2026-11-27: CSP already enforced in `apps/web/src/lib/security/headers.ts`, story 11-7)_       | XSS, hijacking                                                   | in 13-12 |
| **Tooled security review** before launch: Claude Security scan (`/claude-security`) + OWASP checklist                                       | Unseen vulnerabilities                                           | S        |
| Verify **Supabase backup tier** (PITR, retention) and hosting region                                                                        | Data loss, compliance                                            | XS       |

### P1 — before public launch (≤ Jan 1)

| Measure                                                                                                                                         | Size |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| **Per-user encryption + crypto-shredding** (§3)                                                                                                 | M–L  |
| **TOTP 2FA + alerts** (13-10). Supabase has offered **passkeys in beta since May 2026**: defer passkeys until GA                                | M    |
| **Visible security log** (logins, new device, export, bank connected/revoked, deletion), append-only per ADR-0001, + **"sign out all devices"** | M    |
| Tighter rate limits on export, bank linking, and password reset                                                                                 | S    |

### P2 — after 50 clients

- Second DB isolation layer: revisit ADR-0013 (non-privileged Postgres role + per-request RLS) if isolation tests reveal risk or when the team grows.
- Face ID / PIN lock on mobile + app-switcher blur.
- External penetration test (~€1.5–5k budget [H]) once revenue supports it, then a bug bounty program (e.g., YesWeHack).
- Targeted E2EE private vault (§2.3).

---

## 5. Rust: where, when, how

### 5.1 Measurement

The current projection engine (`compass-curve.ts`, `projection-curve.ts`, `hypothesis-gap.ts`) is under 100 lines per file and computes a deterministic trajectory in microseconds.

Benchmark of the **worst envisioned case** (Phase 3 PRD Monte Carlo scenarios) in Bun on the dev machine:

```
10,000 trajectories × 40 years × 12 months = 4,800,000 steps
→ 70–95 ms (2 runs)
```

Rust or WASM would drop this to ~10–20 ms **[H]**, an invisible gain for users that is slow to pay back. Real latency lives elsewhere: Postgres queries, Bridge calls, price providers (I/O).

### 5.2 Where Rust would genuinely make sense (later)

| Case                                                      | Real benefit                                                                                                                                                                                                                   | Trigger condition                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| **Shared projection engine** web + iOS + Android + server | **Single calculation codebase** across 4 surfaces, guaranteeing identical verdicts everywhere. The value is correctness more than speed. Tooling: `uniffi-bindgen-react-native` (Turbo native module) + `wasm-bindgen` for web | When offline calculation on mobile becomes necessary, or Monte Carlo ships |
| **On-device** computation for the E2EE vault              | Compute without the server seeing plaintext data                                                                                                                                                                               | If the E2EE vault is built                                                 |
| Very large file imports (multi-year CSV history)          | Fast parsing                                                                                                                                                                                                                   | If an import exceeds a few seconds, measured                               |

**Gotcha to know:** Hermes (React Native's JS engine) announced recent WebAssembly support, but nothing yet confirms production readiness in React Native. Mobile requires a **native module** (UniFFI), not WASM.

**Adoption rule:** adopt Rust only if (1) dashboard p95 exceeds 300 ms (PRD M1 target) **and** (2) a profile proves CPU rather than I/O is the bottleneck, or if a shared engine becomes a product need. Otherwise stay single-language (TypeScript): faster to iterate for a solo founder.

### 5.3 What NOT to build in Rust

Custom cryptography. Use `node:crypto` / WebCrypto / libsodium, which are native and audited.

---

## 6. What we can tell customers (honest and verifiable)

**Yes:**

- « Tes données sont chiffrées en transit et au repos. » _(Your data is encrypted in transit and at rest.)_
- « Tes informations les plus sensibles (IBAN, libellés, adresses) sont chiffrées avec une clé propre à ton compte, stockée séparément. » _(once §3 ships)_
- « Quand tu supprimes ton compte, ta clé est détruite : tes données deviennent illisibles, même dans nos sauvegardes. » _(once §3 ships)_
- « Accès bancaire en lecture seule via Bridge, établissement agréé ACPR, révocable en un clic. »
- « Double authentification disponible. » _(once 13-10 ships)_

**No:**

- "End-to-end encryption."
- "Even we cannot read your data."
- "Bank-grade security" (empty cliché — avoid).

---

## 7. Stories to add to Epic 13

| Story | Scope                                                                   | Size | Target |
| ----- | ----------------------------------------------------------------------- | ---- | ------ |
| 13-15 | Per-user encryption (envelope) + crypto-shredding + KEK rotation        | M–L  | Jan 1  |
| 13-16 | Automated cross-user isolation tests across all oRPC routes             | S–M  | Dec 14 |
| 13-17 | CI security pipeline (dependencies, static analysis, automated updates) | S    | Dec 14 |
| 13-18 | Visible security log + sign out all devices                             | M    | Jan 1  |

**Total Epic 13 load:** ~18 stories, ~30 dev days [H] over 9 weeks, in parallel with acquisition. If schedule slips, cut order is: 13-18, 13-8 (shareable card), 13-6 (public calculator). P0 security and 13-15 do not slip.

**Next Cadenz step:** `cadenz-arch` to formalize ADR-0019 (per-user encryption) and the Rust adoption rule, then `cadenz-epics` for Epic 13.

---

## Sources

- Supabase, passkeys (beta, May 2026): https://supabase.com/changelog/46458-passkeys-for-supabase-auth-beta · https://supabase.com/docs/guides/auth/passkeys
- Supabase, pgsodium deprecation and Vault: https://supabase.com/docs/guides/database/extensions/pgsodium · https://supabase.com/blog/supabase-vault
- React Native 0.84, Hermes V1: https://reactnative.dev/blog/2026/02/11/react-native-0.84
- Rust in React Native (UniFFI): https://hacks.mozilla.org/2024/12/introducing-uniffi-for-react-native-rust-powered-turbo-modules/ · https://jhugman.github.io/uniffi-bindgen-react-native/print.html
- Benchmark: `mc-bench.ts` run on 2026-11-26 with Bun 1.3.13 (local version, unversioned session scratchpad)
