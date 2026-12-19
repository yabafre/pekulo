import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const securityTxtPath = resolve(process.cwd(), "public/.well-known/security.txt");
const content = readFileSync(securityTxtPath, "utf8");

describe("security.txt (story 14-3, AC-1)", () => {
  it("contains the required RFC 9116 fields", () => {
    expect(content).toContain("Contact: mailto:security@pekulo.app");
    expect(content).toContain("Canonical: https://pekulo.app/.well-known/security.txt");
    expect(content).toContain("Policy: https://pekulo.app/securite");
  });

  it("sets an Expires date after 2026-12-19 and within 365 days (RFC 9116 §2.5.5)", () => {
    const match = content.match(/^Expires: (.+)$/m);
    expect(match?.[1]).toBeTruthy();
    const expires = new Date(match![1]!);
    expect(Number.isNaN(expires.getTime())).toBe(false);
    const refMs = new Date("2026-12-19T00:00:00.000Z").getTime();
    expect(expires.getTime()).toBeGreaterThan(refMs);
    expect(expires.getTime()).toBeLessThanOrEqual(refMs + 365 * 24 * 60 * 60 * 1_000);
  });

  it("has no empty lines", () => {
    expect(content.split(/\r?\n/).filter((line) => line.length > 0)).toEqual(
      content.trimEnd().split(/\r?\n/),
    );
  });
});
