import { afterEach, describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import { axe } from "vitest-axe";

import { renderWithTamagui } from "../../../test/setup";
import LegalLayout from "./layout";
import MentionsLegalesPage, { metadata as mentionsMetadata } from "./mentions-legales/page";
import CgvPage, { metadata as cgvMetadata } from "./cgv/page";

const originalSiret = process.env.LEGAL_ENTITY_SIRET;

afterEach(() => {
  if (originalSiret === undefined) {
    delete process.env.LEGAL_ENTITY_SIRET;
  } else {
    process.env.LEGAL_ENTITY_SIRET = originalSiret;
  }
});

describe("French legal pages (story 14-3, AC-1)", () => {
  it("renders /mentions-legales with publisher/SIRET, hosts, mediator, and zero axe violations", async () => {
    process.env.LEGAL_ENTITY_SIRET = "123 456 789 00012";
    const { container } = renderWithTamagui(
      <LegalLayout>
        <MentionsLegalesPage />
      </LegalLayout>,
    );
    expect(mentionsMetadata.title).toBe("Mentions légales");
    expect(screen.getByRole("heading", { level: 1, name: /Mentions légales/i })).toBeTruthy();
    expect(screen.getByText(/123 456 789 00012/)).toBeTruthy();
    expect(screen.getByText(/Adresse : France/)).toBeTruthy();
    expect(screen.getByText(/Responsable de la publication : Alex/)).toBeTruthy();
    expect(screen.getAllByText(/Vercel Inc\./).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Dokploy/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Coordonnées des hébergeurs/)).toBeTruthy();
    expect(
      screen.getAllByRole("link", { name: "privacy@pekulo.app" }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/article L\.612-1/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://www.economie.gouv.fr" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    expect(screen.getAllByRole("link").some((link) => link.getAttribute("href") === "/cgv")).toBe(
      true,
    );

    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });

  it("renders /cgv with prices, 14-day withdrawal waiver, mediator, Stripe sub-processor, and zero axe violations", async () => {
    const { container } = renderWithTamagui(
      <LegalLayout>
        <CgvPage />
      </LegalLayout>,
    );
    expect(cgvMetadata.title).toBe("Conditions générales de vente");
    expect(
      screen.getByRole("heading", { level: 1, name: /Conditions générales de vente/i }),
    ).toBeTruthy();
    expect(screen.getByText(/69 €/)).toBeTruthy();
    expect(screen.getAllByText(/14 jours/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/article L\.221-28 13°/i)).toBeTruthy();
    expect(screen.getByText(/article L\.221-13 alinéa 2/i)).toBeTruthy();
    expect(screen.getByText(/article L\.612-1/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: "https://www.economie.gouv.fr" })).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );
    expect(screen.getAllByText(/Stripe/).length).toBeGreaterThanOrEqual(1);

    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
