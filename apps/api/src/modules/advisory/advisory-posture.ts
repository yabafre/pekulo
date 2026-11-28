// apps/api/src/modules/advisory/advisory-posture.ts
// Provider posture assertor enforcing EU-region and no-train invariants
// (story 12-3 AC-4, ADR-0016 §3; tightened to a strict allowlist in story 13-1 AC-2).
//
// Allowlist (story 13-1): https on api.mistral.ai / *.mistral.ai (Mistral La
// Plateforme, EU-hosted, no training on API data). localhost / 127.0.0.1 only
// in development or test. Everything else — OpenRouter, any "eu-*" lookalike
// host, plain http, an unparseable URL — is refused. Adding a provider means
// verifying its EU residency + no-train terms first, then extending this list.
import { PekuloError } from "../../common/errors";

export const DEFAULT_ADVISORY_PROVIDER_URL = "https://api.mistral.ai/v1/chat/completions";

export interface AdvisoryPostureConfig {
  baseUrl?: string;
  model?: string;
  /** env.NODE_ENV — local endpoints are allowed only in development / test. */
  nodeEnv?: "development" | "production" | "test";
}

export interface AdvisoryPosture {
  route: "third_party";
  providerName: "mistral" | "local";
  region: "EU";
  noTrain: true;
}

function reject(baseUrl: string): never {
  throw new PekuloError(
    "BAD_REQUEST",
    `Advisory provider posture check failed: endpoint ${baseUrl} is not a verified EU no-train provider (ADR-0016 §3)`,
  );
}

export function assertAdvisoryProviderPosture(config: AdvisoryPostureConfig): AdvisoryPosture {
  const baseUrl = config.baseUrl ?? DEFAULT_ADVISORY_PROVIDER_URL;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return reject(baseUrl);
  }
  const hostname = url.hostname.toLowerCase();

  const isMistral =
    url.protocol === "https:" &&
    (hostname === "api.mistral.ai" || hostname.endsWith(".mistral.ai"));
  if (isMistral) {
    return { route: "third_party", providerName: "mistral", region: "EU", noTrain: true };
  }

  const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1";
  const isLocalEnv = config.nodeEnv === "development" || config.nodeEnv === "test";
  if (isLocalHost && isLocalEnv) {
    return { route: "third_party", providerName: "local", region: "EU", noTrain: true };
  }

  return reject(baseUrl);
}
