// advisory-reencrypt.ts — one-shot migration for story 13-1 (ADR-0019 Step 1).
//
// Rewrites every pre-13-1 advisory_sessions.encrypted_payload (legacy
// `iv:tag:ct`, sealed with the old SUPABASE_SERVICE_ROLE_KEY-derived key) into
// the versioned `v1:<keyId>:…` format sealed with ADVISORY_ENCRYPTION_KEY.
// Requires ADVISORY_LEGACY_DECRYPTION_KEY = the old service-role secret.
// Row ids and user ids are never printed — counts only.
//
// Usage (from the repo root):
//   bun --filter='@pekulo/api' run db:advisory-reencrypt            # DRY RUN (default)
//   bun --filter='@pekulo/api' run db:advisory-reencrypt --apply    # rewrite rows
// When the dry run reports `legacy=0 invalid=0`, remove ADVISORY_LEGACY_DECRYPTION_KEY.
import { Client } from "pg";
import { config as dotenvConfig } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadEnv } from "../src/config/env";
import { createAdvisoryEncryptor } from "../src/modules/advisory/advisory-encryption";
import { runAdvisoryReencrypt } from "./advisory-reencrypt-lib";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");
for (const filename of [".env.local", ".env"]) {
  const result = dotenvConfig({ path: resolve(REPO_ROOT, filename) });
  if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") {
    console.warn(`[advisory-reencrypt] dotenv failed to load ${filename}: ${result.error.message}`);
  }
}

const APPLY = process.argv.includes("--apply");

async function main(): Promise<number> {
  const env = loadEnv();
  const encryptor = createAdvisoryEncryptor({
    keyHex: env.ADVISORY_ENCRYPTION_KEY,
    legacySecret: env.ADVISORY_LEGACY_DECRYPTION_KEY,
  });
  const client = new Client({ connectionString: env.DATABASE_URL });
  try {
    await client.connect();
    const summary = await runAdvisoryReencrypt({
      client,
      encryptor,
      hasLegacyKey: Boolean(env.ADVISORY_LEGACY_DECRYPTION_KEY),
      apply: APPLY,
    });
    return summary.exitCode;
  } finally {
    await client.end().catch(() => {});
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    if (err instanceof ConfigError) {
      const fields = Object.keys(err.fieldErrors).join(",");
      console.error(`[advisory-reencrypt] failed: ConfigError (${fields || "invalid env"})`);
    } else {
      console.error(
        `[advisory-reencrypt] failed: ${err instanceof Error ? err.constructor.name : typeof err}`,
      );
    }
    process.exit(1);
  },
);
