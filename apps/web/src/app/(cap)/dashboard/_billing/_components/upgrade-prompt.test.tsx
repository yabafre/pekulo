import { describe, expect, test } from "vitest";
import { axe } from "vitest-axe";
import { renderWithTamagui } from "../../../../../../test/setup";
import { UpgradePrompt } from "./upgrade-prompt";

describe("UpgradePrompt (Story 14-5 AC-3)", () => {
  test("renders contextual post-verdict upgrade prompt linking to /dashboard/parametres#abonnement with Founder spots", async () => {
    const { container, getByRole, getByText } = renderWithTamagui(
      <UpgradePrompt context="post_verdict" founderSpotsRemaining={42} />,
    );

    expect(getByText(/Automatise ton suivi avec Pekulo Plus/)).toBeTruthy();
    expect(getByText(/49 €\/an · 42 places restantes/)).toBeTruthy();
    const link = getByRole("link", { name: /Découvrir Pekulo Plus/ });
    expect(link.getAttribute("href")).toBe("/dashboard/parametres#abonnement");
    // AMF boundary (ADR-0016 §2): zero mention of Epic 12 private advisory / AI advice
    expect(container.textContent).not.toMatch(/advisory|conseil\s+IA|recommandation/i);

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test("falls back to standard Plus rate when Founder spots are 0 and renders downgrade-safe paused copy", async () => {
    const { container, getByText } = renderWithTamagui(
      <UpgradePrompt context="bank_sync_paused" founderSpotsRemaining={0} compact />,
    );

    expect(getByText(/Synchronisation automatique en pause/)).toBeTruthy();
    expect(getByText(/Ton consentement bancaire et ton historique sont conservés/)).toBeTruthy();
    expect(getByText(/69 €\/an ou 7,99 €\/mois/)).toBeTruthy();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
