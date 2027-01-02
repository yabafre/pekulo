import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import * as funnelAnalytics from "@/lib/analytics/funnel";
import LandingPage from "./page";

// AC-1 (verbatim from story 14-2-landing-pricing-and-waitlist:14):
//   Given an unauthenticated visitor hitting `/`, When the page loads, Then the
//   French landing + pricing page renders HTTP 200 with zero auth redirect, reaches
//   Lighthouse Performance >= 90 (NFR-3), follows the dark-first minimalist visual
//   system (zero gradients, glows, or drop shadows in dark mode; DR-1..DR-3 compliant
//   copy with zero yield promises or investment advice), and presents: promise,
//   old vs new way, 3 differentiators (zero "AI" mention), illustrative verdict
//   preview, Free vs Plus (€69/yr / €7.99/mo) vs Founder (€49/yr, 100 spots locked
//   while active, no fake countdown), FAQ (security, neutrality), founder section,
//   and waitlist signup form.
describe("Public landing page / (story 14-2, AC-1)", () => {
  it("renders the French promise, old vs new way, 3 differentiators (zero AI), verdict preview, 3 tiers, FAQ, founder block, and waitlist form", () => {
    const trackSpy = vi.spyOn(funnelAnalytics, "trackFunnelEvent").mockImplementation(() => {});
    const { container } = render(<LandingPage />);

    // Story 14-3 AC-2: emits cookieless landing_view on mount
    expect(trackSpy).toHaveBeenCalledTimes(1);
    expect(trackSpy).toHaveBeenCalledWith("landing_view");
    trackSpy.mockRestore();

    // Promise & Hero
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Fixe ton cap/i);
    // Story 14-6 AC-2: direct "Essayer la démo" CTA to unauthenticated /demo
    expect(screen.getByRole("link", { name: /Essayer la démo/i })).toHaveAttribute("href", "/demo");
    // Story 14-7 AC-1: public Cap calculator entry point
    expect(screen.getByRole("link", { name: /Calculer mon cap/i })).toHaveAttribute(
      "href",
      "/calculateur",
    );
    // Old vs New way
    expect(screen.getByText(/Avant Pekulo/i)).toBeInTheDocument();
    expect(screen.getByText(/Avec Pekulo/i)).toBeInTheDocument();
    // 3 Differentiators
    expect(screen.getByText(/Un vrai verdict mensuel/i)).toBeInTheDocument();
    expect(screen.getByText(/Neutre par construction/i)).toBeInTheDocument();
    expect(screen.getByText(/Tout ton patrimoine compte/i)).toBeInTheDocument();
    // Illustrative verdict preview + DR-1..DR-3 disclaimer
    expect(screen.getByText(/Exemple illustratif/i)).toBeInTheDocument();
    expect(screen.getAllByText(/sans conseil en investissement/i).length).toBeGreaterThanOrEqual(1);
    // Pricing tiers (Free, Plus, Founder — 100 spots locked while active)
    expect(screen.getAllByText(/49 €/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/69 €/)).toBeInTheDocument();
    expect(screen.getByText(/7,99 €/)).toBeInTheDocument();
    expect(screen.getAllByText(/100 places/i).length).toBeGreaterThanOrEqual(1);
    // FAQ (security & neutrality)
    expect(screen.getByText(/Questions fréquentes/i)).toBeInTheDocument();
    expect(screen.getByText(/Comment Pekulo gagne-t-il sa vie/i)).toBeInTheDocument();
    // Founder & Waitlist form
    expect(screen.getByText(/Qui est derrière Pekulo/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Adresse e-mail")).toBeInTheDocument();
    // Skip-to-main accessibility link
    expect(screen.getByRole("link", { name: /Aller au contenu principal/i })).toHaveAttribute(
      "href",
      "#main-content",
    );
    // Zero "IA" / "AI" marketing buzzword anywhere on the landing page
    // (case-sensitive for acronyms so French "j'ai" does not false-positive)
    expect(container.textContent).not.toMatch(/\b(IA|AI)\b/);
    expect(container.textContent).not.toMatch(/intelligence artificielle/i);
  });
});
