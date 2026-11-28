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
// When the dry run reports `legacy=0`, remove ADVISORY_LEGACY_DECRYPTION_KEY.
import { Client } from "pg";
import { config as dotenvConfig } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "../src/config/env";
import { createAdvisoryEncryptor } from "../src/modules/advisory/advisory-encryption";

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
  await client.connect();
  try {
    // Cross-user by design (ops migration); raw SQL selects only id + payload.
    const { rows } = await client.query<{ id: string; encrypted_payload: string }>(
      `SELECT id, encrypted_payload FROM advisory_sessions ORDER BY created_at`,
    );
    const legacy = rows.filter((row) => encryptor.isLegacy(row.encrypted_payload));
    console.log(`[advisory-reencrypt] total=${rows.length} legacy=${legacy.length} apply=${APPLY}`);
    if (legacy.length === 0) return 0;
    if (!env.ADVISORY_LEGACY_DECRYPTION_KEY) {
      console.error(
        "[advisory-reencrypt] legacy rows found but ADVISORY_LEGACY_DECRYPTION_KEY is not set",
      );
      return 1;
    }

    let failed = 0;
    const upgrades: { id: string; payload: string }[] = [];
    for (const row of legacy) {
      try {
        const upgraded = encryptor.reencrypt(row.encrypted_payload);
        if (upgraded) upgrades.push({ id: row.id, payload: upgraded });
      } catch {
        failed += 1;
      }
    }
    console.log(`[advisory-reencrypt] decryptable=${upgrades.length} undecryptable=${failed}`);
    if (!APPLY) return failed === 0 ? 0 : 1;

    await client.query("BEGIN");
    try {
      for (const upgrade of upgrades) {
        // oxlint-disable-next-line no-await-in-loop -- serial inside one transaction, bounded by row count
        await client.query(`UPDATE advisory_sessions SET encrypted_payload = $1 WHERE id = $2`, [
          upgrade.payload,
          upgrade.id,
        ]);
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    }
    console.log(`[advisory-reencrypt] rewrote=${upgrades.length}`);
    return failed === 0 ? 0 : 1;
  } finally {
    await client.end();
  }
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(
      `[advisory-reencrypt] failed: ${err instanceof Error ? err.constructor.name : typeof err}`,
    );
    process.exit(1);
  },
);
