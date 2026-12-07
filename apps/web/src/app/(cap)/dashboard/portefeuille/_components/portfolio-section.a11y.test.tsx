import { describe, expect, test, vi } from "vitest";
import { axe } from "vitest-axe";
import { screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderWithTamagui } from "../../../../../../test/setup";
import type { PortfolioViewSnapshot } from "@pekulo/validators";

const emptySnapshot: PortfolioViewSnapshot = {
  holdings: [],
  totals: { marketValueEur: 0, investedEur: 0, pnlEur: 0, pnlPct: 0 },
  byKind: { etf: 0, action: 0, crypto: 0, autre: 0 },
  fx: { source: "live", asOf: "2026-12-07", missingCurrencies: [] },
};

const getPortfolioSnapshotMock = vi.fn<() => Promise<PortfolioViewSnapshot>>();

vi.mock("../_actions/holdings-actions", () => ({
  listHoldings: vi.fn().mockResolvedValue([]),
  getPortfolioSnapshot: (...args: unknown[]) => getPortfolioSnapshotMock(...(args as [])),
  createHolding: vi.fn(),
  recordLot: vi.fn(),
  closeHolding: vi.fn(),
}));
vi.mock("../../_accounts/_actions/accounts-actions", () => ({
  listAccounts: vi.fn().mockResolvedValue([]),
}));

import { PortfolioSection } from "./portfolio-section";

describe("PortfolioSection a11y & FX snapshot (AC-11, 13-5 AC-2/AC-3)", () => {
  test("zero axe violations with empty list", async () => {
    getPortfolioSnapshotMock.mockResolvedValue(emptySnapshot);
    const qc = new QueryClient();
    const { container } = renderWithTamagui(
      <QueryClientProvider client={qc}>
        <PortfolioSection />
      </QueryClientProvider>,
    );
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  // AC-2 / AC-3 (verbatim from docs/stories/13-5-fx-accuracy-and-ui-badges.md:24-25):
  //   Given a user with `USD`, `GBP`, or `CHF` holdings and live ECB rates, When they open
  //   `/dashboard/portefeuille` on web, Then total portfolio value, asset-class allocation,
  //   per-holding market value, and unrealised P&L reflect EUR-converted values, while unit
  //   prices display in each holding's native currency; Given an active 1:1 FX fallback state,
  //   a visible, accessible warning banner announces approximate 1:1 EUR conversion.
  test("13-5 AC-2/AC-3: renders EUR-converted USD values, native USD unit price, and fallback banner", async () => {
    const now = new Date("2026-12-07T00:00:00Z");
    const fallbackSnapshot: PortfolioViewSnapshot = {
      holdings: [
        {
          holding: {
            id: "hld_aaaaaaaaaaaaaaaaaaaaa",
            userId: "00000000-0000-0000-0000-000000000000",
            accountId: "acc_aaaaaaaaaaaaaaaaaaaaa",
            kind: "action",
            ticker: "AAPL",
            isin: null,
            label: "Apple",
            currency: "USD",
            quantity: 10,
            avgCost: 100,
            lastPrice: 120,
            lastPriceAt: now,
            notes: null,
            createdAt: now,
            updatedAt: now,
            closedAt: null,
          },
          marketValueEur: 1000,
          investedEur: 833.33,
          pnl: {
            native: { pnl: 200, pnlPct: 0.2 },
            eur: { pnl: 166.67, pnlPct: 0.2 },
          },
        },
      ],
      totals: { marketValueEur: 1000, investedEur: 833.33, pnlEur: 166.67, pnlPct: 0.2 },
      byKind: { etf: 0, action: 1000, crypto: 0, autre: 0 },
      fx: { source: "fallback", asOf: "2026-12-07", missingCurrencies: ["USD"] },
    };
    getPortfolioSnapshotMock.mockResolvedValue(fallbackSnapshot);

    const qc = new QueryClient();
    const { container } = renderWithTamagui(
      <QueryClientProvider client={qc}>
        <PortfolioSection />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("fx-fallback-banner")).toBeTruthy();
    });

    const banner = screen.getByTestId("fx-fallback-banner");
    expect(banner.textContent).toContain("USD");
    expect(banner.textContent).toContain("1:1");
    // Unit price displays in native USD ($), while market value displays EUR-converted (1 000 €)
    expect(container.textContent).toContain("120,00");
    expect(container.textContent).toContain("$");
    expect(container.textContent).toContain("1\u202f000");
    expect(await axe(container)).toHaveNoViolations();
  });
});
