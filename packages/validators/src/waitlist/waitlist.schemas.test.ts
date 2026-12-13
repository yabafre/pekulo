import { describe, expect, it } from "vitest";
import { joinWaitlistSchema } from "./waitlist.schemas";

// AC-3 (verbatim from story 14-2-landing-pricing-and-waitlist:16):
//   Given a visitor submitting a valid email with explicit consent (`consent: true`) on `/`,
//   When `POST /v1/waitlist` runs, Then the entry persists idempotently in Postgres
//   (email normalized to lowercase and unique — duplicate submissions return HTTP 200
//   without creating a duplicate row), invalid email or missing consent returns HTTP 400,
//   exceeding the per-IP rate limit (15 requests / 60 s) returns HTTP 429 with `Retry-After`,
//   and the waitlist table enforces deny-all RLS for public PostgREST roles while passing
//   all repository schema, RLS, GDPR, and lint gates.
describe("joinWaitlistSchema", () => {
  it("normalizes email to lowercase and defaults source", () => {
    const parsed = joinWaitlistSchema.parse({
      email: "  Alex.Dupont@Example.FR ",
      consent: true,
    });
    expect(parsed).toEqual({
      email: "alex.dupont@example.fr",
      consent: true,
      source: "landing_waitlist",
    });
  });

  it("rejects missing or false consent", () => {
    const result = joinWaitlistSchema.safeParse({
      email: "alex@pekulo.app",
      consent: false,
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid email and unknown source", () => {
    expect(joinWaitlistSchema.safeParse({ email: "not-an-email", consent: true }).success).toBe(
      false,
    );
    expect(
      joinWaitlistSchema.safeParse({
        email: "alex@pekulo.app",
        consent: true,
        source: "arbitrary",
      }).success,
    ).toBe(false);
  });
});
