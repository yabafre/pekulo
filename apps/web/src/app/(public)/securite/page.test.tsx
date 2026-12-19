import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import SecurityPage from "./page";

// AC-2 (verbatim from story 14-2-landing-pricing-and-waitlist:15):
//   Given a visitor opening `/securite`, When the page renders, Then it returns
//   HTTP 200 without auth redirect and documents only verified production controls:
//   read-only bank access via Bridge (ACPR-licensed payment institution, zero bank
//   OAuth tokens stored), encryption at rest (Postgres AES-256, keyed HMAC blind
//   index on IBANs, encrypted offline PWA cache), CI-audited per-user isolation,
//   full JSON GDPR export + cascading account deletion under 60 s, neutrality
//   (zero investments sold, zero commissions), and a 90-day reversibility
//   commitment (notice, full export, prorated refund, open-source release) — with
//   zero false E2EE / zero-knowledge claims.
describe("Public security page /securite (story 14-2, AC-2)", () => {
  it("documents verified controls, ACPR read-only Bridge, neutrality, and 90-day reversibility without false E2EE claims", () => {
    render(<SecurityPage />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Sécurité, neutralité/i);
    expect(
      screen.getByText(/Bridge, établissement de paiement agréé par l'ACPR/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/HMAC-SHA-256/i)).toBeInTheDocument();
    expect(screen.getByText(/ne prétend pas au chiffrement de bout en bout/i)).toBeInTheDocument();
    expect(screen.getByText(/préavis de 90 jours/i)).toBeInTheDocument();
    expect(screen.getByText(/ne vend aucun produit financier/i)).toBeInTheDocument();
  });

  it("publishes responsible disclosure guidance with the security email and security.txt link", () => {
    render(<SecurityPage />);

    expect(screen.getByRole("heading", { name: "Divulgation responsable" })).toBeInTheDocument();
    const emailLink = screen.getByRole("link", { name: "security@pekulo.app" });
    expect(emailLink).toHaveAttribute("href", "mailto:security@pekulo.app");
    expect(emailLink.className).toContain("inlineLink");
    expect(screen.getByText(/délai maximal de 90 jours/i)).toBeInTheDocument();
    const securityTxtLink = screen.getByRole("link", { name: "/.well-known/security.txt" });
    expect(securityTxtLink).toHaveAttribute("href", "/.well-known/security.txt");
    expect(securityTxtLink.className).toContain("inlineLink");
  });
});
