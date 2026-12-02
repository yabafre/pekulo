// iban-blind-index-lib.ts — testable core for the one-shot story 13-2
// migration of accounts.provider_account_key `iban:<raw>` → `iban_hmac:<hex>`
// (ADR-0019 Step 1, NFR-14). Row ids, user ids and IBANs are never logged —
// counts only.
import type { AccountKeyBlindIndex } from "../src/modules/accounts/account-key-blind-index";

interface BlindIndexQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface BlindIndexDbClient {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<BlindIndexQueryResult<T>>;
}

interface RunIbanBlindIndexOptions {
  client: BlindIndexDbClient;
  index: AccountKeyBlindIndex;
  apply: boolean;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

interface IbanBlindIndexSummary {
  exitCode: number;
  legacy: number;
  conflicts: number;
  rewrote: number;
}

export async function runIbanBlindIndex(
  options: RunIbanBlindIndexOptions,
): Promise<IbanBlindIndexSummary> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;

  // Cross-user by design (ops migration); raw SQL selects only what the
  // rewrite needs.
  const { rows } = await options.client.query<{
    id: string;
    user_id: string;
    provider: string | null;
    provider_account_key: string;
  }>(
    `SELECT id, user_id, provider, provider_account_key FROM accounts WHERE provider_account_key LIKE 'iban:%' ORDER BY created_at`,
  );

  log(`[iban-blind-index] legacy=${rows.length} apply=${options.apply}`);
  if (rows.length === 0) {
    return { exitCode: 0, legacy: 0, conflicts: 0, rewrote: 0 };
  }

  let rewrote = 0;
  let conflicts = 0;
  const seenTargets = new Set<string>();
  for (const row of rows) {
    const next = options.index.toStoredKey(row.user_id, row.provider_account_key);
    const targetKey = `${row.user_id}\0${row.provider ?? ""}\0${next}`;
    // A blind-indexed twin already exists for this user (or another legacy row
    // in this batch normalizes to the same digest). Exclude `id <> $4` so a
    // concurrent in-place live rekey of THIS row does not register as a
    // self-conflict — the CAS UPDATE below turns it into a clean no-op.
    // oxlint-disable-next-line no-await-in-loop -- serial by design: bounded ops migration, one row at a time
    const twin = await options.client.query(
      `SELECT 1 FROM accounts WHERE user_id = $1 AND provider IS NOT DISTINCT FROM $2 AND provider_account_key = $3 AND id <> $4`,
      [row.user_id, row.provider, next, row.id],
    );
    if (twin.rows.length > 0 || seenTargets.has(targetKey)) {
      conflicts += 1;
      continue;
    }
    seenTargets.add(targetKey);

    if (!options.apply) continue;

    // Compare-and-swap on the old key: a concurrent live resolve that already
    // rewrote the row makes this a no-op. A TOCTOU 23505 (concurrent twin
    // insert/rekey between SELECT 1 and UPDATE) is counted as a conflict rather
    // than aborting the remaining rows.
    try {
      // oxlint-disable-next-line no-await-in-loop -- serial by design: bounded ops migration, one row at a time
      const res = await options.client.query(
        `UPDATE accounts SET provider_account_key = $1, updated_at = now() WHERE id = $2 AND provider_account_key = $3`,
        [next, row.id, row.provider_account_key],
      );
      rewrote += res.rowCount ?? 0;
    } catch (err) {
      if ((err as { code?: string } | null)?.code === "23505") {
        conflicts += 1;
        continue;
      }
      throw err;
    }
  }

  log(`[iban-blind-index] rewrote=${rewrote} conflicts=${conflicts}`);
  if (conflicts > 0) {
    error(
      `[iban-blind-index] ${conflicts} legacy account(s) already have a blind-indexed twin — merge them manually`,
    );
  }
  return { exitCode: conflicts === 0 ? 0 : 1, legacy: rows.length, conflicts, rewrote };
}
