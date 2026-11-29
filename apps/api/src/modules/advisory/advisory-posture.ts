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

const DEFAULT_ADVISORY_PROVIDER_URL = "https://api.mistral.ai/v1/chat/completions";
const MISTRAL_HOST_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.mistral\.ai$/;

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

function sanitizeEndpoint(url: URL | null): string {
  if (!url) return "<unparseable URL>";
  return `${url.protocol}//${url.host}${url.pathname}`;
}

function reject(url: URL | null): never {
  throw new PekuloError(
    "BAD_REQUEST",
    `Advisory provider posture check failed: endpoint ${sanitizeEndpoint(url)} is not a verified EU no-train provider (ADR-0016 §3)`,
  );
}

export function assertAdvisoryProviderPosture(config: AdvisoryPostureConfig): AdvisoryPosture {
  const baseUrl = config.baseUrl ?? DEFAULT_ADVISORY_PROVIDER_URL;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return reject(null);
  }

  if (url.username !== "" || url.password !== "") {
    return reject(url);
  }

  const hostname = url.hostname.toLowerCase();

  const isMistral =
    url.protocol === "https:" &&
    (url.port === "" || url.port === "443") &&
    MISTRAL_HOST_PATTERN.test(hostname);
  if (isMistral) {
    return { route: "third_party", providerName: "mistral", region: "EU", noTrain: true };
  }

  const isHttpProtocol = url.protocol === "http:" || url.protocol === "https:";
  const isLocalHost = hostname === "localhost" || hostname === "127.0.0.1";
  const isLocalEnv = config.nodeEnv === "development" || config.nodeEnv === "test";
  if (isHttpProtocol && isLocalHost && isLocalEnv) {
    return { route: "third_party", providerName: "local", region: "EU", noTrain: true };
  }

  return reject(url);
}
