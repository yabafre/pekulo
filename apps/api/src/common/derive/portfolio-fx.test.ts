import { describe, expect, test } from "bun:test";
import type { Account, FxRates, Holding } from "@pekulo/validators";
import { computeSnapshotFx } from "./portfolio-fx";

function makeAccount(over: Partial<Account>): Account {
  return {
    id: "acc_aaaaaaaaaaaaaaaaaaaaa",
    userId: "00000000-0000-0000-0000-000000000000",
    label: "Compte EUR",
    type: "cto",
    currency: "EUR",
    cashBalance: 0,
    notes: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    ...over,
  } as Account;
}

function makeHolding(over: Partial<Holding>): Holding {
  return {
    id: "hld_aaaaaaaaaaaaaaaaaaaaa",
    userId: "00000000-0000-0000-0000-000000000000",
    accountId: "acc_aaaaaaaaaaaaaaaaaaaaa",
    kind: "action",
    ticker: "AAPL",
    isin: null,
    label: "Apple",
    currency: "USD",
    quantity: 100,
    avgCost: 8,
    lastPrice: 10,
    lastPriceAt: null,
    notes: null,
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
    closedAt: null,
    ...over,
  } as Holding;
}

const RATES_EUR: FxRates = {
  base: "EUR",
  date: "2026-05-19",
  rates: { EUR: 1, USD: 1.08, GBP: 0.85, CHF: 0.95 },
};

