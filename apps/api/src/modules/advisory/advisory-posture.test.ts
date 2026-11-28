// apps/api/src/modules/advisory/advisory-posture.test.ts
// Tests for the advisory provider EU-posture assertor (story 12-3 AC-4, story 13-1 AC-2).
import { describe, expect, it } from "bun:test";
import { assertAdvisoryProviderPosture } from "./advisory-posture";
import { PekuloError } from "../../common/errors";

function expectBadRequest(fn: () => unknown): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(PekuloError);
    expect((err as PekuloError).code).toBe("BAD_REQUEST");
    return;
  }
  throw new Error("expected assertAdvisoryProviderPosture to throw BAD_REQUEST");
}

// AC-2 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
//   Given an advisory provider URL pointing to a non-EU or unverified host,
//   When assertAdvisoryProviderPosture runs, Then it throws BAD_REQUEST.
describe("assertAdvisoryProviderPosture (stories 12-3, 13-1)", () => {
  it("approves the default Mistral EU endpoint", () => {
    expect(assertAdvisoryProviderPosture({})).toEqual({
      route: "third_party",
      providerName: "mistral",
      region: "EU",
      noTrain: true,
    });
  });

  it("approves an explicit https Mistral endpoint and a Mistral subdomain", () => {
    expect(
      assertAdvisoryProviderPosture({ baseUrl: "https://api.mistral.ai/v1/chat/completions" })
        .providerName,
    ).toBe("mistral");
    expect(
      assertAdvisoryProviderPosture({
        baseUrl: "https://codestral.mistral.ai/v1/chat/completions",
      }).providerName,
    ).toBe("mistral");
  });

  it("approves localhost and 127.0.0.1 in development and test only", () => {
    expect(
      assertAdvisoryProviderPosture({
        baseUrl: "http://localhost:11434/v1/chat/completions",
        nodeEnv: "development",
      }).providerName,
    ).toBe("local");
    expect(
      assertAdvisoryProviderPosture({
        baseUrl: "http://127.0.0.1:11434/v1/chat/completions",
        nodeEnv: "test",
      }).providerName,
    ).toBe("local");
  });

  it("rejects openrouter.ai (story 12-3 bypass removed)", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "https://openrouter.ai/api/v1/chat/completions" }),
    );
  });

  it("rejects an eu-* lookalike host (story 12-3 startsWith bypass removed)", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "https://eu-evil.example/v1/chat/completions" }),
    );
  });

  it("rejects a host that merely contains mistral.ai", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "https://api.mistral.ai.evil.example/v1" }),
    );
  });

  it("rejects plain http to Mistral", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "http://api.mistral.ai/v1/chat/completions" }),
    );
  });

  it("rejects a non-EU provider", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "https://api.openai.com/v1/chat/completions" }),
    );
  });

  it("rejects localhost in production and when nodeEnv is unknown", () => {
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({
        baseUrl: "http://localhost:11434/v1/chat/completions",
        nodeEnv: "production",
      }),
    );
    expectBadRequest(() =>
      assertAdvisoryProviderPosture({ baseUrl: "http://localhost:11434/v1/chat/completions" }),
    );
  });

  it("rejects an unparseable URL", () => {
    expectBadRequest(() => assertAdvisoryProviderPosture({ baseUrl: "not a url" }));
  });
});
