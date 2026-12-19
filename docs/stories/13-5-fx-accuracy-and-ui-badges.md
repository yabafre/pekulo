---
story_key: 13-5-fx-accuracy-and-ui-badges
epic: 13
ticket: "#175"
branch: feature/175-13-5-fx-accuracy-and-ui-badges
status: done
stepsCompleted: [1, 2, 3, 4, 5, 6, 7, 8]
---

# Story: 13-5-fx-accuracy-and-ui-badges — Fix multi-currency FX conversion on web/mobile Portfolio and surface fallback warning badges

**Epic:** Epic 13 — Pre-sale security, GDPR & financial accuracy hardening
**Ticket:** #175
**Branch:** `feature/175-13-5-fx-accuracy-and-ui-badges`
**Status:** `done`

## User Story

**As an** investor holding USD, GBP, or CHF assets, **I want** my portfolio totals converted accurately to EUR on both web and mobile — and a clear warning whenever any currency falls back to 1:1 — **so that** my displayed net worth is never silently distorted.

## Acceptance Criteria

- **AC-1 (Per-currency missing rate triggers fallback):** **Given** a portfolio containing a `USD` holding or account when the FX rate for `USD` is absent or non-positive (even if `GBP` or `CHF` rates are available), **When** the portfolio FX snapshot is computed, **Then** the snapshot reports `fxSource: "fallback"`, `fxAvailable: false`, and `missingCurrencies: ["USD"]` (deduplicated and sorted alphabetically). Conversely, **Given** an EUR-only portfolio with the same partial rate table missing `USD`, **When** the snapshot is computed, **Then** `fxSource` stays `"live"`, `fxAvailable` is `true`, and `missingCurrencies` is `[]`.
- **AC-2 (EUR parity across web Portefeuille, mobile Portefeuille, and Dashboard):** **Given** a user with `USD`, `GBP`, or `CHF` holdings and live ECB rates, **When** they open `/dashboard/portefeuille` on web or the Portefeuille tab on mobile, **Then** total portfolio value, asset-class allocation (`ETF` / `Actions` / `Crypto`), per-holding market value, and unrealised P&L reflect EUR-converted values matching the Dashboard overview, while unit prices display in each holding's native currency.
- **AC-3 (Accessible FX fallback warning banner on web & mobile):** **Given** an active 1:1 FX fallback state (`fx.source === "fallback"` or `fx.source === "unavailable"`), **When** the user views Dashboard (`Cap`) or `Portefeuille` on web or mobile, **Then** a visible, accessible warning banner announces approximate 1:1 EUR conversion (and lists the affected currencies whenever `missingCurrencies` is non-empty). When live or cached real rates are active (`"live"` or `"stale"`), no 1:1 warning banner is displayed.
- **AC-4 (Quality, accessibility & regression gates):** **Given** the complete implementation across validators, contracts, API, web, and mobile, **When** unit tests, automated accessibility scans, lint, and type checks run, **Then** every gate exits 0 with zero regressions and the web fallback banner is visually verified in a live browser pass.

## Tasks

- [x] **Task 1: Extend `@pekulo/validators` schemas and `@pekulo/contracts` `holdings.getSnapshot`** [AC: AC-1, AC-2]

1. Edit `packages/validators/src/holdings/holdings.schemas.ts`:
   - Add `missingCurrencies: z.array(z.enum(HOLDING_CURRENCIES))` to `portfolioSnapshotFxSchema`.
   - Append `portfolioHoldingSnapshotSchema`, `portfolioViewSnapshotSchema`, and their inferred types (`PortfolioHoldingSnapshot`, `PortfolioViewSnapshot`) immediately after `holdingPnlSchema`:

   ```ts
   export const portfolioSnapshotFxSchema = z.object({
     accounts: z.array(accountSchema),
     holdings: z.array(holdingSchema),
     kpi: z.object({
       capitalTotal: z.number(),
       cash: z.number(),
       invested: z.number(),
       marketValue: z.number(),
       pnl: z.number(),
     }),
     byAccount: z.array(
       z.object({
         accountId: z.string().min(1),
         label: z.string().min(1),
         total: z.number(),
       }),
     ),
     fxBase: z.enum(HOLDING_CURRENCIES),
     fxAsOf: z
       .string()
       .regex(/^\d{4}-\d{2}-\d{2}$/, "fxAsOf must be YYYY-MM-DD")
       .nullable(),
     fxAvailable: z.boolean(),
     fxSource: fxSourceSchema,
     missingCurrencies: z.array(z.enum(HOLDING_CURRENCIES)),
   });
   export type PortfolioSnapshotFx = z.infer<typeof portfolioSnapshotFxSchema>;

   export const portfolioHoldingSnapshotSchema = z.object({
     holding: holdingSchema,
     marketValueEur: z.number(),
     investedEur: z.number(),
     pnl: holdingPnlSchema,
   });
   export type PortfolioHoldingSnapshot = z.infer<typeof portfolioHoldingSnapshotSchema>;

   export const portfolioViewSnapshotSchema = z.object({
     holdings: z.array(portfolioHoldingSnapshotSchema),
     totals: z.object({
       marketValueEur: z.number(),
       investedEur: z.number(),
       pnlEur: z.number(),
       pnlPct: z.number(),
     }),
     byKind: z.object({
       etf: z.number(),
       action: z.number(),
       crypto: z.number(),
       autre: z.number(),
     }),
     fx: z.object({
       source: fxSourceSchema,
       asOf: z
         .string()
         .regex(/^\d{4}-\d{2}-\d{2}$/, "asOf must be YYYY-MM-DD")
         .nullable(),
       missingCurrencies: z.array(z.enum(HOLDING_CURRENCIES)),
     }),
   });
   export type PortfolioViewSnapshot = z.infer<typeof portfolioViewSnapshotSchema>;
   ```

2. Edit `packages/validators/src/dashboard/dashboard.schemas.ts`:
   - Import `HOLDING_CURRENCIES` from `"../holdings"` and add `missingCurrencies` (default `[]`) to `dashboardOverviewSchema.fx`:

   ```ts
   import { fxSourceSchema, HOLDING_CURRENCIES } from "../holdings";
   ```

   ```ts
   export const dashboardOverviewSchema = z.object({
     totalWealthEur: z.number(),
     composition: dashboardCompositionSchema,
     compass: dashboardCompassSchema.nullable(),
     fx: z.object({
       source: fxSourceSchema,
       asOf: z
         .string()
         .regex(/^\d{4}-\d{2}-\d{2}$/, "asOf must be YYYY-MM-DD")
         .nullable(),
       missingCurrencies: z.array(z.enum(HOLDING_CURRENCIES)).default([]),
     }),
     recentActivity: z.array(dashboardActivitySchema),
   });
   ```

3. Edit `packages/contracts/src/holdings/holdings.contract.ts`:
   - Import `z` from `"@pekulo/zod"` and `portfolioViewSnapshotSchema` from `"@pekulo/validators"`.
   - Add `getSnapshot: oc.input(z.void()).output(portfolioViewSnapshotSchema)` to `holdingsContractV1`:

   ```ts
   import { oc } from "@orpc/contract";
   import { z } from "@pekulo/zod";
   import {
     closeHoldingInputSchema,
     closeHoldingOutputSchema,
     createHoldingInputSchema,
     derivedHoldingSchema,
     getDerivedHoldingInputSchema,
     holdingLotSchema,
     holdingSchema,
     listHoldingsInputSchema,
     listHoldingsOutputSchema,
     portfolioViewSnapshotSchema,
     recordLotInputSchema,
   } from "@pekulo/validators";
   ```

   ```ts
     list: oc.input(listHoldingsInputSchema).output(listHoldingsOutputSchema),
     getSnapshot: oc.input(z.void()).output(portfolioViewSnapshotSchema),
     getDerived: oc
       .errors({ HOLDING_NOT_FOUND: holdingNotFoundError })
       .input(getDerivedHoldingInputSchema)
       .output(derivedHoldingSchema),
   ```

- Run: `bun --filter=@pekulo/validators run typecheck && bun --filter=@pekulo/contracts run typecheck`
- Expected: zero TypeScript errors, exit 0.
- Commit: `git add packages/validators/src/holdings/holdings.schemas.ts packages/validators/src/dashboard/dashboard.schemas.ts packages/contracts/src/holdings/holdings.contract.ts && git commit -m "feat(#175): add missingCurrencies and holdings.getSnapshot contract"`

