import { describe, expect, test } from "vitest";
import { axe } from "vitest-axe";
import { screen } from "@testing-library/react";
import { renderWithTamagui } from "../../../../../test/setup";
import { FxFallbackBanner } from "./fx-fallback-banner";

// AC-3 (verbatim from docs/stories/13-5-fx-accuracy-and-ui-badges.md:25):
//   Given an active 1:1 FX fallback state (`fx.source === "fallback"` or
//   `fx.source === "unavailable"`), When the user views Dashboard (`Cap`) or `Portefeuille`
//   on web or mobile, Then a visible, accessible warning banner announces approximate 1:1 EUR
//   conversion (and lists the affected currencies whenever `missingCurrencies` is non-empty).
//   When live or cached real rates are active (`"live"` or `"stale"`), no 1:1 warning banner
//   is displayed.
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
    expect(banner.getAttribute("aria-label")).toBeNull();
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
