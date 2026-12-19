export interface LegalEntity {
  publisherName: string;
  legalForm: string;
  siret: string;
  publisherAddress: string;
  publicationDirector: string;
  contactEmail: string;
  privacyEmail: string;
  securityEmail: string;
  mediatorName: string;
  mediatorUrl: string;
  mediatorAddress: string;
  hostName: string;
  hostAddress: string;
}

function read(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed ? trimmed : fallback;
}

function readHttpUrl(value: string | undefined, fallback: string): string {
  const candidate = value?.trim();
  if (!candidate) return fallback;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString().replace(/\/$/, "");
    }
  } catch {
    // Fall through to default when env value is malformed.
  }
  return fallback;
}

export function getLegalEntity(env: Record<string, string | undefined> = process.env): LegalEntity {
  const contactEmail = read(env.LEGAL_CONTACT_EMAIL, "support@pekulo.app");
  return {
    publisherName: read(env.LEGAL_ENTITY_NAME, "Pekulo — éditeur individuel"),
    legalForm: read(env.LEGAL_ENTITY_LEGAL_FORM, "Entreprise individuelle"),
    siret: read(env.LEGAL_ENTITY_SIRET, "SIRET en cours d'attribution"),
    publisherAddress: read(env.LEGAL_ENTITY_ADDRESS, "France"),
    publicationDirector: read(
      env.LEGAL_PUBLICATION_DIRECTOR,
      "Alex, responsable de la publication",
    ),
    contactEmail,
    privacyEmail: read(env.LEGAL_PRIVACY_EMAIL, "privacy@pekulo.app"),
    securityEmail: read(env.LEGAL_SECURITY_EMAIL, "security@pekulo.app"),
    mediatorName: read(env.LEGAL_MEDIATOR_NAME, "Médiateur de la consommation compétent"),
    mediatorUrl: readHttpUrl(env.LEGAL_MEDIATOR_URL, "https://www.economie.gouv.fr"),
    mediatorAddress: read(
      env.LEGAL_MEDIATOR_ADDRESS,
      `Coordonnées communiquées sur demande à ${contactEmail}`,
    ),
    hostName: read(
      env.LEGAL_HOST_NAME,
      "Vercel Inc. (site web), Dokploy sur VPS (API) et Supabase Inc. (base de données et authentification)",
    ),
    hostAddress: read(
      env.LEGAL_HOST_ADDRESS,
      `Coordonnées des hébergeurs communiquées sur demande à ${contactEmail}`,
    ),
  };
}