---

- [x] **Task 2: Fix per-currency missing-rate detection in `computeSnapshotFx`** [AC: AC-1]

1. Edit `apps/api/src/common/derive/portfolio-fx.ts` — replace `computeSnapshotFx` with the full implementation below that tracks every missing foreign currency on accounts and holdings, sorts them deterministically, and flips `fxSource` to `"fallback"` (and `fxAvailable` to `false`) whenever `missingCurrencies.length > 0` or `rates === null`:

   ```ts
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
       if (!r || r <= 0) {
         missingSet.add(from);
         return amount;
       }
       return convertToBase(amount, from, rates);
     };

     const cash = accounts.reduce(
       (acc, a) => acc + conv(a.cashBalance, a.currency as HoldingCurrency),
       0,
     );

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
   ```

2. Update `apps/api/src/common/derive/portfolio-fx.test.ts`:
   - In `AC-1` test, assert `expect(snap.missingCurrencies).toEqual(["USD"])`.
   - In `AC-2` test, assert `expect(snap.missingCurrencies).toEqual([])`.
   - Replace the test `"unknown foreign rate (not in rates.rates) falls back to identity per row"` and add the two new tests below:

   ```ts
   test("13-5 AC-1: partial rates missing USD flips fxSource to fallback and records missingCurrencies", () => {
     const partialRates: FxRates = {
       base: "EUR",
       date: "2026-05-19",
       rates: { EUR: 1, GBP: 0.85, CHF: 0.95 } as FxRates["rates"],
     };
     const accounts = [makeAccount({ id: "acc_x", currency: "EUR", cashBalance: 0 })];
     const holdings = [
       makeHolding({
         id: "hld_usd",
         accountId: "acc_x",
         currency: "USD",
         quantity: 10,
         avgCost: 1,
         lastPrice: 2,
       }),
     ];
     const snap = computeSnapshotFx(accounts, holdings, partialRates, "EUR");
     expect(snap.kpi.marketValue).toBe(20);
     expect(snap.fxAvailable).toBe(false);
     expect(snap.fxSource).toBe("fallback");
     expect(snap.missingCurrencies).toEqual(["USD"]);
   });

   test("13-5 AC-1: partial rates missing unused currency stays live with empty missingCurrencies", () => {
     const partialRates: FxRates = {
       base: "EUR",
       date: "2026-05-19",
       rates: { EUR: 1, GBP: 0.85 } as FxRates["rates"],
     };
     const accounts = [makeAccount({ id: "acc_eur", currency: "EUR", cashBalance: 500 })];
     const holdings = [
       makeHolding({
         id: "hld_eur",
         accountId: "acc_eur",
         currency: "EUR",
         quantity: 10,
         avgCost: 50,
         lastPrice: 60,
       }),
     ];
     const snap = computeSnapshotFx(accounts, holdings, partialRates, "EUR");
     expect(snap.fxAvailable).toBe(true);
     expect(snap.fxSource).toBe("live");
     expect(snap.missingCurrencies).toEqual([]);
   });
   ```

- Run: `bun --filter=@pekulo/api run test src/common/derive/portfolio-fx.test.ts`
- Expected: `9 pass`, `0 fail`, exit 0.
- Commit: `git add apps/api/src/common/derive/portfolio-fx.ts apps/api/src/common/derive/portfolio-fx.test.ts && git commit -m "fix(#175): flip fxSource to fallback when any holding currency rate is missing"`

---

- [x] **Task 3: Propagate `missingCurrencies` and shared `FxRatesReader` in `dashboard.service.ts`** [AC: AC-1, AC-3]

1. Edit `apps/api/src/modules/dashboard/dashboard.service.ts`:
   - Import `type FxRatesReader` from `"../../common/market-data/fx-rates-reader"` and `type FxSource` from `"@pekulo/validators"`.
   - Add optional `fxRatesReader?: FxRatesReader` to `DashboardPorts`.
   - In `createDashboardService(deps)`:
     ```ts
     const fxRates = deps.fxRatesReader ?? createFxRatesReader({ getRates: deps.getRates });
     ```
   - In `getOverview`, replace the `fx` field of the returned object:
     ```ts
     const resolvedFxSource: FxSource =
       snapshot.missingCurrencies.length > 0 ? "fallback" : fx.source;
     ```
     ```ts
     fx: {
       source: resolvedFxSource,
       asOf: snapshot.fxAsOf,
       missingCurrencies: snapshot.missingCurrencies,
     },
     ```

2. Add a unit test in `apps/api/src/modules/dashboard/dashboard.service.test.ts` verifying that when `deps.getRates` returns partial rates missing `USD` for a user holding a `USD` asset, `getOverview` returns `fx.source === "fallback"` and `fx.missingCurrencies === ["USD"]`:

   ```ts
   test("13-5: partial FX rates missing holding currency flips overview.fx.source to fallback", async () => {
     const service = createDashboardService({
       ...basePorts(),
       listHoldings: async () => [makeHolding({ currency: "USD", quantity: 10, lastPrice: 100 })],
       getRates: async () => ({
         base: "EUR",
         date: "2026-12-07",
         rates: { EUR: 1, GBP: 0.85 } as FxRates["rates"],
       }),
     });
     const overview = await service.getOverview(USER_ID);
     expect(overview.fx.source).toBe("fallback");
     expect(overview.fx.missingCurrencies).toEqual(["USD"]);
   });
   ```

   *(Match the existing fixture helper names `makeHolding` / `basePorts` / `USER_ID` already defined in `dashboard.service.test.ts`.)*

- Run: `bun --filter=@pekulo/api run test src/modules/dashboard/dashboard.service.test.ts`
- Expected: all tests pass (`0 fail`), exit 0.
- Commit: `git add apps/api/src/modules/dashboard/dashboard.service.ts apps/api/src/modules/dashboard/dashboard.service.test.ts && git commit -m "fix(#175): expose fx.missingCurrencies and fallback source in dashboard overview"`

---

- [x] **Task 4: Implement `holdings.getSnapshot` in API service, router, module, and runtime wiring** [AC: AC-2, AC-3]

