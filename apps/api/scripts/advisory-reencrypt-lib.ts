// advisory-reencrypt-lib.ts — testable core for the one-shot story 13-1
// advisory_sessions legacy → v1 re-encryption script (ADR-0019 Step 1).
// Row ids and user ids are never logged — counts only.
import type { AdvisoryEncryptor } from "../src/modules/advisory/advisory-encryption";

export interface ReencryptQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface ReencryptDbClient {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<ReencryptQueryResult<T>>;
}

export interface RunAdvisoryReencryptOptions {
  client: ReencryptDbClient;
  encryptor: AdvisoryEncryptor;
  hasLegacyKey: boolean;
  apply: boolean;
  log?: (line: string) => void;
  error?: (line: string) => void;
}

export interface ReencryptSummary {
  exitCode: number;
  total: number;
  legacy: number;
  invalid: number;
  decryptable: number;
  undecryptable: number;
  rewrote: number;
}

function isCurrentV1Payload(payload: string, keyId: string): boolean {
  const parts = payload.split(":");
  return parts.length === 5 && parts[0] === "v1" && parts[1] === keyId;
}

export async function runAdvisoryReencrypt(
  options: RunAdvisoryReencryptOptions,
): Promise<ReencryptSummary> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;

  // Cross-user by design (ops migration); raw SQL selects only id + payload.
  const { rows } = await options.client.query<{ id: string; encrypted_payload: string }>(
    `SELECT id, encrypted_payload FROM advisory_sessions ORDER BY created_at`,
  );

  const legacy: { id: string; encrypted_payload: string }[] = [];
  let invalid = 0;
  for (const row of rows) {
    if (options.encryptor.isLegacy(row.encrypted_payload)) {
      legacy.push(row);
    } else if (!isCurrentV1Payload(row.encrypted_payload, options.encryptor.keyId)) {
      invalid += 1;
    }
  }

  log(
    `[advisory-reencrypt] total=${rows.length} legacy=${legacy.length} invalid=${invalid} apply=${options.apply}`,
  );

  if (legacy.length === 0) {
    return {
      exitCode: invalid === 0 ? 0 : 1,
      total: rows.length,
      legacy: 0,
      invalid,
      decryptable: 0,
      undecryptable: 0,
      rewrote: 0,
    };
  }

  if (!options.hasLegacyKey) {
    error("[advisory-reencrypt] legacy rows found but ADVISORY_LEGACY_DECRYPTION_KEY is not set");
    return {
      exitCode: 1,
      total: rows.length,
      legacy: legacy.length,
      invalid,
      decryptable: 0,
      undecryptable: legacy.length,
      rewrote: 0,
    };
  }

  let undecryptable = 0;
  const upgrades: { id: string; previousPayload: string; payload: string }[] = [];
  for (const row of legacy) {
    try {
      const upgraded = options.encryptor.reencrypt(row.encrypted_payload);
      if (upgraded) {
        upgrades.push({ id: row.id, previousPayload: row.encrypted_payload, payload: upgraded });
      }
    } catch {
      undecryptable += 1;
    }
  }

  log(`[advisory-reencrypt] decryptable=${upgrades.length} undecryptable=${undecryptable}`);

  if (!options.apply || upgrades.length === 0) {
    return {
      exitCode: undecryptable === 0 && invalid === 0 ? 0 : 1,
      total: rows.length,
      legacy: legacy.length,
      invalid,
      decryptable: upgrades.length,
      undecryptable,
      rewrote: 0,
    };
  }

  let rewrote = 0;
  await options.client.query("BEGIN");
  try {
    for (const upgrade of upgrades) {
      // oxlint-disable-next-line no-await-in-loop -- serial inside one transaction, bounded by row count
      const res = await options.client.query(
        `UPDATE advisory_sessions SET encrypted_payload = $1 WHERE id = $2 AND encrypted_payload = $3`,
        [upgrade.payload, upgrade.id, upgrade.previousPayload],
      );
      rewrote += res.rowCount ?? 0;
    }
    await options.client.query("COMMIT");
  } catch (err) {
    await options.client.query("ROLLBACK").catch(() => {});
    throw err;
  }

  log(`[advisory-reencrypt] rewrote=${rewrote}`);
  return {
    exitCode: undecryptable === 0 && invalid === 0 ? 0 : 1,
    total: rows.length,
    legacy: legacy.length,
    invalid,
    decryptable: upgrades.length,
    undecryptable,
    rewrote,
  };
}
