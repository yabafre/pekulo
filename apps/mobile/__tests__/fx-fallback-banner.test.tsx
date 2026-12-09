import { PekuloHoldingRow, PekuloRootProvider } from "@pekulo/ui";
import { render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { FxFallbackBanner } from "../components/fx-fallback-banner";
import { I18nProvider } from "../lib/i18n";

function renderBanner(ui: ReactNode) {
  return render(
    <PekuloRootProvider>
      <I18nProvider lang="fr">{ui}</I18nProvider>
    </PekuloRootProvider>,
  );
}

// AC-3 (verbatim from docs/stories/13-5-fx-accuracy-and-ui-badges.md:25):
//   Given an active 1:1 FX fallback state (`fx.source === "fallback"` or
//   `fx.source === "unavailable"`), When the user views Dashboard (`Cap`) or `Portefeuille`
//   on web or mobile, Then a visible, accessible warning banner announces approximate 1:1 EUR
//   conversion (and lists the affected currencies whenever `missingCurrencies` is non-empty).
//   When live or cached real rates are active (`"live"` or `"stale"`), no 1:1 warning banner
//   is displayed.
describe("FxFallbackBanner (mobile, 13-5 AC-3)", () => {
  it("renders nothing when source is live or stale", async () => {
    const liveView = await renderBanner(<FxFallbackBanner source="live" missingCurrencies={[]} />);
    expect(screen.queryByTestId("fx-fallback-banner")).toBeNull();
    await liveView.unmount();

    const staleView = await renderBanner(
      <FxFallbackBanner source="stale" missingCurrencies={[]} />,
    );
    expect(screen.queryByTestId("fx-fallback-banner")).toBeNull();
    await staleView.unmount();
  });

  it("renders accessible banner listing missing currencies on fallback without overriding child text", async () => {
    const view = await renderBanner(
      <FxFallbackBanner source="fallback" missingCurrencies={["USD", "GBP"]} />,
    );
    const banner = screen.getByTestId("fx-fallback-banner");
    expect(banner).toBeTruthy();
    expect(banner.props.accessibilityLabel).toBeUndefined();
    expect(banner.props.accessibilityLiveRegion).toBe("polite");
    expect(screen.getByText(/USD, GBP/)).toBeTruthy();
    expect(screen.getByText(/1:1/)).toBeTruthy();
    await view.unmount();
  });

  it("renders generic 1:1 warning on unavailable with empty missingCurrencies", async () => {
    const view = await renderBanner(
      <FxFallbackBanner source="unavailable" missingCurrencies={[]} />,
    );
    const banner = screen.getByTestId("fx-fallback-banner");
    expect(banner).toBeTruthy();
    expect(screen.getByText(/1:1/)).toBeTruthy();
    await view.unmount();
  });
});

// AC-2 (verbatim from docs/stories/13-5-fx-accuracy-and-ui-badges.md:24):
//   unit prices display in each holding's native currency while totals and P&L reflect EUR.
describe("PekuloHoldingRow native currency formatting (mobile, 13-5 AC-2)", () => {
  it("formats USD unit price in native USD while displaying EUR market value and P&L", async () => {
    const view = await renderBanner(
      <PekuloHoldingRow
        holding={{
          ticker: "AAPL",
          label: "Apple",
          account: "CTO",
          kind: "action",
          currency: "USD",
          quantity: 10,
          pricePerUnit: 120,
          marketValueEur: 1000,
          pnlEur: 167,
          pnlPct: 20,
        }}
      />,
    );
    expect(screen.getByText(/10 × 120,00\s*\$US/, { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText(/1[\s\u202f]000\s*€/)).toBeTruthy();
    await view.unmount();
  });
});
