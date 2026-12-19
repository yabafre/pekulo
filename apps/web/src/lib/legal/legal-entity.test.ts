import { describe, expect, it } from "vitest";
import { getLegalEntity } from "./legal-entity";

describe("getLegalEntity (story 14-3, AC-1)", () => {
  it("uses truthful defaults when env vars are absent", () => {
    const entity = getLegalEntity({});
    expect(entity.siret).toBe("SIRET en cours d'attribution");
    expect(entity.publisherName).toContain("Pekulo");
    expect(entity.hostName).toContain("Vercel");
    expect(entity.hostName).toContain("Dokploy");
    expect(entity.hostName).toContain("Supabase");
    expect(entity.mediatorName.length).toBeGreaterThan(0);
  });

  it("propagates LEGAL_CONTACT_EMAIL into fallback addresses and sanitizes invalid mediator URLs", () => {
    const entity = getLegalEntity({
      LEGAL_CONTACT_EMAIL: "hello@example.test",
      LEGAL_MEDIATOR_URL: "javascript:alert(1)",
    });
    expect(entity.mediatorAddress).toContain("hello@example.test");
    expect(entity.hostAddress).toContain("hello@example.test");
    expect(entity.mediatorUrl).toBe("https://www.economie.gouv.fr");
  });

  it("overrides every public legal field from env vars", () => {
    const entity = getLegalEntity({
      LEGAL_ENTITY_NAME: "Pekulo SAS",
      LEGAL_ENTITY_LEGAL_FORM: "SAS",
      LEGAL_ENTITY_SIRET: "123 456 789 00012",
      LEGAL_ENTITY_ADDRESS: "1 rue de Paris, 75001 Paris",
      LEGAL_PUBLICATION_DIRECTOR: "Alex Martin",
      LEGAL_CONTACT_EMAIL: "contact@example.test",
      LEGAL_PRIVACY_EMAIL: "privacy@example.test",
      LEGAL_SECURITY_EMAIL: "security@example.test",
      LEGAL_MEDIATOR_NAME: "CM2C",
      LEGAL_MEDIATOR_URL: "https://example.test/mediateur",
      LEGAL_MEDIATOR_ADDRESS: "14 rue Saint-Jean, 75017 Paris",
      LEGAL_HOST_NAME: "Exemple Host",
      LEGAL_HOST_ADDRESS: "2 rue de l'Exemple, Paris",
    });
    expect(entity).toMatchObject({
      publisherName: "Pekulo SAS",
      legalForm: "SAS",
      siret: "123 456 789 00012",
      publisherAddress: "1 rue de Paris, 75001 Paris",
      publicationDirector: "Alex Martin",
      contactEmail: "contact@example.test",
      privacyEmail: "privacy@example.test",
      securityEmail: "security@example.test",
      mediatorName: "CM2C",
      mediatorUrl: "https://example.test/mediateur",
      mediatorAddress: "14 rue Saint-Jean, 75017 Paris",
      hostName: "Exemple Host",
      hostAddress: "2 rue de l'Exemple, Paris",
    });
  });
});
