import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { renderWithTamagui } from "../../../../../test/setup";
import DemoPage from "../page";

describe("Unauthenticated /demo mode (story 14-6, AC-2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders fictional Cap dashboard, milestones, real-euros projection, monthly digest, and AMF disclaimer with zero API calls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { container } = renderWithTamagui(<DemoPage />);

    // Fictional read-only banner + heading
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Mode démo/i);
    expect(screen.getAllByText(/patrimoine fictif/i).length).toBeGreaterThanOrEqual(1);

    // Fictional total wealth & Cap progress (FR-41 order)
    expect(screen.getByText(/180[\s\u00a0\u202f]400\s*€/)).toBeInTheDocument();
    expect(screen.getByText(/36,1\s*%/)).toBeInTheDocument();

    // Milestones rendered with status badges
    expect(screen.getByText(/Premier 100 k€/i)).toBeInTheDocument();
    expect(screen.getByText(/Mi-parcours/i)).toBeInTheDocument();
    expect(screen.getByText(/Dernier palier avant cap/i)).toBeInTheDocument();

    // 3-scenario real-euros chart + AMF disclaimer + explainer
    expect(screen.getByRole("img", { name: /Projection sur 3 scénarios/i })).toBeInTheDocument();
    expect(screen.getByText(/Comment c'est calculé/i)).toBeInTheDocument();
    expect(screen.getAllByText(/pas un conseil en investissement/i).length).toBeGreaterThanOrEqual(
      1,
    );

    // Monthly digest preview
    expect(screen.getByText(/Aperçu du résumé mensuel/i)).toBeInTheDocument();

    // Zero API calls or mutations
    expect(fetchSpy).not.toHaveBeenCalled();

    // Zero "IA"/"AI" buzzword
    expect(container.textContent).not.toMatch(/\b(IA|AI)\b/);
  });

  it("recomputes verdict interactively client-side, toggles real/nominal without flipping verdict, resets cleanly, and carries params to /signup", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    renderWithTamagui(<DemoPage />);

    const monthlyInput = screen.getByLabelText(/Épargne mensuelle/i) as HTMLInputElement;
    // Lower monthly savings to 100 €/mois so the fictional portfolio misses the 500k cap
    fireEvent.change(monthlyInput, { target: { value: "100" } });
    expect(screen.getByText(/Il manque/i)).toBeInTheDocument();

    // Toggle to Euros courants (nominal): verdict must remain a miss (real-euros anchored)
    fireEvent.click(screen.getByRole("radio", { name: /Euros courants/i }));
    expect(screen.getByText(/Il manque/i)).toBeInTheDocument();

    // Signup CTA carries customized non-PII params
    const signupLink = screen.getByRole("link", { name: /Créer mon compte avec ce cap/i });
    expect(signupLink.getAttribute("href")).toContain("/signup?");
    expect(signupLink.getAttribute("href")).toContain("monthly=100");
    expect(signupLink.getAttribute("href")).toContain("mode=nominal");

    // Reset restores default assumptions (1 200 €/mois → reaches cap)
    fireEvent.click(screen.getByRole("button", { name: /Réinitialiser/i }));
    expect(monthlyInput.value).toBe("1200");
    expect(screen.getByText(/Tu atteins ton cap en/i)).toBeInTheDocument();

    // Still zero network calls after all interactions
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("allows digit-by-digit editing without premature clamping and passes axe WCAG audit", async () => {
    const { container } = renderWithTamagui(<DemoPage />);
    const objectifInput = screen.getByLabelText(/Objectif de cap/i) as HTMLInputElement;

    // Clearing and typing a partial number must not snap mid-keystroke
    fireEvent.change(objectifInput, { target: { value: "6" } });
    expect(objectifInput.value).toBe("6");
    fireEvent.change(objectifInput, { target: { value: "600000" } });
    expect(objectifInput.value).toBe("600000");

    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
