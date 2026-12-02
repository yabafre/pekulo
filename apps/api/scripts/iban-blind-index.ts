// iban-blind-index.ts — one-shot migration for story 13-2 (ADR-0019 Step 1).
//
// Rewrites every pre-13-2 accounts.provider_account_key `iban:<raw IBAN>` to
// the user-scoped blind index `iban_hmac:<hex>` computed with IBAN_HMAC_KEY.
// Live Bridge refreshes already migrate the rows they touch (dual-read in
// accounts.service.ts); this command covers dormant accounts.
// Row ids, user ids and IBANs are never printed — counts only.
//
// Usage (from the repo root):
//   bun --filter='@pekulo/api' run db:iban-blind-index            # DRY RUN (default)
//   bun --filter='@pekulo/api' run db:iban-blind-index --apply    # rewrite rows
// When the dry run reports `legacy=0`, the dual-read can be removed (story 14-16).
import { Client } from "pg";
import { config as dotenvConfig } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, loadEnv } from "../src/config/env";
import { createAccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";
import { runIbanBlindIndex } from "./iban-blind-index-lib";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..", "..");
for (const filename of [".env.local", ".env"]) {
  const result = dotenvConfig({ path: resolve(REPO_ROOT, filename) });
  if (result.error && (result.error as NodeJS.ErrnoException).code !== "ENOENT") {
    console.warn(`[iban-blind-index] dotenv failed to load ${filename}: ${result.error.message}`);
  }
}

const APPLY = process.argv.includes("--apply");

async function main(): Promise<number> {
  const env = loadEnv();
  const index = createAccountKeyBlindIndex(env.IBAN_HMAC_KEY);
  const client = new Client({ connectionString: env.DATABASE_URL });
  try {
    await client.connect();
    const summary = await runIbanBlindIndex({ client, index, apply: APPLY });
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
      console.error(`[iban-blind-index] failed: ConfigError (${fields || "invalid env"})`);
    } else {
      console.error(
        `[iban-blind-index] failed: ${err instanceof Error ? err.constructor.name : typeof err}`,
      );
    }
    process.exit(1);
  },
);
