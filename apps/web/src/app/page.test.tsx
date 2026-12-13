import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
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
  it("renders the French promise, 3 tiers, founder block, and waitlist form without redirecting", () => {
    render(<LandingPage />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Fixe ton cap/i);
    expect(screen.getAllByText(/49 €/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/69 €/)).toBeInTheDocument();
    expect(screen.getByText(/7,99 €/)).toBeInTheDocument();
    expect(screen.getAllByText(/100 places/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Qui est derrière Pekulo/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Adresse e-mail")).toBeInTheDocument();
  });
});