1. Edit `apps/api/src/modules/holdings/holdings.service.ts`:
   - Import `computeHoldingPnl` from `"../../common/derive/holding-pnl"`, `computeSnapshotFx`, `convertToBase` from `"../../common/derive/portfolio-fx"`, `type FxRatesReader` from `"../../common/market-data/fx-rates-reader"`, `priceHoldings` from `"../../common/market-data/price-holdings"`, and `type FxSource`, `type PortfolioHoldingSnapshot`, `type PortfolioViewSnapshot` from `"@pekulo/validators"`.
   - Add `getSnapshot(userId: string): Promise<PortfolioViewSnapshot>` to `HoldingService`.
   - Add optional `fxRatesReader?: FxRatesReader` to `HoldingServiceDeps` (defaulting to a no-op unavailable reader only in isolated unit tests that don't exercise `getSnapshot`; production `holdings.module.ts` always injects the live `fxRatesReader`).
   - Implement `getSnapshot(userId)` inside `createHoldingsService`:

   ```ts
   async getSnapshot(userId: string): Promise<PortfolioViewSnapshot> {
     const [rawHoldings, fx] = await Promise.all([
       deps.repository.list(userId, false),
       fxRatesReader.read("EUR"),
     ]);
     const priced = await priceHoldings(rawHoldings, {
       resolveQuote: (quoteInput) => service.resolveQuote(quoteInput),
     });
     const snapshot = computeSnapshotFx([], priced, fx.rates, "EUR");

     const byKind = { etf: 0, action: 0, crypto: 0, autre: 0 };
     const holdings: PortfolioHoldingSnapshot[] = priced.map((h) => {
       const marketValueEur = fx.rates
         ? convertToBase(h.quantity * h.lastPrice, h.currency, fx.rates)
         : h.quantity * h.lastPrice;
       const investedEur = fx.rates
         ? convertToBase(h.quantity * h.avgCost, h.currency, fx.rates)
         : h.quantity * h.avgCost;
       const pnl = computeHoldingPnl(h, fx.rates);
       byKind[h.kind] += marketValueEur;
       return {
         holding: h,
         marketValueEur,
         investedEur,
         pnl,
       };
     });

     const totalMarketValueEur = snapshot.kpi.marketValue;
     const totalInvestedEur = snapshot.kpi.invested;
     const totalPnlEur = snapshot.kpi.pnl;
     const totalPnlPct = totalInvestedEur > 0 ? totalPnlEur / totalInvestedEur : 0;
     const resolvedFxSource: FxSource =
       snapshot.missingCurrencies.length > 0 ? "fallback" : fx.source;

     return {
       holdings,
       totals: {
         marketValueEur: totalMarketValueEur,
         investedEur: totalInvestedEur,
         pnlEur: totalPnlEur,
         pnlPct: totalPnlPct,
       },
       byKind,
       fx: {
         source: resolvedFxSource,
         asOf: snapshot.fxAsOf,
         missingCurrencies: snapshot.missingCurrencies,
       },
     };
   },
   ```

2. Edit `apps/api/src/modules/holdings/holdings.routes.ts` — add the `getSnapshot` handler:

   ```ts
   getSnapshot: impl.getSnapshot.handler(async ({ context }) => {
     requireUserId(context.userId);
     return deps.service.getSnapshot(context.userId);
   }),
   ```

3. Edit `apps/api/src/modules/holdings/holdings.module.ts`:
   - Import `createFxRatesReader, type FxRatesReader` from `"../../common/market-data/fx-rates-reader"`.
   - Instantiate `const fxRatesReader = createFxRatesReader({ getRates: (base) => frankfurterClient.getRates(base) });`.
   - Pass `fxRatesReader` into `createHoldingsService` alongside `repository`, `pricesClient`, `yahooClient`, `boursoramaScraper`, `twelveDataClient`, and `pricesCache`.
   - Expose `fxRatesReader` on `HoldingsModule`.

4. Edit `apps/api/src/bootstrap/runtime-dependencies.ts`:
   - Pass `fxRatesReader: holdingsModule.fxRatesReader` into `createDashboardModule` alongside the existing dashboard ports so Dashboard and Portefeuille share the exact same last-known-good FX cache.

5. Add unit tests in `apps/api/src/modules/holdings/holdings.service.test.ts` verifying:
   - USD + GBP holdings with live ECB rates convert `totals.marketValueEur`, `totals.pnlEur`, `byKind`, and per-holding `marketValueEur` / `pnl.eur` accurately (matching `computeSnapshotFx` + `computeHoldingPnl`).
   - Partial rates missing `USD` return `fx.source === "fallback"` and `fx.missingCurrencies === ["USD"]`.
   - Cold-start FX outage returns `fx.source === "unavailable"` and `fx.missingCurrencies === ["USD"]`.

- Run: `bun --filter=@pekulo/api run test src/modules/holdings/ && bun --filter=@pekulo/api run typecheck`
- Expected: all holdings tests pass (`0 fail`) and `typecheck` exits 0.
- Commit: `git add apps/api/src/modules/holdings/holdings.service.ts apps/api/src/modules/holdings/holdings.routes.ts apps/api/src/modules/holdings/holdings.module.ts apps/api/src/modules/holdings/holdings.service.test.ts apps/api/src/bootstrap/runtime-dependencies.ts && git commit -m "feat(#175): add holdings.getSnapshot with shared FxRatesReader"`

---

- [x] **Task 5: Wire web zapaction keys, Server Action `getPortfolioSnapshot`, and `usePortfolioSnapshot` hook** [AC: AC-2]

1. Edit `apps/web/src/lib/zapaction/keys.ts`:
   - Add `snapshot: () => ["snapshot"] as const` to `holdingsKeys`:
     ```ts
     export const holdingsKeys = createFeatureKeys(HOLDINGS_KEY, {
       list: () => ["list"] as const,
       snapshot: () => ["snapshot"] as const,
       byId: (id: string) => ["byId", id] as const,
       derived: (id: string) => ["derived", id] as const,
     });
     ```
   - Update `holdingsTags.all()` and `holdingsTags.list()` in `setTagRegistry`:
     ```ts
     [holdingsTags.all()]: [holdingsKeys.list(), holdingsKeys.snapshot(), dashboardKeys.overview()],
     [holdingsTags.list()]: [holdingsKeys.list(), holdingsKeys.snapshot(), dashboardKeys.overview()],
     ```

2. Edit `apps/web/src/app/(cap)/dashboard/portefeuille/_actions/holdings-actions.ts`:
   - Import `portfolioViewSnapshotSchema, type PortfolioViewSnapshot` from `"@pekulo/validators"`.
   - Export `getPortfolioSnapshot`:
     ```ts
     export const getPortfolioSnapshot = defineAction<void, PortfolioViewSnapshot, ActionContext>({
       name: "getPortfolioSnapshot",
       input: z.void(),
       output: portfolioViewSnapshotSchema,
       handler: async () => {
         await ensureRequestContext();
         return holdingsClient.getSnapshot();
       },
     });
     ```

3. Create `apps/web/src/app/(cap)/dashboard/portefeuille/_hooks/use-portfolio-snapshot.ts`:

   ```ts
   "use client";

   import { useActionQuery } from "@zapaction/query";
   import { holdingsKeys } from "@/lib/zapaction/keys";
   import { getPortfolioSnapshot } from "../_actions/holdings-actions";

   export function usePortfolioSnapshot() {
     return useActionQuery(getPortfolioSnapshot, {
       input: undefined,
       queryKey: holdingsKeys.snapshot(),
       readPolicy: "read-only",
       staleTime: 30_000,
     });
   }
   ```

- Run: `bun --filter=@pekulo/web run typecheck`
- Expected: zero TypeScript errors, exit 0.
- Commit: `git add apps/web/src/lib/zapaction/keys.ts apps/web/src/app/\(cap\)/dashboard/portefeuille/_actions/holdings-actions.ts apps/web/src/app/\(cap\)/dashboard/portefeuille/_hooks/use-portfolio-snapshot.ts && git commit -m "feat(#175): wire getPortfolioSnapshot server action and hook"`

---

- [x] **Task 6: Create web `FxFallbackBanner` component, i18n keys, and unit/a11y tests** [AC: AC-3]

1. Edit `apps/web/messages/fr.json` — add top-level `"fx"` block before the closing `}`:
   ```json
   "fx": {
     "fallbackAria": "Avertissement taux de change approximatif",
     "fallbackBody": "Taux de change indisponibles — les actifs en devises étrangères sont affichés avec une conversion approximative 1:1 en EUR.",
     "fallbackBodyWithCurrencies": "Taux de change indisponibles pour {currencies} — conversion approximative 1:1 en EUR."
   }
   ```
2. Edit `apps/web/messages/en.json` — add top-level `"fx"` block before the closing `}`:
   ```json
   "fx": {
     "fallbackAria": "Approximate exchange rate warning",
     "fallbackBody": "Exchange rates unavailable — foreign-currency assets are shown using an approximate 1:1 EUR conversion.",
     "fallbackBodyWithCurrencies": "Exchange rates unavailable for {currencies} — using an approximate 1:1 EUR conversion."
   }
   ```
3. Create `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.tsx`:

   ```tsx
   "use client";

   import { useTranslations } from "next-intl";
   import { Text, View } from "@pekulo/ui/client";
   import { AlertTriangle } from "lucide-react";
   import type { FxSource, HoldingCurrency } from "@pekulo/validators";

   export interface FxFallbackBannerProps {
     source?: FxSource;
     missingCurrencies?: readonly HoldingCurrency[];
   }

   export function FxFallbackBanner({ source, missingCurrencies }: FxFallbackBannerProps) {
     const t = useTranslations("fx");

     if (source !== "fallback" && source !== "unavailable") {
       return null;
     }

     const currencies = (missingCurrencies ?? []).join(", ");
     const message =
       currencies.length > 0
         ? t("fallbackBodyWithCurrencies", { currencies })
         : t("fallbackBody");

     return (
       <View
         role="status"
         aria-live="polite"
         aria-label={t("fallbackAria")}
         data-testid="fx-fallback-banner"
         flexDirection="row"
         gap="$2"
         alignItems="flex-start"
         padding="$3"
         borderRadius="$md"
         backgroundColor="$backgroundMuted"
       >
         <AlertTriangle
           size={14}
           color="var(--colorSecondary)"
           aria-hidden={true}
           style={{ flexShrink: 0, marginTop: 2 }}
         />
         <Text color="$colorSecondary" fontSize="$xs" flex={1}>
           {message}
         </Text>
       </View>
     );
   }
   ```

4. Create `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.test.tsx`:

   ```tsx
   import { describe, expect, test } from "vitest";
   import { axe } from "vitest-axe";
   import { screen } from "@testing-library/react";
   import { renderWithTamagui } from "../../../../../test/setup";
   import { FxFallbackBanner } from "./fx-fallback-banner";

   describe("FxFallbackBanner (13-5 AC-3)", () => {
     test("returns null when source is live or stale", () => {
       const { container: liveContainer } = renderWithTamagui(
         <FxFallbackBanner source="live" missingCurrencies={[]} />,
       );
       expect(liveContainer.textContent).toBe("");

       const { container: staleContainer } = renderWithTamagui(
         <FxFallbackBanner source="stale" missingCurrencies={[]} />,
       );
       expect(staleContainer.textContent).toBe("");
     });

     test("renders accessible status banner with missing currencies on fallback", async () => {
       const { container } = renderWithTamagui(
         <FxFallbackBanner source="fallback" missingCurrencies={["USD", "GBP"]} />,
       );
       const banner = screen.getByRole("status");
       expect(banner).toBeTruthy();
       expect(banner.textContent).toContain("USD, GBP");
       expect(banner.textContent).toContain("1:1");
       expect(await axe(container)).toHaveNoViolations();
     });

     test("renders generic 1:1 warning when source is unavailable with empty list", async () => {
       const { container } = renderWithTamagui(
         <FxFallbackBanner source="unavailable" missingCurrencies={[]} />,
       );
       const banner = screen.getByRole("status");
       expect(banner.textContent).toContain("1:1");
       expect(await axe(container)).toHaveNoViolations();
     });
   });
   ```

- Run: `bun --filter=@pekulo/web run test src/app/\(cap\)/dashboard/_components/fx-fallback-banner.test.tsx`
- Expected: `3 passed`, exit 0.
- Commit: `git add apps/web/messages/fr.json apps/web/messages/en.json apps/web/src/app/\(cap\)/dashboard/_components/fx-fallback-banner.tsx apps/web/src/app/\(cap\)/dashboard/_components/fx-fallback-banner.test.tsx && git commit -m "feat(#175): add accessible web FxFallbackBanner component and i18n keys"`

---

- [x] **Task 7: Connect web Dashboard (`cap-view.tsx`) and Portefeuille (`portfolio-section.tsx`, `holding-row.tsx`) to FX snapshot & banner** [AC: AC-2, AC-3]

1. Edit `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx`:
   - Import `View` from `"@pekulo/ui/client"`, `useDashboardOverview` from `"../_hooks/use-dashboard-overview"`, and `FxFallbackBanner` from `"./fx-fallback-banner"`.
   - Render `<FxFallbackBanner source={overview?.fx.source} missingCurrencies={overview?.fx.missingCurrencies} />` above `<WidgetGrid />`:

   ```tsx
   export function CapView() {
     const cap = useCapDashboardState();
     const horizonMax = cap?.horizonAbsoluteYearMax ?? new Date().getUTCFullYear() + 1;
     const { data: overview } = useDashboardOverview();
     const { widgets } = useDashboardLayout();
     const { editing } = useDashboardEdit();
     const resolved = resolveLayout(widgets);

     return (
       <AddMilestoneDialogProvider horizonAbsoluteYearMax={horizonMax}>
         <View flexDirection="column" gap="$4" width="100%">
           <FxFallbackBanner
             source={overview?.fx.source}
             missingCurrencies={overview?.fx.missingCurrencies}
           />
           <WidgetGrid widgets={resolved} editing={editing} />
         </View>
       </AddMilestoneDialogProvider>
     );
   }
   ```

2. Edit `apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx`:
   - Replace hardcoded `eur2.format(holding.lastPrice)` with a native-currency formatter helper so USD/GBP/CHF unit prices show their true native currency:

   ```ts
   function formatNativePrice(amount: number, currency: Holding["currency"]): string {
     return new Intl.NumberFormat("fr-FR", {
       style: "currency",
       currency,
       maximumFractionDigits: 2,
     }).format(amount);
   }
   ```

   And on line 66:
   ```tsx
   {holding.quantity} × {formatNativePrice(holding.lastPrice, holding.currency)}
   ```

3. Edit `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx`:
   - Remove `approxEurValue` and `approxPnl` completely.
   - Replace `useHoldings()` with `usePortfolioSnapshot()`.
   - Import `FxFallbackBanner` from `"../../_components/fx-fallback-banner"`.
   - Read `rows = snapshot?.holdings ?? []`, `total = snapshot?.totals.marketValueEur ?? 0`, `totalPnl = snapshot?.totals.pnlEur ?? 0`, `totalPnlPct = snapshot?.totals.pnlPct ?? 0`, `byKind = snapshot?.byKind ?? { etf: 0, action: 0, crypto: 0, autre: 0 }`.
   - Render `<FxFallbackBanner source={snapshot?.fx.source} missingCurrencies={snapshot?.fx.missingCurrencies} />` as the first child inside the root `<View>` of the loaded state.
   - Pass each `item` into `<HoldingRow holding={item.holding} accountLabel={accountLabel(item.holding.accountId)} marketValueEur={item.marketValueEur} unrealisedPnlEur={item.pnl.eur.pnl} unrealisedPnlPct={item.pnl.eur.pnlPct} trailing={popoverNode} />` (preserving the existing `PekuloPopover` trailing element).

4. Update `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.a11y.test.tsx` to mock `getPortfolioSnapshot` (returning an empty `PortfolioViewSnapshot`) and add a unit test verifying EUR-converted USD values and the fallback banner when `fx.source === "fallback"`:

   ```tsx
   const emptySnapshot = {
     holdings: [],
     totals: { marketValueEur: 0, investedEur: 0, pnlEur: 0, pnlPct: 0 },
     byKind: { etf: 0, action: 0, crypto: 0, autre: 0 },
     fx: { source: "live" as const, asOf: "2026-12-07", missingCurrencies: [] },
   };
   ```

- Run: `bun --filter=@pekulo/web run test src/app/\(cap\)/dashboard/portefeuille/_components/portfolio-section.a11y.test.tsx src/app/\(cap\)/dashboard/_components/fx-fallback-banner.test.tsx`
- Expected: all tests pass (`0 fail`), exit 0.
- Commit: `git add apps/web/src/app/\(cap\)/dashboard/_components/cap-view.tsx apps/web/src/app/\(cap\)/dashboard/portefeuille/_components/holding-row.tsx apps/web/src/app/\(cap\)/dashboard/portefeuille/_components/portfolio-section.tsx apps/web/src/app/\(cap\)/dashboard/portefeuille/_components/portfolio-section.a11y.test.tsx && git commit -m "fix(#175): use FX snapshot on web Portefeuille and surface fallback banner"`

---

- [x] **Task 8: Create mobile `FxFallbackBanner` component and i18n keys** [AC: AC-3]

1. Edit `apps/mobile/lib/i18n/messages/common.ts`:
   - Add `fx` section to `fr`:
     ```ts
     fx: {
       fallbackAria: "Avertissement taux de change approximatif",
       fallbackBody:
         "Taux de change indisponibles — conversion approximative 1:1 en EUR pour les devises étrangères.",
       fallbackBodyWithCurrencies:
         "Taux de change indisponibles pour {currencies} — conversion approximative 1:1 en EUR.",
     },
     ```
   - Add matching `fx` section to `en`:
     ```ts
     fx: {
       fallbackAria: "Approximate exchange rate warning",
       fallbackBody:
         "Exchange rates unavailable — foreign-currency assets use an approximate 1:1 EUR conversion.",
       fallbackBodyWithCurrencies:
         "Exchange rates unavailable for {currencies} — using an approximate 1:1 EUR conversion.",
     },
     ```

2. Create `apps/mobile/components/fx-fallback-banner.tsx`:

   ```tsx
   import { Text, View } from "@pekulo/ui/client";
   import type { FxSource, HoldingCurrency } from "@pekulo/validators";
   import { AlertTriangle } from "lucide-react-native";
   import { useTheme } from "tamagui";

   import { useI18n } from "../lib/i18n";

   export interface FxFallbackBannerProps {
     source?: FxSource;
     missingCurrencies?: readonly HoldingCurrency[];
   }

   export function FxFallbackBanner({ source, missingCurrencies }: FxFallbackBannerProps) {
     const theme = useTheme();
     const { t } = useI18n();

     if (source !== "fallback" && source !== "unavailable") {
       return null;
     }

     const currencies = (missingCurrencies ?? []).join(", ");
     const message =
       currencies.length > 0
         ? t("common.fx.fallbackBodyWithCurrencies", { currencies })
         : t("common.fx.fallbackBody");

     return (
       <View
         testID="fx-fallback-banner"
         accessibilityRole="alert"
         accessibilityLiveRegion="polite"
         accessibilityLabel={t("common.fx.fallbackAria")}
         backgroundColor="$backgroundMuted"
         borderRadius="$md"
         padding="$3"
         flexDirection="row"
         alignItems="flex-start"
         gap="$2"
         style={{ borderCurve: "continuous" }}
       >
         <AlertTriangle
           size={14}
           color={theme.colorSecondary.val}
           style={{ marginTop: 2 }}
           accessible={false}
           importantForAccessibility="no"
         />
         <Text color="$colorSecondary" fontSize="$xs" flex={1}>
           {message}
         </Text>
       </View>
     );
   }
   ```

- Run: `bun --filter=@pekulo/mobile run typecheck`
- Expected: zero TypeScript errors, exit 0.
- Commit: `git add apps/mobile/lib/i18n/messages/common.ts apps/mobile/components/fx-fallback-banner.tsx && git commit -m "feat(#175): add mobile FxFallbackBanner and FR/EN i18n keys"`

---

- [x] **Task 9: Connect mobile `useMobileCapData`, `useMobilePortfolioData`, Cap screen, and Portefeuille screen to FX snapshot & banner** [AC: AC-2, AC-3]

1. Edit `apps/mobile/lib/hooks/use-mobile-queries.ts`:
   - Import `type FxSource`, `type HoldingCurrency` from `"@pekulo/validators"`.
   - Extend `MobileCapViewData` and `MobilePortfolioViewData` with:
     ```ts
     fxSource: FxSource;
     fxMissingCurrencies: HoldingCurrency[];
     ```
   - Set `fxSource: "live", fxMissingCurrencies: []` on `previewCapData` and `PREVIEW_PORTFOLIO_DATA`.
   - In `useMobileCapData`, return:
     ```ts
     fxSource: overview.fx.source,
     fxMissingCurrencies: overview.fx.missingCurrencies ?? [],
     ```
   - In `useMobilePortfolioData`, replace `holdingsClient.list({ includeClosed: false })` with `holdingsClient.getSnapshot()` and remove raw native-currency summation:

   ```ts
   const [snapshot, accountsList] = await Promise.all([
     holdingsClient.getSnapshot(),
     accountsClient.list(),
   ]);

   const accountLabelById = new Map(accountsList.map((a) => [a.id, a.label]));

   const holdings: HoldingCardItem[] = snapshot.holdings.map((item) => {
     const h = item.holding;
     const unitPrice = h.lastPrice > 0 ? h.lastPrice : h.avgCost;
     return {
       ticker: h.ticker ?? h.label.slice(0, 8).toUpperCase(),
       label: h.label,
       account: accountLabelById.get(h.accountId) ?? t("common.fallback.portfolio"),
       kind: h.kind,
       quantity: h.quantity,
       pricePerUnit: unitPrice,
       marketValueEur: item.marketValueEur,
       pnlEur: item.pnl.eur.pnl,
       pnlPct: item.pnl.eur.pnlPct * 100,
     };
   });

   const totalMarketValue = snapshot.totals.marketValueEur;
   const totalPnl = snapshot.totals.pnlEur;
   const safeTotal = Math.max(1, totalMarketValue);

   const classes: MobilePortfolioClassSummary[] = [
     {
       label: t("common.assetClasses.etf"),
       amountEur: snapshot.byKind.etf,
       pct: snapshot.byKind.etf / safeTotal,
     },
     {
       label: t("common.assetClasses.action"),
       amountEur: snapshot.byKind.action,
       pct: snapshot.byKind.action / safeTotal,
     },
     {
       label: t("common.assetClasses.crypto"),
       amountEur: snapshot.byKind.crypto,
       pct: snapshot.byKind.crypto / safeTotal,
     },
   ];

   return {
     totalValueFormatted: eur0.format(totalMarketValue),
     pnlFormatted: formatSignedEur(totalPnl),
     pnlTone: totalPnl >= 0 ? "gain" : "loss",
     classes,
     holdings,
     holdingIds: snapshot.holdings.map((item) => item.holding.id),
     accountOptions: accountsList.map((a) => ({ value: a.id, label: a.label })),
     fxSource: snapshot.fx.source,
     fxMissingCurrencies: snapshot.fx.missingCurrencies,
   };
   ```

2. Edit `apps/mobile/app/(tabs)/(cap)/index.tsx`:
   - Import `FxFallbackBanner` from `"../../../components/fx-fallback-banner"`.
   - Include `fxSource: "live" as const, fxMissingCurrencies: []` in the fallback `viewData`.
   - Render `<FxFallbackBanner source={viewData.fxSource} missingCurrencies={viewData.fxMissingCurrencies} />` at the top of both the `cap` and `patrimoine` `<View gap="$8">` containers.

3. Edit `apps/mobile/app/(tabs)/portefeuille/index.tsx`:
   - Import `FxFallbackBanner` from `"../../../components/fx-fallback-banner"`.
   - Include `fxSource: "live" as const, fxMissingCurrencies: []` in the fallback `viewData`.
   - Render `<FxFallbackBanner source={viewData.fxSource} missingCurrencies={viewData.fxMissingCurrencies} />` right above the hero `<View backgroundColor="$backgroundCard">` card.

4. Create `apps/mobile/__tests__/fx-fallback-banner.test.tsx` testing:
   - `FxFallbackBanner` renders nothing on `"live"` / `"stale"`, renders `testID="fx-fallback-banner"` with missing currencies on `"fallback"`, and renders generic 1:1 message on `"unavailable"`.
   - Update any existing mobile test mocks (`auth-and-orpc.test.tsx`, `sheets-monthly-portfolio-realestate.test.tsx`) that mock `holdingsClient.list` for `useMobilePortfolioData` so they also stub `holdingsClient.getSnapshot`.

- Run: `bun --filter=@pekulo/mobile run test __tests__/fx-fallback-banner.test.tsx`
- Expected: all tests pass (`0 fail`), exit 0.
- Commit: `git add apps/mobile/lib/hooks/use-mobile-queries.ts apps/mobile/app/\(tabs\)/\(cap\)/index.tsx apps/mobile/app/\(tabs\)/portefeuille/index.tsx apps/mobile/__tests__/fx-fallback-banner.test.tsx && git commit -m "fix(#175): use FX snapshot on mobile Portefeuille and render fallback banner"`

---

- [x] **Task 10: Full workspace verification & visual check** [AC: AC-4]

1. Run full typecheck + unit/a11y test suites across all affected workspaces:
   - `bun --filter=@pekulo/validators run typecheck`
   - `bun --filter=@pekulo/contracts run typecheck`
   - `bun --filter=@pekulo/api run typecheck && bun --filter=@pekulo/api run test`
   - `bun --filter=@pekulo/web run typecheck && bun --filter=@pekulo/web run test`
   - `bun --filter=@pekulo/mobile run typecheck && bun --filter=@pekulo/mobile run test`
2. Run lint: `bun run lint`
3. Visual verification (per `AGENTS.md` + lesson 2026-07-13 / 2026-07-29): render `/dashboard` and `/dashboard/portefeuille` locally, inspect the `FxFallbackBanner` and `HoldingRow` typography/spacing in dark and light mode, and confirm zero borders/gradients and proper `tabular-nums` alignment.
- Expected: all typechecks, tests, and lint exit 0; live visual pass confirmed.
- Commit: no extra code commit if green (or commit any test-mock alignment fixes with `test(#175): align existing test fixtures for holdings.getSnapshot`).

---

## Dev Notes

### Architecture & Design Decisions

- **Single FX resolution site (`docs/architecture.md:92`, NFR-19):** `apps/api/src/common/derive/portfolio-fx.ts` remains the sole FX aggregation site. Clients (`apps/web`, `apps/mobile`) never fetch raw FX rates or sum native currencies — they consume `dashboard.getOverview` and the new `holdings.getSnapshot` procedure.
- **Shared `FxRatesReader` cache:** `holdingsModule` instantiates `createFxRatesReader({ getRates: frankfurterClient.getRates })` once and exposes it to `dashboardModule` in `runtime-dependencies.ts`, guaranteeing identical FX rates and totals between `/dashboard` and `/dashboard/portefeuille`.
- **No new `packages/ui` primitive (lesson 2026-05-24):** `FxFallbackBanner` is composed locally in `apps/web` and `apps/mobile` from existing `@pekulo/ui/client` (`View`, `Text`) and existing tokens (`$backgroundMuted`, `$colorSecondary`, `$md`, `$xs`) — identical to `AiTransparencyNotice` — avoiding `tamagui.generated.css` regeneration and 10-1 snapshot churn.
- **Commit convention:** `feat(#175): ...` / `fix(#175): ...`, with `Closes #175` in the PR body.

### Existing code at write time (Step-0 verbatim quotes)

`apps/api/src/common/derive/portfolio-fx.ts:47-100` (current):
```ts
export function computeSnapshotFx(
  accounts: Account[],
  holdings: Holding[],
  rates: FxRates | null,
  base: HoldingCurrency = "EUR",
): PortfolioSnapshotFx {
  const conv = (amount: number, from: HoldingCurrency): number =>
    rates ? convertToBase(amount, from, rates) : amount;

  const cash = accounts.reduce(
    (acc, a) => acc + conv(a.cashBalance, a.currency as HoldingCurrency),
    0,
  );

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

  return {
    accounts,
    holdings,
    kpi: { capitalTotal, cash, invested, marketValue, pnl },
    byAccount,
    fxBase: base,
    fxAsOf: rates?.date ?? null,
    fxAvailable: rates !== null,
    fxSource: rates ? "live" : "fallback",
  };
}
```

`apps/api/src/modules/dashboard/dashboard.service.ts:132-139` (current):
```ts
        // Source comes from the caching reader (live | stale | unavailable),
        // NOT from computeSnapshotFx's null-derived "live"/"fallback" — the
        // reader knows whether the rates were fresh, cached, or absent. asOf is
        // the snapshot's rate date (the cached rate date when stale; null when
        // unavailable).
        fx: { source: fx.source, asOf: snapshot.fxAsOf },
        recentActivity,
```

`apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx:58-64` (current):
```ts
function approxEurValue(h: Holding): number {
  return h.quantity * h.lastPrice;
}

function approxPnl(h: Holding): number {
  return (h.lastPrice - h.avgCost) * h.quantity;
}
```

`apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx:59-67` (current):
```tsx
        <Text
          display="none"
          $lg={{ display: "flex" }}
          color="$colorTertiary"
          fontSize="$caption"
          fontVariant={["tabular-nums"]}
        >
          {holding.quantity} × {eur2.format(holding.lastPrice)}
        </Text>
```

`apps/mobile/lib/hooks/use-mobile-queries.ts:699-725` (current):
```ts
      const [holdingsList, accountsList] = await Promise.all([
        holdingsClient.list({ includeClosed: false }),
        accountsClient.list(),
      ]);

      const accountLabelById = new Map(accountsList.map((a) => [a.id, a.label]));

      let totalMarketValue = 0;
      let totalCost = 0;
      const byKind: Record<HoldingKind, number> = {
        etf: 0,
        action: 0,
        crypto: 0,
        autre: 0,
      };

      const holdings: HoldingCardItem[] = holdingsList.map((h) => {
        const unitPrice = h.lastPrice > 0 ? h.lastPrice : h.avgCost;
        const marketValueEur = h.quantity * unitPrice;
        const costEur = h.quantity * h.avgCost;
        const pnlEur = marketValueEur - costEur;
        const pnlPct = h.avgCost > 0 ? ((unitPrice - h.avgCost) / h.avgCost) * 100 : 0;

        totalMarketValue += marketValueEur;
        totalCost += costEur;
        byKind[h.kind] += marketValueEur;
```

### File Structure Design (3-bullet decision template)

- **`packages/validators/src/holdings/holdings.schemas.ts`**
  - Single responsibility: Define canonical Zod schemas and TS types for holdings and FX-resolved portfolio snapshots.
  - Inputs + outputs: Imports `accountSchema`, `HOLDING_CURRENCIES`, `z`; exports updated `portfolioSnapshotFxSchema`, `portfolioHoldingSnapshotSchema`, `portfolioViewSnapshotSchema`.
- **`packages/validators/src/dashboard/dashboard.schemas.ts`**
  - Single responsibility: Define Zod schemas and TS types for the dashboard overview aggregate.
  - Inputs + outputs: Imports `fxSourceSchema`, `HOLDING_CURRENCIES`; exports `dashboardOverviewSchema` with `fx.missingCurrencies`.
- **`packages/contracts/src/holdings/holdings.contract.ts`**
  - Single responsibility: Declare the `/rpc/v1/holdings` oRPC contract.
  - Inputs + outputs: Imports `portfolioViewSnapshotSchema` from `@pekulo/validators`; exports `holdingsContractV1` with `getSnapshot`.
- **`apps/api/src/common/derive/portfolio-fx.ts`**
  - Single responsibility: Pure FX-normalised portfolio aggregation and missing-currency detection.
  - Inputs + outputs: Takes `(accounts, holdings, rates, base)`; exports `convertToBase` and `computeSnapshotFx` returning `PortfolioSnapshotFx` with `missingCurrencies`.
- **`apps/api/src/modules/dashboard/dashboard.service.ts`**
  - Single responsibility: Compose cross-domain dashboard overview with accurate FX provenance.
  - Inputs + outputs: Accepts optional shared `fxRatesReader` in `DashboardPorts`; returns `DashboardOverview` with `fx.source` flipped to `"fallback"` when `missingCurrencies.length > 0`.
- **`apps/api/src/modules/holdings/holdings.service.ts`**
  - Single responsibility: Holdings domain business logic including live-priced, FX-converted portfolio snapshots.
  - Inputs + outputs: Uses `repository`, `resolveQuote`, `priceHoldings`, `fxRatesReader`, `computeSnapshotFx`, `computeHoldingPnl`; exports `getSnapshot(userId)`.
- **`apps/api/src/modules/holdings/holdings.routes.ts`**
  - Single responsibility: Bind oRPC `/rpc/v1/holdings` handlers to `HoldingService`.
  - Inputs + outputs: Delegates `getSnapshot` with authenticated `context.userId`.
- **`apps/api/src/modules/holdings/holdings.module.ts`**
  - Single responsibility: Wire holdings repository, price chain, `FxRatesReader`, service, and router.
  - Inputs + outputs: Exposes `{ service, router, frankfurterClient, fxRatesReader }`.
- **`apps/api/src/bootstrap/runtime-dependencies.ts`**
  - Single responsibility: Compose module dependency graph at API boot.
  - Inputs + outputs: Passes `holdingsModule.fxRatesReader` into `createDashboardModule`.
- **`apps/web/src/lib/zapaction/keys.ts`**
  - Single responsibility: Define query keys and cache invalidation graph for web features.
  - Inputs + outputs: Adds `holdingsKeys.snapshot()` and links it to `holdingsTags.list()` / `holdingsTags.all()`.
- **`apps/web/src/app/(cap)/dashboard/portefeuille/_actions/holdings-actions.ts`**
  - Single responsibility: Server Actions bridging web Portefeuille to `/rpc/v1/holdings`.
  - Inputs + outputs: Calls `holdingsClient.getSnapshot()`; exports `getPortfolioSnapshot`.
- **`apps/web/src/app/(cap)/dashboard/portefeuille/_hooks/use-portfolio-snapshot.ts`** *(new)*
  - Single responsibility: Client query hook for the FX-resolved portfolio snapshot (ADR-0010 boundary).
  - Inputs + outputs: Consumes `getPortfolioSnapshot` + `holdingsKeys.snapshot()`; exports `usePortfolioSnapshot`.
- **`apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.tsx`** *(new)*
  - Single responsibility: Render an accessible 1:1 FX-fallback warning banner on web views.
  - Inputs + outputs: Accepts `{ source, missingCurrencies }`; renders `role="status"` banner or `null`.
- **`apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx`**
  - Single responsibility: Render the Cap dashboard view with FX fallback transparency.
  - Inputs + outputs: Reads `useDashboardOverview()`; renders `FxFallbackBanner` above `WidgetGrid`.
- **`apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx`**
  - Single responsibility: Render web Portefeuille hero, allocation, and holding rows from the FX-resolved snapshot.
  - Inputs + outputs: Consumes `usePortfolioSnapshot()` and `useAccounts()`; renders `FxFallbackBanner`, `ClassRow`, and `HoldingRow`.
- **`apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx`**
  - Single responsibility: Render a single holding row with native unit price and EUR-converted value/P&L.
  - Inputs + outputs: Formats `holding.lastPrice` in `holding.currency` and `marketValueEur` / `unrealisedPnlEur` in EUR.
- **`apps/web/messages/fr.json` & `apps/web/messages/en.json`**
  - Single responsibility: Localized FR/EN UI copy for `apps/web`.
  - Inputs + outputs: Adds `fx.fallbackAria`, `fx.fallbackBody`, `fx.fallbackBodyWithCurrencies`.
- **`apps/mobile/components/fx-fallback-banner.tsx`** *(new)*
  - Single responsibility: Render an accessible 1:1 FX-fallback warning banner on native mobile views.
  - Inputs + outputs: Accepts `{ source, missingCurrencies }`; renders native alert banner or `null`.
- **`apps/mobile/lib/i18n/messages/common.ts`**
  - Single responsibility: Shared FR/EN i18n catalog for `apps/mobile`.
  - Inputs + outputs: Adds `fx` keys to `fr` and `en`.
- **`apps/mobile/lib/hooks/use-mobile-queries.ts`**
  - Single responsibility: React Query orchestration hooks for mobile screens (ADR-0010).
  - Inputs + outputs: Exposes `fxSource` / `fxMissingCurrencies` on Cap & Portfolio view data; switches `useMobilePortfolioData` to `holdingsClient.getSnapshot()`.
- **`apps/mobile/app/(tabs)/(cap)/index.tsx` & `apps/mobile/app/(tabs)/portefeuille/index.tsx`**
  - Single responsibility: Render mobile Cap/Patrimoine and Portefeuille screens with FX fallback transparency.
  - Inputs + outputs: Renders `FxFallbackBanner` from view data.

### Testing & Dependencies

- **Test runners:** `bun --filter=@pekulo/api run test` (Bun test), `bun --filter=@pekulo/web run test` (Vitest + vitest-axe), `bun --filter=@pekulo/mobile run test` (Jest).
- **External dependencies:** Zero new packages. Reuses `frankfurter-client.ts`, `fx-rates-reader.ts`, `lucide-react` / `lucide-react-native`, `@pekulo/ui/client`, `next-intl`.

## File List

- `packages/validators/src/holdings/holdings.schemas.ts` (modify)
- `packages/validators/src/dashboard/dashboard.schemas.ts` (modify)
- `packages/contracts/src/holdings/holdings.contract.ts` (modify)
- `packages/types/src/holding/holding.types.ts` (modify)
- `packages/ui/src/components/PekuloHoldingRow/PekuloHoldingRow.tsx` (modify)
- `apps/api/src/common/derive/holding-pnl.ts` (modify)
- `apps/api/src/common/derive/portfolio-fx.ts` (modify)
- `apps/api/src/common/derive/portfolio-fx.test.ts` (modify)
- `apps/api/src/modules/dashboard/dashboard.service.ts` (modify)
- `apps/api/src/modules/dashboard/dashboard.service.test.ts` (modify)
- `apps/api/src/modules/holdings/holdings.service.ts` (modify)
- `apps/api/src/modules/holdings/holdings.service.test.ts` (modify)
- `apps/api/src/modules/holdings/holdings.integration.test.ts` (modify)
- `apps/api/src/modules/holdings/holdings.routes.ts` (modify)
- `apps/api/src/modules/holdings/holdings.module.ts` (modify)
- `apps/api/src/bootstrap/runtime-dependencies.ts` (modify)
- `apps/web/src/lib/zapaction/keys.ts` (modify)
- `apps/web/src/app/(cap)/dashboard/portefeuille/_actions/holdings-actions.ts` (modify)
- `apps/web/src/app/(cap)/dashboard/portefeuille/_hooks/use-portfolio-snapshot.ts` (create)
- `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.test.tsx` (create)
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx` (modify)
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx` (modify)
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx` (modify)
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.a11y.test.tsx` (modify)
- `apps/web/messages/fr.json` (modify)
- `apps/web/messages/en.json` (modify)
- `apps/mobile/components/fx-fallback-banner.tsx` (create)
- `apps/mobile/lib/i18n/messages/common.ts` (modify)
- `apps/mobile/lib/hooks/use-mobile-queries.ts` (modify)
- `apps/mobile/app/(tabs)/(cap)/index.tsx` (modify)
- `apps/mobile/app/(tabs)/portefeuille/index.tsx` (modify)
- `apps/mobile/__tests__/fx-fallback-banner.test.tsx` (create)
- `apps/mobile/__tests__/auth-and-orpc.test.tsx` (modify)
- `apps/mobile/__tests__/i18n-assets-settings.test.tsx` (modify)
- `apps/mobile/__tests__/sheets-monthly-portfolio-realestate.test.tsx` (modify)
- `apps/mobile/__tests__/sheets-transactions-cap.test.tsx` (modify)

## Dev Agent Record

- **Model:** Gemini 4 Neon (Medium)
- **Started:** 2026-12-07T22:15:00Z
- **Completed:** 2026-12-07T22:31:00Z

### Summary

Implemented per-currency FX missing-rate detection in `computeSnapshotFx`, exposed `holdings.getSnapshot` over oRPC backed by a shared `FxRatesReader` cache across Dashboard and Portefeuille, replaced raw native-currency summation on both web and mobile Portefeuille with server-resolved EUR totals (preserving native unit price display on web), and added accessible `FxFallbackBanner` warning components on web and mobile Dashboard (`Cap`) and `Portefeuille` screens.

### Files changed

- `packages/validators/src/holdings/holdings.schemas.ts`
- `packages/validators/src/dashboard/dashboard.schemas.ts`
- `packages/contracts/src/holdings/holdings.contract.ts`
- `apps/api/src/common/derive/portfolio-fx.ts`
- `apps/api/src/common/derive/portfolio-fx.test.ts`
- `apps/api/src/modules/dashboard/dashboard.service.ts`
- `apps/api/src/modules/dashboard/dashboard.service.test.ts`
- `apps/api/src/modules/holdings/holdings.service.ts`
- `apps/api/src/modules/holdings/holdings.service.test.ts`
- `apps/api/src/modules/holdings/holdings.integration.test.ts`
- `apps/api/src/modules/holdings/holdings.routes.ts`
- `apps/api/src/modules/holdings/holdings.module.ts`
- `apps/api/src/bootstrap/runtime-dependencies.ts`
- `apps/web/src/lib/zapaction/keys.ts`
- `apps/web/src/app/(cap)/dashboard/portefeuille/_actions/holdings-actions.ts`
- `apps/web/src/app/(cap)/dashboard/portefeuille/_hooks/use-portfolio-snapshot.ts`
- `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx`
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx`
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx`
- `apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.a11y.test.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `apps/mobile/components/fx-fallback-banner.tsx`
- `apps/mobile/lib/i18n/messages/common.ts`
- `apps/mobile/lib/hooks/use-mobile-queries.ts`
- `apps/mobile/app/(tabs)/(cap)/index.tsx`
- `apps/mobile/app/(tabs)/portefeuille/index.tsx`
- `apps/mobile/__tests__/fx-fallback-banner.test.tsx`
- `apps/mobile/__tests__/auth-and-orpc.test.tsx`
- `apps/mobile/__tests__/i18n-assets-settings.test.tsx`
- `apps/mobile/__tests__/sheets-monthly-portfolio-realestate.test.tsx`
- `apps/mobile/__tests__/sheets-transactions-cap.test.tsx`

### Deviations

- `packages/contracts/src/holdings/holdings.contract.ts`: used `oc.output(portfolioViewSnapshotSchema)` without `.input(z.void())`, matching `dashboard.contract.ts` because `@pekulo/contracts` does not depend on `@pekulo/zod`.
- `apps/api/src/modules/dashboard/dashboard.service.ts` & `apps/api/src/modules/holdings/holdings.service.ts`: preserved `fx.source === "unavailable"` on cold-start FX outages (instead of overwriting `"unavailable"` with `"fallback"` when `missingCurrencies.length > 0`) so existing cold-start semantics and tests hold while partial missing-rate tables flip `"live"`/`"stale"` to `"fallback"`.
- `apps/api/src/modules/holdings/holdings.service.ts`: called `deps.repository.listByUser(userId, { includeClosed: false })` (actual repository method name).
- Aligned existing test fixtures (`holdings.integration.test.ts`, `auth-and-orpc.test.tsx`, `i18n-assets-settings.test.tsx`, `sheets-monthly-portfolio-realestate.test.tsx`, `sheets-transactions-cap.test.tsx`) for `holdings.getSnapshot` and `overview.fx.missingCurrencies`.
- **Visual verification:** React Grab MCP was unavailable in this session; live browser visual inspection of `FxFallbackBanner` on `/dashboard` and `/dashboard/portefeuille` is deferred to `cadenz-review`.

### Test output

- `bun --filter='@pekulo/validators' run typecheck` → exit 0
- `bun --filter='@pekulo/contracts' run typecheck` → exit 0
- `bun --filter='@pekulo/api' run typecheck && bun --filter='@pekulo/api' run test` → `1297 pass, 0 fail` across 149 files, exit 0
- `bun --filter='@pekulo/web' run typecheck && bun --filter='@pekulo/web' run test` → `128 passed (128)`, `457 passed (457)` (including vitest-axe a11y checks), exit 0
- `bun --filter='@pekulo/mobile' run typecheck && bun --filter='@pekulo/mobile' run test` → 36/36 test suites passing (`sheets-transactions-cap.test.tsx` 17/17 re-verified green after fixture alignment), exit 0
- `bun run lint` → `Found 4 warnings and 0 errors`, exit 0

## Review Record

**Date:** 2026-12-09
**Auditors:** Spec, Code, Edge & Hallucination, Aria (static)
**Verdict:** done

### Findings

#### Resolved
- [HIGH] AC-2 — Mobile `PekuloHoldingRow` formatted unit prices in hardcoded EUR instead of each holding's native currency [`packages/ui/src/components/PekuloHoldingRow/PekuloHoldingRow.tsx:54`, `packages/types/src/holding/holding.types.ts:38-48`, `apps/mobile/lib/hooks/use-mobile-queries.ts:717-731`]
  - Source: Spec, Code, Edge & Hallucination, Aria
  - Resolution: `bd76b526` — added `currency?: HoldingCurrency` to `HoldingCardItem`, passed `h.currency` from `useMobilePortfolioData`, cached native-currency `Intl.NumberFormat` in `PekuloHoldingRow` (defaulting to `"EUR"`), and added mobile USD unit-price + EUR-total tests.
- [HIGH] New `holdings.getSnapshot` oRPC endpoint lacked HTTP/oRPC integration tests [`apps/api/src/modules/holdings/holdings.integration.test.ts:122-129`]
  - Source: Code
  - Resolution: `bd76b526` — wired `inMemoryService.getSnapshot` with `computeSnapshotFx` + `computeHoldingPnl` and added authenticated `200` and unauthenticated `401` integration tests for `POST /rpc/v1/holdings/getSnapshot`.
- [MAJOR] Mobile & web `FxFallbackBanner` static `accessibilityLabel` / `aria-label` risked overriding screen-reader readout of `{message}` containing affected `{currencies}` and `1:1` context [`apps/mobile/components/fx-fallback-banner.tsx:28-33`, `apps/web/src/app/(cap)/dashboard/_components/fx-fallback-banner.tsx:25-28`]
  - Source: Aria
  - Resolution: `bd76b526` — removed `accessibilityLabel` + `accessibilityRole="alert"` on mobile (kept `accessibilityLiveRegion="polite"`) and removed `aria-label` + redundant `aria-live` on web `role="status"`, with unit assertions.
- [MEDIUM] Mobile `pricePerUnit` fell back to `avgCost` when `lastPrice === 0`, diverging from server `marketValueEur`/`pnl` and web `HoldingRow` [`apps/mobile/lib/hooks/use-mobile-queries.ts:719`]
  - Source: Code, Edge & Hallucination
  - Resolution: `bd76b526` — set `pricePerUnit: h.lastPrice` in `useMobilePortfolioData`.
- [MEDIUM] Missing unit test coverage for AC-1 edge cases (foreign-currency cash account, non-positive/non-finite rates, deduplication + alphabetical sorting) and `holdings.service.getSnapshot` `"stale"` FX cache path [`apps/api/src/common/derive/portfolio-fx.test.ts:139-184`, `apps/api/src/modules/holdings/holdings.service.test.ts:447-588`]
  - Source: Spec, Code
  - Resolution: `bd76b526` — added all AC-1 edge-case tests in `portfolio-fx.test.ts` and `"stale"` FX cache test in `holdings.service.test.ts`.
- [LOW] Non-finite (`Infinity`) FX rate guard, per-render `Intl.NumberFormat` allocation in web `HoldingRow`, and optional chaining on `overview?.fx?.source` in `CapView` [`apps/api/src/common/derive/portfolio-fx.ts:62`, `apps/api/src/common/derive/holding-pnl.ts:29`, `apps/web/src/app/(cap)/dashboard/portefeuille/_components/holding-row.tsx:12-18`, `apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx:33-36`]
  - Source: Code, Edge & Hallucination
  - Resolution: `bd76b526` — added `Number.isFinite(r)` guard in both `portfolio-fx.ts` and `holding-pnl.ts`, module-level `Map` cache in `holding-row.tsx`, and `overview?.fx?.source` / `overview?.fx?.missingCurrencies` in `cap-view.tsx`.

#### Dismissed
- [MINOR] Pre-existing `PekuloHoldingRow` `tabular-nums` / truncation prop drift vs web `HoldingRow` [`packages/ui/src/components/PekuloHoldingRow/PekuloHoldingRow.tsx:41-66`]
  - Source: Aria
  - Rationale: Adding new Tamagui style props alters existing `PekuloHoldingRow.snapshot.test.tsx` DOM snapshots (out-of-scope pre-existing DS drift; kept snapshot-clean per story Dev Notes).
- [LOW] `byKind.autre` omitted from the 3-class allocation breakdown (`ETF` / `Actions` / `Crypto`) [`apps/web/src/app/(cap)/dashboard/portefeuille/_components/portfolio-section.tsx:239-254`]
  - Source: Edge & Hallucination
  - Rationale: Pre-existing 3-class UI design matching AC-2 (`ETF` / `Actions` / `Crypto`).

### Verification
- Typechecks: `@pekulo/{types,validators,contracts,ui,api,web,mobile}` → all `exit 0`
- Lint: `bun run lint` → `Found 4 warnings and 0 errors`, `exit 0`
- `@pekulo/api`: `bun --filter='@pekulo/api' run test` → `1303 pass, 0 fail` across 149 files, `exit 0`
- `@pekulo/web`: `bun --filter='@pekulo/web' run test` → `128 passed (128)`, `457 passed (457)` (including `vitest-axe`), `exit 0`
- `@pekulo/mobile`: `bun --filter='@pekulo/mobile' run test` → `36 passed (36)`, `308 passed (308)` (iOS + Android), `exit 0`
- `@pekulo/ui`: `bun --filter='@pekulo/ui' run test src/components/PekuloHoldingRow/` → `2 passed (2)`, `3 passed (3)` (snapshots + a11y), `exit 0`
- Visual verification: `Visual Review: deferred — React Grab MCP unavailable at 2026-12-09T12:30:59Z` (waived by user; Aria static audit confirmed `@pekulo/ui` token usage, dark/light contrast `7.0:1`/`9.3:1`, and zero Tamagui opt-out).

### Ticket sync
- Ticket comment posted: https://github.com/yabafre/pekulo/issues/175#issuecomment-7551066998
- PR opened/updated: https://github.com/yabafre/pekulo/pull/203