describe("computeSnapshotFx", () => {
  // AC-1 (verbatim from docs/stories/3-3-portfolio-fx.md):
  //   Given a portfolio accounts=[{ id:"acc_…A", currency:"EUR", cashBalance:0 }]
  //   and holdings=[{ id:"hld_…A", currency:"USD", quantity:100, avgCost:8, lastPrice:10 }]
  //   and rates=null, When computeSnapshotFx(...) is called,
  //   Then fxBase==="EUR" AND fxAvailable===false AND fxSource==="fallback"
  //   AND fxAsOf===null AND kpi.marketValue===1000 AND byAccount[0].total===1000
  //   AND kpi.invested===800 AND kpi.pnl===200.
  test("AC-1: USD holding + rates=null → identity, fxSource=fallback, fxAsOf=null", () => {
    const accounts = [makeAccount({ currency: "EUR", cashBalance: 0 })];
    const holdings = [makeHolding({ currency: "USD", quantity: 100, avgCost: 8, lastPrice: 10 })];
    const snap = computeSnapshotFx(accounts, holdings, null, "EUR");
    expect(snap.fxBase).toBe("EUR");
    expect(snap.fxAvailable).toBe(false);
    expect(snap.fxSource).toBe("fallback");
    expect(snap.missingCurrencies).toEqual(["USD"]);
    expect(snap.fxAsOf).toBeNull();
    expect(snap.kpi.marketValue).toBe(1000);
    expect(snap.kpi.invested).toBe(800);
    expect(snap.kpi.pnl).toBe(200);
    expect(snap.kpi.cash).toBe(0);
    expect(snap.kpi.capitalTotal).toBe(1000);
    expect(snap.byAccount).toHaveLength(1);
    expect(snap.byAccount[0]!.accountId).toBe("acc_aaaaaaaaaaaaaaaaaaaaa");
    expect(snap.byAccount[0]!.total).toBe(1000);
  });

  // AC-2 (verbatim from docs/stories/3-3-portfolio-fx.md):
  //   Given the same portfolio as AC-1 AND rates={ base:"EUR", date:"2026-05-19",
  //   rates:{ EUR:1, USD:1.08, GBP:0.85, CHF:0.95 } }, When computeSnapshotFx is
  //   called, Then fxAvailable===true AND fxSource==="live" AND fxAsOf==="2026-05-19"
  //   AND |kpi.marketValue - 1000/1.08| < 0.01 (≈925.93) AND |kpi.invested - 800/1.08| < 0.01
  //   AND |kpi.pnl - 200/1.08| < 0.01.
  test("AC-2: USD holding + live rates → FX-adjusted KPIs, fxSource=live, fxAsOf=YYYY-MM-DD", () => {
    const accounts = [makeAccount({ currency: "EUR", cashBalance: 0 })];
    const holdings = [makeHolding({ currency: "USD", quantity: 100, avgCost: 8, lastPrice: 10 })];
    const snap = computeSnapshotFx(accounts, holdings, RATES_EUR, "EUR");
    expect(snap.fxAvailable).toBe(true);
    expect(snap.fxSource).toBe("live");
    expect(snap.missingCurrencies).toEqual([]);
    expect(snap.fxAsOf).toBe("2026-05-19");
    expect(Math.abs(snap.kpi.marketValue - 1000 / 1.08)).toBeLessThan(0.01);
    expect(Math.abs(snap.kpi.invested - 800 / 1.08)).toBeLessThan(0.01);
    expect(Math.abs(snap.kpi.pnl - 200 / 1.08)).toBeLessThan(0.01);
  });

  test("cash and holdings combine in byAccount.total at base currency", () => {
    const accounts = [
      makeAccount({ id: "acc_eur", currency: "EUR", cashBalance: 500, label: "Livret" }),
      makeAccount({ id: "acc_usd", currency: "USD", cashBalance: 1080, label: "CTO USD" }),
    ];
    const holdings = [
      makeHolding({
        id: "hld_aapl",
        accountId: "acc_usd",
        currency: "USD",
        quantity: 100,
        avgCost: 8,
        lastPrice: 10,
      }),
    ];
    const snap = computeSnapshotFx(accounts, holdings, RATES_EUR, "EUR");
    // EUR account: 500 EUR cash, no holdings → byAccount total = 500
    const eurRow = snap.byAccount.find((b) => b.accountId === "acc_eur");
    expect(eurRow?.total).toBe(500);
    // USD account: 1080 USD cash + 1000 USD holding = 2080 USD → /1.08 ≈ 1925.93 EUR
    const usdRow = snap.byAccount.find((b) => b.accountId === "acc_usd");
    expect(usdRow).toBeDefined();
    expect(Math.abs((usdRow as { total: number }).total - 2080 / 1.08)).toBeLessThan(0.01);
    // Total cash KPI = 500 + 1080/1.08 ≈ 1500
    expect(Math.abs(snap.kpi.cash - (500 + 1080 / 1.08))).toBeLessThan(0.01);
  });

  test("rates=null treats every conversion as identity (no FX applied)", () => {
    const accounts = [
      makeAccount({ id: "acc_eur", currency: "EUR", cashBalance: 100 }),
      makeAccount({ id: "acc_usd", currency: "USD", cashBalance: 200 }),
    ];
    const holdings: Holding[] = [];
    const snap = computeSnapshotFx(accounts, holdings, null, "EUR");
    expect(snap.kpi.cash).toBe(300); // 100 + 200, identity
    expect(snap.fxSource).toBe("fallback");
  });

  // AC-1 (verbatim from docs/stories/13-5-fx-accuracy-and-ui-badges.md:23):
  //   Given a portfolio containing a `USD` holding or account when the FX rate for `USD` is
  //   absent or non-positive (even if `GBP` or `CHF` rates are available), When the portfolio FX
  //   snapshot is computed, Then the snapshot reports `fxSource: "fallback"`, `fxAvailable: false`,
  //   and `missingCurrencies: ["USD"]` (deduplicated and sorted alphabetically). Conversely, Given
  //   an EUR-only portfolio with the same partial rate table missing `USD`, When the snapshot is
  //   computed, Then `fxSource` stays `"live"`, `fxAvailable` is `true`, and `missingCurrencies` is `[]`.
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

  test("13-5 AC-1: foreign-currency account with missing rate flips fxSource to fallback", () => {
    const partialRates: FxRates = {
      base: "EUR",
      date: "2026-05-19",
      rates: { EUR: 1, GBP: 0.85, CHF: 0.95 } as FxRates["rates"],
    };
    const accounts = [makeAccount({ id: "acc_usd", currency: "USD", cashBalance: 250 })];
    const snap = computeSnapshotFx(accounts, [], partialRates, "EUR");
    expect(snap.kpi.cash).toBe(250);
    expect(snap.fxAvailable).toBe(false);
    expect(snap.fxSource).toBe("fallback");
    expect(snap.missingCurrencies).toEqual(["USD"]);
  });

  test("13-5 AC-1: non-positive and non-finite FX rates trigger fallback and record currencies", () => {
    const invalidRates: FxRates = {
      base: "EUR",
      date: "2026-05-19",
      rates: {
        EUR: 1,
        USD: 0,
        GBP: -0.85,
        CHF: Number.POSITIVE_INFINITY,
      },
    };
    const accounts = [makeAccount({ id: "acc_chf", currency: "CHF", cashBalance: 100 })];
    const holdings = [
      makeHolding({
        id: "hld_usd",
        accountId: "acc_chf",
        currency: "USD",
        quantity: 10,
        avgCost: 5,
        lastPrice: 6,
      }),
      makeHolding({
        id: "hld_gbp",
        accountId: "acc_chf",
        currency: "GBP",
        quantity: 2,
        avgCost: 10,
        lastPrice: 15,
      }),
    ];
    const snap = computeSnapshotFx(accounts, holdings, invalidRates, "EUR");
    expect(snap.kpi.cash).toBe(100);
    expect(snap.kpi.marketValue).toBe(90);
    expect(snap.fxAvailable).toBe(false);
    expect(snap.fxSource).toBe("fallback");
    expect(snap.missingCurrencies).toEqual(["CHF", "GBP", "USD"]);
  });

  test("13-5 AC-1: duplicate missing currencies across accounts and holdings deduplicate and sort alphabetically", () => {
    const emptyRates: FxRates = {
      base: "EUR",
      date: "2026-05-19",
      rates: { EUR: 1 } as FxRates["rates"],
    };
    const accounts = [
      makeAccount({ id: "acc_usd", currency: "USD", cashBalance: 100 }),
      makeAccount({ id: "acc_chf", currency: "CHF", cashBalance: 50 }),
    ];
    const holdings = [
      makeHolding({ id: "hld_usd_1", accountId: "acc_usd", currency: "USD" }),
      makeHolding({ id: "hld_gbp_1", accountId: "acc_usd", currency: "GBP" }),
      makeHolding({ id: "hld_usd_2", accountId: "acc_chf", currency: "USD" }),
    ];
    const snap = computeSnapshotFx(accounts, holdings, emptyRates, "EUR");
    expect(snap.fxAvailable).toBe(false);
    expect(snap.fxSource).toBe("fallback");
    expect(snap.missingCurrencies).toEqual(["CHF", "GBP", "USD"]);
  });

  test("accounts and holdings arrays in output are referentially passed through", () => {
    const accounts = [makeAccount({})];
    const holdings = [makeHolding({})];
    const snap = computeSnapshotFx(accounts, holdings, RATES_EUR, "EUR");
    expect(snap.accounts).toBe(accounts);
    expect(snap.holdings).toBe(holdings);
  });

  test("base parameter defaults to EUR when omitted", () => {
    const snap = computeSnapshotFx([], [], null);
    expect(snap.fxBase).toBe("EUR");
  });
});
