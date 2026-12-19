import { describe, expect, it } from "vitest";
import { recordFunnelEventSchema, recordFunnelEventResponseSchema } from "./analytics.schemas";

describe("recordFunnelEventSchema", () => {
  it("accepts every allowlisted funnel event", () => {
    for (const event of [
      "landing_view",
      "signup_view",
      "signup_created",
      "cap_set",
      "checkout_started",
    ] as const) {
      expect(recordFunnelEventSchema.parse({ event })).toEqual({ event });
    }
  });

  it("rejects unknown event names and extra PII-bearing fields", () => {
    expect(recordFunnelEventSchema.safeParse({ event: "page_view" }).success).toBe(false);
    expect(
      recordFunnelEventSchema.safeParse({ event: "landing_view", email: "alex@pekulo.app" })
        .success,
    ).toBe(false);
  });

  it("parses the recorded response", () => {
    expect(recordFunnelEventResponseSchema.parse({ status: "recorded" })).toEqual({
      status: "recorded",
    });
  });
});
