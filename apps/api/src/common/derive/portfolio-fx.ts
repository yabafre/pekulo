// Pure FX-aware portfolio aggregator. Port of apps/web/src/lib/derive-portfolio-fx.ts.
//
// Diffs vs brownfield:
//   - `fxSource: 'live' | 'fallback'` field added (NFR-19 transparency —
//     brownfield silently used 1:1 when rates were null, callers had to
//     read `fxAvailable` instead). Kept `fxAvailable` for back-compat.
//   - HOLDING_CURRENCIES whitelist (validator-side) — the FxRates shape
//     restricts foreign keys to currencies we model.
//   - convertToBase inlined as a private helper (brownfield re-exported it
//     from a fx-types module; here the helper is local and pure).
//
// Pure rules (AC-8):
//   - No `fetch`, no Prisma, no `Date.now()`, no `@opentelemetry/*` imports.
//   - All inputs by argument (accounts, holdings, rates, base).

import type {
  Account,
  FxRates,
  Holding,
  HoldingCurrency,
  PortfolioSnapshotFx,
} from "@pekulo/validators";

// INVARIANT: mirror of common/derive/holding-pnl.ts#convertToBase — keep in sync.
// Shared with holding-pnl.ts (which keeps its private mirror) and with the
// advisory snapshot engine. Both copies are pure and identical; keep them in
// sync if the FX rule changes.
export function convertToBase(amount: number, from: HoldingCurrency, rates: FxRates): number {
  if (from === rates.base) return amount;
  const r = rates.rates[from];
  if (typeof r !== "number" || !Number.isFinite(r) || r <= 0) return amount; // unknown/invalid rate → identity (best-effort, mirrors brownfield)
  return amount / r;
}

/**
 * Compute portfolio aggregates with FX normalisation.
 * - Per-row values (account.cashBalance, holding.lastPrice) keep their native
 *   currency in the returned `accounts` and `holdings` arrays — they are
 *   passed through by reference (no copy, no reshape).
 * - KPIs (capitalTotal, cash, invested, marketValue, pnl) and `byAccount[].total`
 *   are aggregated AFTER conversion to `base`.
 * - When `rates` is null or any holding/account currency lacks a positive rate,
 *   affected rows fall back to identity (1:1), `missingCurrencies` lists every
 *   missing foreign currency (deduplicated, sorted), `fxAvailable` is false,
 *   and `fxSource` flips to `'fallback'` (NFR-19 transparency).
 */
export function computeSnapshotFx(
  accounts: Account[],
  holdings: Holding[],
  rates: FxRates | null,
  base: HoldingCurrency = "EUR",
): PortfolioSnapshotFx {
  const missingSet = new Set<HoldingCurrency>();

  const conv = (amount: number, from: HoldingCurrency): number => {
    if (from === base) return amount;
    if (!rates) {
      missingSet.add(from);
      return amount;
    }
    const r = rates.rates[from];
    if (typeof r !== "number" || !Number.isFinite(r) || r <= 0) {
      missingSet.add(from);
      return amount;
    }
    return convertToBase(amount, from, rates);
  };

  const cash = accounts.reduce(
    (acc, a) => acc + conv(a.cashBalance, a.currency as HoldingCurrency),
    0,
  );

  // Pre-group holdings by accountId in O(H) so byAccount totals stay O(A + H)
  // instead of O(A × H). Same pass also feeds the invested + marketValue
  // reduces below (single iteration over holdings).
  const holdingsByAccount = new Map<string, Holding[]>();
  let invested = 0;
  let marketValue = 0;
  for (const h of holdings) {
    invested += conv(h.quantity * h.avgCost, h.currency);
    marketValue += conv(h.quantity * h.lastPrice, h.currency);
    const bucket = holdingsByAccount.get(h.accountId);
    if (bucket) bucket.push(h);
    else holdingsByAccount.set(h.accountId, [h]);
  }
  const capitalTotal = cash + marketValue;
  const pnl = marketValue - invested;

  const byAccount = accounts.map((a) => {
    const cashBase = conv(a.cashBalance, a.currency as HoldingCurrency);
    const holdingValueBase = (holdingsByAccount.get(a.id) ?? []).reduce(
      (sum, h) => sum + conv(h.quantity * h.lastPrice, h.currency),
      0,
    );
    return {
      accountId: a.id,
      label: a.label,
      total: cashBase + holdingValueBase,
    };
  });

  const missingCurrencies = Array.from(missingSet).sort();
  const hasFallback = rates === null || missingCurrencies.length > 0;

  return {
    accounts,
    holdings,
    kpi: { capitalTotal, cash, invested, marketValue, pnl },
    byAccount,
    fxBase: base,
    fxAsOf: rates?.date ?? null,
    fxAvailable: !hasFallback,
    fxSource: hasFallback ? "fallback" : "live",
    missingCurrencies,
  };
}
