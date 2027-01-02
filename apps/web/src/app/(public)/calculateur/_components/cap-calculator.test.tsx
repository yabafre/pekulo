import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { axe } from "vitest-axe";
import { renderWithTamagui } from "../../../../../test/setup";
import CalculateurPage from "../page";

describe("Public /calculateur Cap calculator (story 14-7, AC-1, AC-2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders the client-side calculator with zero API calls, chart, verdict, explainer, and disclaimer", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const { container } = renderWithTamagui(<CalculateurPage />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Calculateur/i);
    expect(screen.getByLabelText(/Patrimoine actuel/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Épargne mensuelle/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Objectif de cap/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Horizon/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Rendement nominal/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Frais/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Inflation/i)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Projection sur 3 scénarios/i })).toBeInTheDocument();
    expect(screen.getByText(/Comment c'est calculé/i)).toBeInTheDocument();
    expect(screen.getAllByText(/pas un conseil en investissement/i).length).toBeGreaterThanOrEqual(
      1,
    );

    // Discoverable in public navigation
    const navLinks = screen.getAllByRole("link", { name: "Calculateur" });
    expect(navLinks.some((link) => link.getAttribute("href") === "/calculateur")).toBe(true);

    // Zero network calls or storage
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");

    // Zero "IA"/"AI" buzzword
    expect(container.textContent).not.toMatch(/\b(IA|AI)\b/);
  });

  it("updates the verdict and curve client-side from sliders, keeps real-anchored verdict on nominal toggle, and carries params to /signup", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    renderWithTamagui(<CalculateurPage />);

    // Default assumptions miss the 600k cap over 15 years → monthly gap shown.
    expect(screen.getByText(/Il manque/i)).toBeInTheDocument();

    const objectifInput = screen.getByLabelText(/Objectif de cap/i) as HTMLInputElement;
    // Lower the target cap to 10 000 €: projected real wealth easily clears it.
    fireEvent.change(objectifInput, { target: { value: "10000" } });
    expect(screen.getByText(/Tu atteins ton cap en/i)).toBeInTheDocument();

    // Toggle to nominal euros: verdict stays anchored in real euros.
    fireEvent.click(screen.getByRole("radio", { name: /Euros courants/i }));
    expect(screen.getByRole("img", { name: /Euros courants/i })).toBeInTheDocument();
    expect(screen.getByText(/Tu atteins ton cap en/i)).toBeInTheDocument();

    // CTA carries allowlisted non-PII hypothesis params.
    const signupLink = screen.getByRole("link", { name: /Suivre mon cap automatiquement/i });
    const href = signupLink.getAttribute("href") ?? "";
    expect(href).toContain("/signup?");
    expect(href).toContain("objectif=10000");
    expect(href).toContain("mode=nominal");
    expect(href).toContain("horizon=15");
    expect(href).toContain("monthly=");
    expect(href).toContain("expenses=2000");
    expect(href).toContain("multiple=25");
    expect(href).not.toMatch(/email|wealth|name=/i);

    // Zero network calls or storage after interaction.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(setItemSpy).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("updates the rendered verdict and curve within the 16 ms client-side budget", () => {
    renderWithTamagui(<CalculateurPage />);
    const objectifInput = screen.getByLabelText(/Objectif de cap/i) as HTMLInputElement;

    // Warm up React + chart formatting before measuring steady-state slider steps.
    for (let i = 0; i < 5; i++) {
      fireEvent.change(objectifInput, { target: { value: String(500_000 + i * 1_000) } });
    }
    const iterations = 10;
    const start = performance.now();
    for (let i = 0; i < iterations; i++) {
      fireEvent.change(objectifInput, { target: { value: String(520_000 + i * 1_000) } });
    }
    const averageMs = (performance.now() - start) / iterations;
    expect(averageMs).toBeLessThan(16);
  });

  it("derives the target cap from monthly expenses × multiplier (25× helper)", () => {
    renderWithTamagui(<CalculateurPage />);

    const expensesInput = screen.getByLabelText(/Dépenses mensuelles/i) as HTMLInputElement;
    fireEvent.change(expensesInput, { target: { value: "3000" } });
    // ×25 default → 3 000 × 12 × 25 = 900 000
    const objectifInput = screen.getByLabelText(/Objectif de cap/i) as HTMLInputElement;
    expect(objectifInput.value).toBe("900000");

    fireEvent.click(screen.getByRole("button", { name: "×33" }));
    expect(objectifInput.value).toBe("1188000");
  });

  it("passes an axe WCAG audit", async () => {
    const { container } = renderWithTamagui(<CalculateurPage />);
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
