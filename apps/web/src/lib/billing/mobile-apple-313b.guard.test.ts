// apps/web/src/lib/billing/mobile-apple-313b.guard.test.ts
// Story 14-5 (AC-4, ADR-0021): interim Apple Guideline 3.1.3(b) compliance guard.
// During Epic 14 (before Epic 15 RevenueCat native IAP ships), `apps/mobile`
// MUST contain zero pricing copy, paywall prompts, or external Stripe checkout
// links across its production app/components/lib trees.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "vitest";

const MOBILE_ROOT = resolve(process.cwd(), "../mobile");
const SCAN_DIRS = ["app", "components", "lib"];
const SOURCE_EXT = /\.(ts|tsx|js|jsx|json)$/;

const FORBIDDEN_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "Stripe Checkout / Portal URL", regex: /(?:checkout|billing)\.stripe\.com/i },
  { label: "Stripe billing client reference", regex: /\bbillingClient\b/ },
  { label: "Paywall / upgrade error copy", regex: /\bUPGRADE_REQUIRED\b|\bpaywall\b/i },
  { label: "Founder / Plus pricing euros", regex: /(?:49\s*€|69\s*€|7[,.]99\s*€|€\s*49|€\s*69)/i },
  {
    label: "Upgrade / Founder marketing CTA",
    regex: /Offre Fondateur|Passer à Plus|Découvrir Pekulo Plus|abonnement Plus/i,
  },
];

function collectSourceFiles(dir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const files: string[] = [];
  for (const name of entries) {
    if (name === "__tests__" || name === "node_modules") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      files.push(...collectSourceFiles(full));
    } else if (SOURCE_EXT.test(name) && !name.includes(".test.") && !name.includes(".spec.")) {
      files.push(full);
    }
  }
  return files;
}

describe("Story 14-5 AC-4 — apps/mobile Apple 3.1.3(b) interim posture guard", () => {
  test("apps/mobile production source contains zero pricing text, paywalls, or external checkout links", () => {
    const files = SCAN_DIRS.flatMap((sub) => collectSourceFiles(join(MOBILE_ROOT, sub)));
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.regex.test(content)) {
          violations.push(`${file}: matched ${rule.label}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
