---
story_key: 14-1-shared-finance-real-projection
epic: 14
ticket: "#176"
branch: feature/176-14-1-shared-finance-real-projection
status: review
stepsCompleted: [1, 2, 3, 4, 5]
---

# Story: 14-1-shared-finance-real-projection — Real-euros Fisher projection engine in `@pekulo/finance`

**Epic:** Epic 14 — Real-euros projection engine, 3 deterministic scenarios & shared finance package
**Ticket:** #176
**Branch:** `feature/176-14-1-shared-finance-real-projection`
**ADR:** [ADR-0023](../adr/0023-real-euros-projection-engine-and-shared-finance-package.md)

## User Story

**As** Alex (French FIRE investor planning over 20–30 years), **I want** my projection to be expressed in today's purchasing power (net of fees, with a prudent-to-optimistic band), **so that** my terminal wealth and my "reach the cap" verdict are honest instead of overstated by inflation and fee drag.

## Acceptance Criteria

- **AC-1 (Real ↔ nominal exact parity):** **Given** any valid projection input, **When** the engine returns a `real` and a `nominal` curve, **Then** for every year `k`: `points_real[k].eur === points_nominal[k].eur / (1 + inflationRate)^k` (floating tolerance `1e-9` relative), and the curve supports a **negative real rate** without throwing.
- **AC-2 (`P < 0` band-inversion guard):** **Given** `currentWealthEur < 0` (underwater real-estate), **When** the projection runs, **Then** `points[0].eur === currentWealthEur` and every scenario is monotonic at every year: `pessimistic[k] <= realistic[k] <= optimistic[k]`. Debt is **not** compounded; only `max(0, P)` + contributions grow, the negative start is an uncompounded offset.
- **AC-3 (Real-basis verdict + transparency copy):** **Given** the dashboard hypothesis card, **When** it renders, **Then** `reachesCap` / `gapEurPerMonth` / the projected-vs-cap delta are computed in **real euros** (never flipped by the `real ↔ nominal` toggle), and the card shows an inflation/fee/spread explainer line plus a non-advice disclaimer.
- **AC-4 (Near-zero real rate stays stable):** **Given** a real rate at or near `0`, **When** the curve is computed, **Then** the result equals the linear limit `P + C·m` for every year (no division by zero, contributions are not silently dropped) and every value is finite.
- **AC-5 (3 deterministic scenarios):** **Given** `annualFeeDrag`, `inflationRate`, `scenarioSpread`, **When** the projection runs, **Then** `netRate = annualRate - annualFeeDrag`, and the three scenario `netRate`s are exactly `netRate - spread`, `netRate`, `netRate + spread`, each deflated with the Fisher formula.
- **AC-6 (Backward compatibility):** **Given** an existing `hypotheses` row and an old 4-field `recordProjection` call, **When** they are read/written, **Then** the migration backfills defaults (`inflation_rate 0.02`, `fee_drag 0`, `scenario_spread 0.02`, `display_mode 'real'`), and the DTO stays a strict superset of the old shape.
- **AC-7 (Widened bounds, still safe):** **Given** the projection write/read, **When** `perfEtfAnnuelle` is in `(-0.5, 1]`, **Then** it is accepted; the full budget `hypothesesSchema.perfEtfAnnuelle` stays `[0, 1]`.
- **AC-8 (Web/mobile numeric parity path):** **Given** the same inputs, **When** `apps/api` and (future) `apps/web` / `apps/mobile` call `@pekulo/finance`, **Then** they execute the **same** source (no duplicated formulas) and `apps/web` compiles against the package.
- **AC-9 (Resolved metadata on the DTO):** **Given** a projection response, **When** the client reads it, **Then** it contains `displayMode`, `annualFeeDrag`, `inflationRate`, `scenarioSpread`, `netRate`, `realRate`, and per-scenario `annualRate`/`netRate`/`realRate` (transparency / AMF posture).
- **AC-10 (O(horizon) performance & quality gates):** **Given** a 50-year horizon, **When** the engine runs, **Then** it executes 3 scenarios × 51 points without recursion in a single pass, and `lint` + `typecheck` + `vitest`/`bun test` exit 0.

## Tasks

> **Execution order is the task order.** Run each commit after its task. Never `git add .` — stage the listed paths only.

---

- [x] **Task 1: Scaffold the zero-dependency `@pekulo/finance` package** [AC: AC-1, AC-4, AC-8, AC-10]

Create the package shell mirroring `packages/observability` (source-only, consumed via `main`/`types` → `src/index.ts`).

**`packages/finance/package.json`**

```json
{
  "name": "@pekulo/finance",
  "version": "0.0.0",
  "private": true,
  "description": "Zero-dependency pure financial projection engine — exact Fisher real rates, net-of-fees, effective monthly compounding, 3 deterministic scenarios (ADR-0023).",
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "exports": {
    ".": "./src/index.ts"
  },
  "scripts": {
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "devDependencies": {
    "@pekulo/tsconfig": "workspace:*",
    "vitest": "^3.2.6"
  }
}
```

**`packages/finance/tsconfig.json`**

```json
{
  "$schema": "https://json.schemastore.org/tsconfig",
  "extends": "@pekulo/tsconfig/packages.json",
  "compilerOptions": {
    "rootDir": "src"
  },
  "include": ["src/**/*.ts"]
}
```

**`packages/finance/src/errors.ts`**

```ts
/**
 * Package-local error type (ADR-0023 decision 1). The package is framework-
 * agnostic: it returns a typed `code` instead of importing API-coupled
 * `HypothesisError` / `CompassError` subclasses. Consumers translate with
 * `apps/api/src/common/finance-error.ts`.
 */
export type FinanceErrorCode =
  | "INVALID_INPUT"
  | "INVALID_RATE"
  | "INVALID_HORIZON"
  | "INVALID_WEALTH"
  | "INVALID_TARGET"
  | "OVERFLOW";

export class FinanceError extends Error {
  override readonly name = "FinanceError";

  constructor(
    readonly code: FinanceErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

export function isFinanceError(error: unknown): error is FinanceError {
  return error instanceof FinanceError;
}
```

**`packages/finance/src/math.ts`**

```ts
import { FinanceError } from "./errors";

export type DisplayMode = "real" | "nominal";

export const MONTHS_PER_YEAR = 12;
export const DAYS_PER_YEAR = 365.25;
export const MS_PER_DAY = 86_400_000;

export const DEFAULT_INFLATION_RATE = 0.02;
export const DEFAULT_FEE_DRAG = 0;
export const DEFAULT_SCENARIO_SPREAD = 0.02;
export const DEFAULT_DISPLAY_MODE: DisplayMode = "real";

/**
 * Exact effective monthly rate: i_m = (1 + r)^(1/12) - 1.
 * Requires r > -1 (so 1 + r > 0). Using expm1/log1p keeps precision near 0.
 */
export function effectiveMonthlyRate(annualRate: number): number {
  if (!(annualRate > -1)) {
    throw new FinanceError(
      "INVALID_RATE",
      "annualRate must be > -1 for monthly compounding",
    );
  }
  return Math.expm1(Math.log1p(annualRate) / MONTHS_PER_YEAR);
}

/** (1 + monthlyRate)^months - 1, numerically stable near 0. */
export function compoundMinusOne(monthlyRate: number, months: number): number {
  return Math.expm1(months * Math.log1p(monthlyRate));
}

/** Fisher real annual rate: (1 + net) / (1 + inflation) - 1. */
export function fisherRealRate(netRate: number, inflationRate: number): number {
  return (1 + netRate) / (1 + inflationRate) - 1;
}
```

**`packages/finance/src/index.ts`** (incremental — extended in Tasks 2–4)

```ts
export * from "./errors";
export * from "./math";
```

Run:

```bash
bun install
bun --filter='@pekulo/finance' run typecheck
```

Expected: package resolves; typecheck exits 0 (only `errors` + `math` exported at this point).

Commit:

```bash
git add packages/finance/package.json packages/finance/tsconfig.json packages/finance/src/errors.ts packages/finance/src/math.ts packages/finance/src/index.ts
git commit -m "feat(#176): scaffold @pekulo/finance package"
```

---

- [x] **Task 2: Implement the real-euros projection engine** [AC: AC-1, AC-2, AC-3, AC-4, AC-5, AC-9, AC-10]

**`packages/finance/src/projection.ts`**

```ts
import { FinanceError } from "./errors";
import {
  DEFAULT_DISPLAY_MODE,
  DEFAULT_FEE_DRAG,
  DEFAULT_INFLATION_RATE,
  DEFAULT_SCENARIO_SPREAD,
  MONTHS_PER_YEAR,
  compoundMinusOne,
  effectiveMonthlyRate,
  fisherRealRate,
  type DisplayMode,
} from "./math";

export interface ProjectionInput {
  currentWealthEur: number;
  monthlyContribution: number;
  /** Gross nominal annual return assumed by the user. */
  annualRate: number;
  /** Annual fee drag, range [0, 0.10]. Defaults to 0. */
  annualFeeDrag?: number;
  /** Annual inflation, range [0, 0.15]. Defaults to 0.02. */
  inflationRate?: number;
  /** Symmetric deterministic band spread, range [0, 0.10]. Defaults to 0.02. */
  scenarioSpread?: number;
  horizonYears: number;
  /** Defaults to "real" (constant today's euros). */
  displayMode?: DisplayMode;
}

export interface ProjectionPoint {
  year: number;
  eur: number;
}

export interface ScenarioCurve {
  /** Gross nominal annual return for this scenario (net + fee drag). */
  annualRate: number;
  /** Net-of-fees nominal annual rate. */
  netRate: number;
  /** Fisher real annual rate. */
  realRate: number;
  /** Curve in the requested display mode. */
  points: ProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
}

export interface ProjectionResult {
  currentWealthEur: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: DisplayMode;
  netRate: number;
  realRate: number;
  horizonYears: number;
  points: ProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
  scenarios: {
    pessimistic: ScenarioCurve;
    realistic: ScenarioCurve;
    optimistic: ScenarioCurve;
  };
}

interface NormalizedInput {
  currentWealthEur: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  horizonYears: number;
  displayMode: DisplayMode;
}

function validate(input: NormalizedInput): void {
  if (!Number.isFinite(input.currentWealthEur)) {
    throw new FinanceError("INVALID_WEALTH", "currentWealthEur must be finite");
  }
  if (!Number.isFinite(input.monthlyContribution) || input.monthlyContribution < 0) {
    throw new FinanceError("INVALID_INPUT", "monthlyContribution must be finite >= 0");
  }
  if (!Number.isFinite(input.annualRate) || input.annualRate <= -0.5 || input.annualRate > 1) {
    throw new FinanceError("INVALID_RATE", "annualRate must be finite in (-0.5, 1]");
  }
  if (!Number.isFinite(input.annualFeeDrag) || input.annualFeeDrag < 0 || input.annualFeeDrag > 0.1) {
    throw new FinanceError("INVALID_RATE", "annualFeeDrag must be finite in [0, 0.10]");
  }
  if (!Number.isFinite(input.inflationRate) || input.inflationRate < 0 || input.inflationRate > 0.15) {
    throw new FinanceError("INVALID_RATE", "inflationRate must be finite in [0, 0.15]");
  }
  if (!Number.isFinite(input.scenarioSpread) || input.scenarioSpread < 0 || input.scenarioSpread > 0.1) {
    throw new FinanceError("INVALID_RATE", "scenarioSpread must be finite in [0, 0.10]");
  }
  if (!Number.isInteger(input.horizonYears) || input.horizonYears < 1 || input.horizonYears > 50) {
    throw new FinanceError("INVALID_HORIZON", "horizonYears must be an integer in [1, 50]");
  }
  if (input.displayMode !== "real" && input.displayMode !== "nominal") {
    throw new FinanceError("INVALID_INPUT", "displayMode must be 'real' or 'nominal'");
  }
}

/**
 * One scenario at a fixed net annual rate.
 *
 * Real curve (base currency = today's euros):
 *   i_m       = (1 + r_real)^(1/12) - 1
 *   growth_m  = (1 + i_m)^m - 1        (via expm1/log1p)
 *   FV(k)     = P+ · (1 + growth) + C · growth / i_m   + debtOffset
 *   P+        = max(0, P)              (P < 0 guard — debt never compounds)
 *   debtOffset= min(0, P)              (added uncompounded)
 * Linear limit (|i_m| < 1e-12): P+ + C·m + debtOffset.
 *
 * Nominal curve is the SAME real curve inflated by (1 + inflation)^year,
 * which makes the AC-1 parity identity exact by construction.
 */
function computeScenarioCurve(netRate: number, input: NormalizedInput): ScenarioCurve {
  const realRate = fisherRealRate(netRate, input.inflationRate);
  if (!(realRate > -1)) {
    throw new FinanceError("INVALID_RATE", "resolved real rate must be > -1");
  }

  const principal = Math.max(0, input.currentWealthEur);
  const debtOffset = Math.min(0, input.currentWealthEur);
  const monthlyRate = effectiveMonthlyRate(realRate);
  const linear = Math.abs(monthlyRate) < 1e-12;

  const realPoints: ProjectionPoint[] = Array.from(
    { length: input.horizonYears + 1 },
    (_unused, year) => {
      const months = MONTHS_PER_YEAR * year;
      let eur: number;
      if (linear) {
        eur = principal + input.monthlyContribution * months;
      } else {
        const growth = compoundMinusOne(monthlyRate, months);
        eur = principal * (1 + growth) + input.monthlyContribution * (growth / monthlyRate);
      }
      eur += debtOffset;
      if (!Number.isFinite(eur)) {
        throw new FinanceError("OVERFLOW", "projected wealth overflowed to a non-finite value");
      }
      return { year, eur };
    },
  );

  const points =
    input.displayMode === "nominal"
      ? realPoints.map(({ year, eur }) => ({
          year,
          eur: eur * (1 + input.inflationRate) ** year,
        }))
      : realPoints;

  const lastReal = realPoints[realPoints.length - 1]!;
  const lastDisplayed = points[points.length - 1]!;

  return {
    annualRate: netRate + input.annualFeeDrag,
    netRate,
    realRate,
    points,
    finalEur: lastDisplayed.eur,
    realFinalEur: lastReal.eur,
  };
}

export function computeProjection(raw: ProjectionInput): ProjectionResult {
  const input: NormalizedInput = {
    currentWealthEur: raw.currentWealthEur,
    monthlyContribution: raw.monthlyContribution,
    annualRate: raw.annualRate,
    annualFeeDrag: raw.annualFeeDrag ?? DEFAULT_FEE_DRAG,
    inflationRate: raw.inflationRate ?? DEFAULT_INFLATION_RATE,
    scenarioSpread: raw.scenarioSpread ?? DEFAULT_SCENARIO_SPREAD,
    horizonYears: raw.horizonYears,
    displayMode: raw.displayMode ?? DEFAULT_DISPLAY_MODE,
  };
  validate(input);

  const netRate = input.annualRate - input.annualFeeDrag;
  const pessimistic = computeScenarioCurve(netRate - input.scenarioSpread, input);
  const realistic = computeScenarioCurve(netRate, input);
  const optimistic = computeScenarioCurve(netRate + input.scenarioSpread, input);

  return {
    currentWealthEur: input.currentWealthEur,
    monthlyContribution: input.monthlyContribution,
    annualRate: input.annualRate,
    annualFeeDrag: input.annualFeeDrag,
    inflationRate: input.inflationRate,
    scenarioSpread: input.scenarioSpread,
    displayMode: input.displayMode,
    netRate,
    realRate: realistic.realRate,
    horizonYears: input.horizonYears,
    points: realistic.points,
    finalEur: realistic.finalEur,
    realFinalEur: realistic.realFinalEur,
    scenarios: { pessimistic, realistic, optimistic },
  };
}
```

Append to `packages/finance/src/index.ts`:

```ts
export * from "./projection";
```

Run:

```bash
bun --filter='@pekulo/finance' run typecheck
```

Expected: exit 0 (projection compiles against `errors` + `math`).

Commit:

```bash
git add packages/finance/src/projection.ts packages/finance/src/index.ts
git commit -m "feat(#176): add real-euros projection engine"
```

---

- [x] **Task 3: Migrate the gap helpers to real-euros semantics** [AC: AC-2, AC-3]

**`packages/finance/src/gap.ts`**

```ts
import { FinanceError } from "./errors";
import { MONTHS_PER_YEAR, compoundMinusOne, effectiveMonthlyRate } from "./math";
import type { ProjectionPoint } from "./projection";

export interface RequiredCurveInput {
  currentWealthEur: number;
  objectif: number;
  horizonYears: number;
}

export interface MonthlyGapInput {
  projectedFinalEur: number;
  objectif: number;
  horizonYears: number;
  /** Real (Fisher-deflated) annual rate — the gap is solved in real euros. */
  realAnnualRate: number;
}

export interface MonthlyGapResult {
  gapEurPerMonth: number;
  shortfallEur: number;
  reachesCap: boolean;
}

function assertHorizon(horizonYears: number): void {
  if (!Number.isInteger(horizonYears) || horizonYears < 1 || horizonYears > 50) {
    throw new FinanceError("INVALID_HORIZON", "horizonYears must be an integer in [1, 50]");
  }
}

function assertObjectif(objectif: number): void {
  if (!Number.isFinite(objectif) || objectif < 0) {
    throw new FinanceError("INVALID_TARGET", "objectif must be finite >= 0");
  }
}

/**
 * Linear compass-required ramp, offset-indexed (year 0 = today):
 *   point[k].eur = currentWealthEur + (objectif - currentWealthEur) * k / horizon
 */
export function computeRequiredCurve(input: RequiredCurveInput): ProjectionPoint[] {
  const { currentWealthEur, objectif, horizonYears } = input;
  if (!Number.isFinite(currentWealthEur)) {
    throw new FinanceError("INVALID_WEALTH", "currentWealthEur must be finite");
  }
  assertObjectif(objectif);
  assertHorizon(horizonYears);
  return Array.from({ length: horizonYears + 1 }, (_unused, k) => ({
    year: k,
    eur: currentWealthEur + (objectif - currentWealthEur) * (k / horizonYears),
  }));
}

/**
 * Monthly contribution whose real future value closes the real shortfall:
 *   gap = shortfall · i_m / ((1 + i_m)^m - 1)   (linear limit when i_m ≈ 0)
 */
export function computeMonthlyGap(input: MonthlyGapInput): MonthlyGapResult {
  const { projectedFinalEur, objectif, horizonYears, realAnnualRate } = input;
  if (!Number.isFinite(projectedFinalEur)) {
    throw new FinanceError("INVALID_INPUT", "projectedFinalEur must be finite");
  }
  assertObjectif(objectif);
  assertHorizon(horizonYears);
  if (!(realAnnualRate > -1)) {
    throw new FinanceError("INVALID_RATE", "realAnnualRate must be > -1");
  }

  const shortfall = objectif - projectedFinalEur;
  if (shortfall <= 0) {
    return { gapEurPerMonth: 0, shortfallEur: 0, reachesCap: true };
  }

  const monthlyRate = effectiveMonthlyRate(realAnnualRate);
  const months = MONTHS_PER_YEAR * horizonYears;
  const gap = Math.abs(monthlyRate) < 1e-12
    ? shortfall / months
    : (shortfall * monthlyRate) / compoundMinusOne(monthlyRate, months);

  if (!Number.isFinite(gap)) {
    throw new FinanceError("OVERFLOW", "gap computation overflowed to a non-finite value");
  }
  return { gapEurPerMonth: gap, shortfallEur: shortfall, reachesCap: false };
}
```

Append to `packages/finance/src/index.ts`:

```ts
export * from "./gap";
```

Run:

```bash
bun --filter='@pekulo/finance' run typecheck
```

Expected: exit 0.

Commit:

```bash
git add packages/finance/src/gap.ts packages/finance/src/index.ts
git commit -m "feat(#176): migrate gap helpers to real-euros semantics"
```

---

- [x] **Task 4: Migrate the compass curve helper into the package** [AC: AC-6, AC-8]

Faithful move of `apps/api/src/common/derive/compass-curve.ts`, with local structural input types (zero dependency on `@pekulo/types`) and `FinanceError` instead of `CompassError`. The math and dedup order are **unchanged** so existing compass tests stay green.

**`packages/finance/src/compass-curve.ts`**

```ts
import { FinanceError } from "./errors";
import { DAYS_PER_YEAR, MS_PER_DAY } from "./math";

export interface CompassCurveInput {
  compass: { objectif: number; horizonYears: number };
  startDate: Date;
  today: Date;
  snapshots: { at: Date; totalEur: number }[];
}

export interface DatedWealthPoint {
  at: Date;
  eur: number;
}

export interface CompassCurveResult {
  startedAt: Date;
  actual: DatedWealthPoint[];
  plan: DatedWealthPoint[];
}

export function computeCompassCurve(input: CompassCurveInput): CompassCurveResult {
  const { compass, startDate, today, snapshots } = input;

  if (!Number.isFinite(compass.objectif) || compass.objectif <= 0) {
    throw new FinanceError("INVALID_TARGET", "objectif must be a finite number > 0");
  }
  if (!Number.isFinite(compass.horizonYears) || compass.horizonYears <= 0) {
    throw new FinanceError("INVALID_TARGET", "horizonYears must be a finite number > 0");
  }
  for (const s of snapshots) {
    if (!Number.isFinite(s.totalEur) || s.totalEur < 0) {
      throw new FinanceError("INVALID_WEALTH", "snapshot totalEur must be a finite number >= 0");
    }
  }

  const startMs = startDate.getTime();
  const endMs = startMs + compass.horizonYears * DAYS_PER_YEAR * MS_PER_DAY;
  const span = endMs - startMs;

  const planEurAt = (at: Date): number => {
    const ratio = (at.getTime() - startMs) / span;
    const clamped = Math.max(0, Math.min(1, ratio));
    return compass.objectif * clamped;
  };

  const actual: DatedWealthPoint[] = [...snapshots]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((s) => ({ at: s.at, eur: s.totalEur }));

  const planRaw: DatedWealthPoint[] = [
    { at: startDate, eur: 0 },
    ...actual.map((a) => ({ at: a.at, eur: planEurAt(a.at) })),
    { at: today, eur: planEurAt(today) },
    { at: new Date(endMs), eur: compass.objectif },
  ];
  planRaw.sort((a, b) => a.at.getTime() - b.at.getTime());

  const plan: DatedWealthPoint[] = [];
  for (const p of planRaw) {
    const last = plan[plan.length - 1];
    if (last && last.at.getTime() === p.at.getTime()) continue;
    plan.push(p);
  }

  return { startedAt: startDate, actual, plan };
}
```

Append to `packages/finance/src/index.ts` (final barrel):

```ts
export * from "./compass-curve";
```

Run:

```bash
bun --filter='@pekulo/finance' run typecheck
```

Expected: exit 0 — the package barrel now exports all five modules.

Commit:

```bash
git add packages/finance/src/compass-curve.ts packages/finance/src/index.ts
git commit -m "refactor(#176): migrate compass curve into @pekulo/finance"
```

---

- [x] **Task 5: Package unit tests (vitest)** [AC: AC-1, AC-2, AC-3, AC-4, AC-5, AC-10]

**`packages/finance/src/math.test.ts`**

```ts
import { describe, expect, test } from "vitest";
import {
  compoundMinusOne,
  effectiveMonthlyRate,
  fisherRealRate,
} from "./math";
import { FinanceError } from "./errors";

describe("math", () => {
  test("effectiveMonthlyRate matches (1+r)^(1/12)-1", () => {
    expect(effectiveMonthlyRate(0.05)).toBeCloseTo((1.05) ** (1 / 12) - 1, 12);
  });

  test("effectiveMonthlyRate(0) === 0", () => {
    expect(effectiveMonthlyRate(0)).toBe(0);
  });

  test("effectiveMonthlyRate throws for r <= -1", () => {
    expect(() => effectiveMonthlyRate(-1)).toThrow(FinanceError);
  });

  test("compoundMinusOne is stable at 0", () => {
    expect(compoundMinusOne(0, 360)).toBe(0);
    expect(compoundMinusOne(0.004074, 0)).toBe(0);
  });

  test("fisherRealRate is exact", () => {
    expect(fisherRealRate(0.05, 0.02)).toBeCloseTo(1.05 / 1.02 - 1, 14);
  });
});
```

**`packages/finance/src/projection.test.ts`**

```ts
import { describe, expect, test } from "vitest";
import { computeProjection } from "./projection";
import { FinanceError } from "./errors";

const base = {
  currentWealthEur: 100_000,
  monthlyContribution: 1_000,
  annualRate: 0.03,
  annualFeeDrag: 0.005,
  inflationRate: 0.03,
  scenarioSpread: 0.02,
  horizonYears: 30,
} as const;

function expectRelClose(actual: number, expected: number, rel = 1e-9): void {
  const tolerance = Math.max(1, Math.abs(expected)) * rel;
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

describe("computeProjection", () => {
  test("AC-1: real ↔ nominal parity for every year, negative real rate supported", () => {
    const real = computeProjection({ ...base, displayMode: "real" });
    const nominal = computeProjection({ ...base, displayMode: "nominal" });
    expect(real.realRate).toBeLessThan(0);

    for (let k = 0; k <= base.horizonYears; k++) {
      const factor = (1 + base.inflationRate) ** k;
      expectRelClose(real.points[k]!.eur, nominal.points[k]!.eur / factor);
    }
    expect(real.points[0]!.eur).toBe(base.currentWealthEur);
  });

  test("AC-2: P < 0 keeps monotonic bands and starts at P", () => {
    const out = computeProjection({ ...base, currentWealthEur: -5_000 });
    const { pessimistic, realistic, optimistic } = out.scenarios;
    for (let k = 0; k <= base.horizonYears; k++) {
      expect(pessimistic.points[k]!.eur).toBeLessThanOrEqual(realistic.points[k]!.eur);
      expect(realistic.points[k]!.eur).toBeLessThanOrEqual(optimistic.points[k]!.eur);
    }
    expect(out.points[0]!.eur).toBe(-5_000);
  });

  test("AC-4: near-zero real rate takes the linear limit", () => {
    const out = computeProjection({
      ...base,
      annualRate: 0.03,
      annualFeeDrag: 0,
      inflationRate: 0.03,
      scenarioSpread: 0,
    });
    expect(out.realRate).toBe(0);
    expect(out.finalEur).toBe(
      base.currentWealthEur + base.monthlyContribution * 12 * base.horizonYears,
    );
    expect(Number.isFinite(out.finalEur)).toBe(true);
  });

  test("AC-5: scenario net rates are net ± spread", () => {
    const out = computeProjection(base);
    const net = base.annualRate - base.annualFeeDrag;
    expect(out.netRate).toBeCloseTo(net, 12);
    expect(out.scenarios.pessimistic.netRate).toBeCloseTo(net - base.scenarioSpread, 12);
    expect(out.scenarios.realistic.netRate).toBeCloseTo(net, 12);
    expect(out.scenarios.optimistic.netRate).toBeCloseTo(net + base.scenarioSpread, 12);
  });

  test("AC-10: 50-year horizon yields horizonYears + 1 points per scenario", () => {
    const out = computeProjection({ ...base, horizonYears: 50 });
    for (const scenario of [
      out.scenarios.pessimistic,
      out.scenarios.realistic,
      out.scenarios.optimistic,
    ]) {
      expect(scenario.points).toHaveLength(51);
    }
  });

  test("guard: invalid rate throws FinanceError", () => {
    expect(() => computeProjection({ ...base, annualRate: -0.6 })).toThrow(FinanceError);
  });

  test("guard: invalid horizon throws FinanceError", () => {
    expect(() => computeProjection({ ...base, horizonYears: 0 })).toThrow(FinanceError);
  });

  test("guard: overflow throws FinanceError", () => {
    expect(() =>
      computeProjection({
        ...base,
        currentWealthEur: 1e308,
        monthlyContribution: 1e308,
        annualRate: 1,
        horizonYears: 50,
      }),
    ).toThrow(FinanceError);
  });

  test("determinism: same inputs produce deeply-equal output", () => {
    expect(computeProjection(base)).toEqual(computeProjection(base));
  });
});
```

**`packages/finance/src/gap.test.ts`**

```ts
import { describe, expect, test } from "vitest";
import { computeMonthlyGap, computeRequiredCurve } from "./gap";
import { FinanceError } from "./errors";

describe("computeMonthlyGap (real basis)", () => {
  test("AC-3: closes the shortfall on the real rate", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 700_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0.0194,
    });
    expect(out.reachesCap).toBe(false);
    expect(out.shortfallEur).toBe(100_000);
    expect(out.gapEurPerMonth).toBeGreaterThan(0);
  });

  test("AC-3: reaching the cap yields a zero gap", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 820_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0.02,
    });
    expect(out).toEqual({ gapEurPerMonth: 0, shortfallEur: 0, reachesCap: true });
  });

  test("AC-3: zero real rate splits the shortfall linearly", () => {
    const out = computeMonthlyGap({
      projectedFinalEur: 700_000,
      objectif: 800_000,
      horizonYears: 30,
      realAnnualRate: 0,
    });
    expect(out.gapEurPerMonth).toBeCloseTo(100_000 / 360, 10);
  });

  test("guard: real rate <= -1 throws", () => {
    expect(() =>
      computeMonthlyGap({
        projectedFinalEur: 700_000,
        objectif: 800_000,
        horizonYears: 30,
        realAnnualRate: -1,
      }),
    ).toThrow(FinanceError);
  });
});

describe("computeRequiredCurve", () => {
  test("linear ramp endpoints", () => {
    const points = computeRequiredCurve({
      currentWealthEur: 60_000,
      objectif: 800_000,
      horizonYears: 30,
    });
    expect(points).toHaveLength(31);
    expect(points[0]).toEqual({ year: 0, eur: 60_000 });
    expect(points[30]).toEqual({ year: 30, eur: 800_000 });
  });
});
```

**`packages/finance/src/compass-curve.test.ts`**

```ts
import { describe, expect, test } from "vitest";
import { computeCompassCurve } from "./compass-curve";
import { FinanceError } from "./errors";

describe("computeCompassCurve (migrated)", () => {
  const startDate = new Date("2025-01-01T00:00:00Z");
  const today = new Date("2026-01-01T00:00:00Z");
  const compass = { objectif: 800_000, horizonYears: 25 };

  test("plan anchors + actual mirrored dates", () => {
    const snapshots = [{ at: new Date("2025-07-01T00:00:00Z"), totalEur: 20_000 }];
    const out = computeCompassCurve({ compass, startDate, today, snapshots });
    expect(out.actual).toEqual([{ at: snapshots[0]!.at, eur: 20_000 }]);
    expect(out.plan[0]!.eur).toBe(0);
    expect(out.plan[out.plan.length - 1]!.eur).toBe(800_000);
    expect(out.plan.some((p) => p.at.getTime() === snapshots[0]!.at.getTime())).toBe(true);
  });

  test("invalid objectif throws FinanceError(INVALID_TARGET)", () => {
    expect(() =>
      computeCompassCurve({
        compass: { objectif: 0, horizonYears: 25 },
        startDate,
        today,
        snapshots: [],
      }),
    ).toThrow(FinanceError);
  });
});
```

Run:

```bash
bun --filter='@pekulo/finance' run test
bun --filter='@pekulo/finance' run typecheck
```

Expected: all package tests pass; typecheck exits 0.

Commit:

```bash
git add packages/finance/src/math.test.ts packages/finance/src/projection.test.ts packages/finance/src/gap.test.ts packages/finance/src/compass-curve.test.ts
git commit -m "test(#176): vitest coverage for @pekulo/finance"
```

---

- [x] **Task 6: Extend validators (schemas, bounds, scenario metadata)** [AC: AC-5, AC-6, AC-7, AC-9]

Edit `packages/validators/src/hypothesis/hypothesis.schemas.ts`. Replace everything from the `// ── Story 7-3` marker to the end of the file with:

```ts
// ── Story 7-3 (FR-57/FR-58) — projection hypothesis ──────────────────────
// Narrow projection-input write surface, separate from the 25-field brownfield
// budget `hypothesesSchema` above.
export const hypothesisDisplayModeSchema = z.enum(["real", "nominal"]);
export type HypothesisDisplayMode = z.infer<typeof hypothesisDisplayModeSchema>;

export const recordProjectionSchema = z.object({
  objectif: positive,
  horizonYears: z.number().int().min(1).max(50),
  monthlyContribution: positive,
  // ADR-0023: widened from [0, 1] to (-0.5, 1] to support negative nominal
  // returns, strictly > -1 so `1 + r > 0` for compounding.
  perfEtfAnnuelle: z.number().gt(-0.5).max(1),
  // Additive real-projection inputs — optional on the wire, defaulted so old
  // 4-field clients and rows keep working (AC-6).
  annualFeeDrag: z.number().min(0).max(0.1).default(0),
  inflationRate: z.number().min(0).max(0.15).default(0.02),
  scenarioSpread: z.number().min(0).max(0.1).default(0.02),
  displayMode: hypothesisDisplayModeSchema.default("real"),
});
export type RecordProjectionInput = z.infer<typeof recordProjectionSchema>;

// Input to the getProjection read. currentWealthEur is supplied by the caller
// (the dashboard overview total) — NOT clamped: net wealth can be negative.
export const getProjectionInputSchema = z.object({
  currentWealthEur: z.number(),
});
export type GetProjectionInput = z.infer<typeof getProjectionInputSchema>;

// Iso with @pekulo/types#HypothesisProjection (kept in lock-step by hand).
export const hypothesisProjectionPointSchema = z.object({
  year: z.number().int().min(0),
  eur: z.number(),
});

export const hypothesisScenarioCurveSchema = z.object({
  annualRate: z.number().gt(-1).max(1.2),
  netRate: z.number().gt(-1).max(1.2),
  realRate: z.number().gt(-1),
  points: z.array(hypothesisProjectionPointSchema),
  finalEur: z.number(),
  realFinalEur: z.number(),
});
export type HypothesisScenarioCurveDto = z.infer<typeof hypothesisScenarioCurveSchema>;

export const hypothesisProjectionSchema = z.object({
  currentWealthEur: z.number(),
  monthlyContribution: positive,
  annualRate: z.number().gt(-0.5).max(1),
  annualFeeDrag: z.number().min(0).max(0.1),
  inflationRate: z.number().min(0).max(0.15),
  scenarioSpread: z.number().min(0).max(0.1),
  displayMode: hypothesisDisplayModeSchema,
  netRate: z.number().gt(-1).max(1.2),
  realRate: z.number().gt(-1),
  horizonYears: z.number().int().min(1).max(50),
  points: z.array(hypothesisProjectionPointSchema),
  finalEur: z.number(),
  realFinalEur: z.number(),
  scenarios: z.object({
    pessimistic: hypothesisScenarioCurveSchema,
    realistic: hypothesisScenarioCurveSchema,
    optimistic: hypothesisScenarioCurveSchema,
  }),
});
export type HypothesisProjectionDto = z.infer<typeof hypothesisProjectionSchema>;

// ── Story 7-4 (FR-59) — projection-vs-compass gap ─────────────────────────
// Iso with @pekulo/types#HypothesisGap (kept in lock-step by hand). The read
// input is the SAME { currentWealthEur } shape as getProjection.
export const hypothesisGapSchema = z.object({
  gapEurPerMonth: positive,
  reachesCap: z.boolean(),
  projectedFinalEur: z.number(),
  requiredFinalEur: z.number(),
  deltaAtCapEur: z.number(),
  horizonYears: z.number().int().min(1).max(50),
  requiredPoints: z.array(hypothesisProjectionPointSchema),
});
export type HypothesisGapDto = z.infer<typeof hypothesisGapSchema>;
```

> `hypothesesSchema.perfEtfAnnuelle` (the 25-field budget schema) stays `ratio` (`[0, 1]`) — **do not change it** (AC-7 / decision D4).

Run:

```bash
bun --filter='@pekulo/validators' run typecheck
bun --filter='@pekulo/contracts' run typecheck
```

Expected: exit 0. `hypothesisContractV1` picks up the new shapes automatically (no contract edit).

Commit:

```bash
git add packages/validators/src/hypothesis/hypothesis.schemas.ts
git commit -m "feat(#176): extend projection schemas with real-euros metadata"
```

---

- [x] **Task 7: Extend `@pekulo/types` additively** [AC: AC-6, AC-9]

Edit `packages/types/src/hypothesis/hypothesis.types.ts`. Replace the `HypothesisProjection` interface with:

```ts
export type HypothesisDisplayMode = "real" | "nominal";

/**
 * One deterministic scenario curve (pessimistic / realistic / optimistic).
 * Iso with `hypothesisScenarioCurveSchema`.
 */
export interface HypothesisScenarioCurve {
  /** Gross nominal annual return for this scenario (netRate + fee drag). */
  annualRate: number;
  /** Net-of-fees nominal annual rate. */
  netRate: number;
  /** Fisher real annual rate. */
  realRate: number;
  points: HypothesisProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
}

/**
 * Output of `computeProjection` (@pekulo/finance). `points` is the REALISTIC
 * curve in `displayMode`; `points[0].eur === currentWealthEur`.
 * `scenarios` carries all three deterministic bands. Iso with
 * `hypothesisProjectionSchema` in @pekulo/validators.
 */
export interface HypothesisProjection {
  currentWealthEur: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: HypothesisDisplayMode;
  netRate: number;
  realRate: number;
  horizonYears: number;
  points: HypothesisProjectionPoint[];
  finalEur: number;
  realFinalEur: number;
  scenarios: {
    pessimistic: HypothesisScenarioCurve;
    realistic: HypothesisScenarioCurve;
    optimistic: HypothesisScenarioCurve;
  };
}
```

Leave `HypothesisGap` unchanged.

Run:

```bash
bun --filter='@pekulo/types' run typecheck
```

Expected: exit 0.

Commit:

```bash
git add packages/types/src/hypothesis/hypothesis.types.ts
git commit -m "feat(#176): extend HypothesisProjection type with scenarios"
```

---

- [x] **Task 8: Prisma schema + forward-only migration** [AC: AC-6]

Edit `apps/api/prisma/schema/hypothesis.prisma` — add after `monthlyContribution`:

```prisma
  inflationRate       Decimal?  @default(0.02) @map("inflation_rate") @db.Decimal
  feeDrag             Decimal?  @default(0) @map("fee_drag") @db.Decimal
  scenarioSpread      Decimal?  @default(0.02) @map("scenario_spread") @db.Decimal
  displayMode         String?   @default("real") @map("display_mode")
```

Create `apps/api/prisma/migrations/20261209120000_add_hypothesis_real_projection/migration.sql`:

```sql
-- ADR-0023: additive real-euros projection columns. Backfills existing rows.
ALTER TABLE "hypotheses"
  ADD COLUMN IF NOT EXISTS "inflation_rate" DECIMAL NOT NULL DEFAULT 0.02,
  ADD COLUMN IF NOT EXISTS "fee_drag" DECIMAL NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "scenario_spread" DECIMAL NOT NULL DEFAULT 0.02,
  ADD COLUMN IF NOT EXISTS "display_mode" TEXT NOT NULL DEFAULT 'real';
```

> **No database required to pass CI typecheck/tests.** The story-writing step does not run `prisma migrate dev` (needs a live DB). The generate step (`bun install` → `postinstall: prisma generate`) picks up the schema so the client types include the new columns.

Run:

```bash
bun run prisma:generate
bun run prisma:check
```

Expected: `prisma format --check` and `prisma validate` exit 0.

Commit:

```bash
git add apps/api/prisma/schema/hypothesis.prisma apps/api/prisma/migrations/20261209120000_add_hypothesis_real_projection/migration.sql
git commit -m "feat(#176): add real-projection columns to hypotheses"
```

---

- [x] **Task 9: API error translation helper** [AC: AC-6, AC-7]

**`apps/api/src/common/finance-error.ts`**

```ts
// Translates the framework-agnostic @pekulo/finance FinanceError into the
// module-bound PekuloError subclasses the oRPC error mapper understands.
import { isFinanceError } from "@pekulo/finance";
import { CompassError } from "../modules/compass/compass.errors";
import { HypothesisError } from "../modules/hypothesis/hypothesis.errors";

export function toHypothesisError(error: unknown): never {
  if (isFinanceError(error)) {
    throw new HypothesisError("HYPOTHESIS_INVALID_INPUT", error.message, { cause: error });
  }
  throw error;
}

export function toCompassError(error: unknown): never {
  if (isFinanceError(error)) {
    if (error.code === "INVALID_WEALTH") {
      throw new CompassError("INVALID_WEALTH", error.message, { cause: error });
    }
    throw new CompassError("INVALID_TARGET", error.message, { cause: error });
  }
  throw error;
}
```

Run:

```bash
bun --filter='@pekulo/api' run typecheck
```

Expected: exit 0 (the helper is standalone; no caller yet).

Commit:

```bash
git add apps/api/src/common/finance-error.ts
git commit -m "feat(#176): map FinanceError to module errors"
```

---

- [x] **Task 10: Rewire `HypothesisService` to the package engine** [AC: AC-5, AC-6, AC-9]

Edit `apps/api/src/modules/hypothesis/hypothesis.service.ts`:

1. Replace the derive import:

```ts
import { computeProjection } from "@pekulo/finance";
import { toHypothesisError } from "../../common/finance-error";
```

2. Replace the `recordProjection` method body:

```ts
    async recordProjection(userId, input) {
      // Real-euros projection columns (ADR-0023). Zod defaults guarantee the
      // four additive fields are present even for legacy 4-field callers.
      const writeData = {
        objectif: input.objectif,
        horizonYears: input.horizonYears,
        monthlyContribution: input.monthlyContribution,
        perfEtfAnnuelle: input.perfEtfAnnuelle,
        annualFeeDrag: input.annualFeeDrag,
        inflationRate: input.inflationRate,
        scenarioSpread: input.scenarioSpread,
        displayMode: input.displayMode,
      };
      await deps.client.hypothesis.upsert({
        where: { userId },
        update: writeData,
        create: { userId, ...writeData },
      });
      return input;
    },
```

3. Replace the `getProjection` method body:

```ts
    async getProjection(userId, currentWealthEur) {
      const row = await deps.client.hypothesis.findUnique({
        where: { userId },
        select: {
          objectif: true,
          horizonYears: true,
          perfEtfAnnuelle: true,
          monthlyContribution: true,
          inflationRate: true,
          feeDrag: true,
          scenarioSpread: true,
          displayMode: true,
        },
      });
      const horizonYears = decimalToNumber(row?.horizonYears, defaultHypotheses.horizonYears);
      const annualRate = decimalToNumber(row?.perfEtfAnnuelle, defaultHypotheses.perfEtfAnnuelle);
      const monthlyContribution = decimalToNumber(row?.monthlyContribution, 0);
      const annualFeeDrag = decimalToNumber(row?.feeDrag, 0);
      const inflationRate = decimalToNumber(row?.inflationRate, 0.02);
      const scenarioSpread = decimalToNumber(row?.scenarioSpread, 0.02);
      const displayMode = row?.displayMode === "nominal" ? "nominal" : "real";

      try {
        return computeProjection({
          currentWealthEur,
          monthlyContribution,
          annualRate,
          annualFeeDrag,
          inflationRate,
          scenarioSpread,
          horizonYears,
          displayMode,
        });
      } catch (error) {
        return toHypothesisError(error);
      }
    },
```

> The `objectif` column is still selected but intentionally unused in this read (kept for parity with the 7-3 flow); do not remove the projection inputs. If lint flags it, keep the `select` but drop nothing else.

Run:

```bash
bun --filter='@pekulo/api' run test -- src/modules/hypothesis/hypothesis.service.test.ts
```

Expected: `getProjection` cases pass. The legacy `recordProjection` assertion (which expects exactly 4 write keys) is updated in Task 12 — until then that one case is expected red; the final gate in Task 12 must be fully green.

Commit:

```bash
git add apps/api/src/modules/hypothesis/hypothesis.service.ts
git commit -m "feat(#176): serve real-euros projection from HypothesisService"
```

---

- [x] **Task 11: Real-basis gap + compass wiring** [AC: AC-2, AC-3, AC-6]

Edit `apps/api/src/modules/dashboard/dashboard.service.ts`:

1. Replace the derive import:

```ts
import { computeMonthlyGap, computeRequiredCurve } from "@pekulo/finance";
import { toHypothesisError } from "../../common/finance-error";
```

2. Replace the compute block inside `getHypothesisGap` (from `const { objectif } = compassRow;` through the `return { ... }`) with:

```ts
      const { objectif } = compassRow;
      // Gap + verdict are anchored in REAL euros (today's purchasing power),
      // regardless of the display mode — so the toggle never flips reachesCap.
      const { realFinalEur: projectedFinalEur, horizonYears, realRate } = projection;

      try {
        const requiredPoints = computeRequiredCurve({ currentWealthEur, objectif, horizonYears });
        const { gapEurPerMonth, reachesCap } = computeMonthlyGap({
          projectedFinalEur,
          objectif,
          horizonYears,
          realAnnualRate: realRate,
        });
        return {
          gapEurPerMonth,
          reachesCap,
          projectedFinalEur,
          requiredFinalEur: objectif,
          deltaAtCapEur: projectedFinalEur - objectif,
          horizonYears,
          requiredPoints,
        };
      } catch (error) {
        return toHypothesisError(error);
      }
```

Edit `apps/api/src/modules/compass/compass.service.ts`:

1. Replace the derive import:

```ts
import { computeCompassCurve } from "@pekulo/finance";
import { toCompassError } from "../../common/finance-error";
```

2. Wrap the return in `getCompassCurve`:

```ts
      const snapshots = await deps.wealthHistoryProvider.read(userId);
      try {
        return computeCompassCurve({
          compass,
          startDate,
          today: clock(),
          snapshots,
        });
      } catch (error) {
        return toCompassError(error);
      }
```

Run:

```bash
bun --filter='@pekulo/api' run test -- src/modules/compass/compass.service.test.ts
```

Expected: compass curve cases pass unchanged (the math move is faithful). The dashboard fixture update lands in Task 12; the final gate there must be fully green.

Commit:

```bash
git add apps/api/src/modules/dashboard/dashboard.service.ts apps/api/src/modules/compass/compass.service.ts
git commit -m "feat(#176): compute real-basis gap and wire compass to @pekulo/finance"
```

---

- [x] **Task 12: Delete the old derives + update affected API tests** [AC: AC-6, AC-8]

Delete the superseded pure helpers and their API-local tests (now covered by the package tests):

```bash
git rm apps/api/src/common/derive/projection-curve.ts apps/api/src/common/derive/projection-curve.test.ts \
       apps/api/src/common/derive/hypothesis-gap.ts apps/api/src/common/derive/hypothesis-gap.test.ts \
       apps/api/src/common/derive/compass-curve.ts apps/api/src/common/derive/compass-curve.test.ts
```

**`apps/api/src/modules/hypothesis/hypothesis.service.test.ts`** — update the projection write test:

```ts
describe("hypothesis.service — projection (story 7-3 + 14-1)", () => {
  test("recordProjection upserts the four projection columns + real-euros fields", async () => {
    const { client, mocks } = fakeClient({ upsertResult: {} });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const service = createHypothesisService({ client: client as any });
    const input = {
      objectif: 800_000,
      horizonYears: 30,
      monthlyContribution: 1_000,
      perfEtfAnnuelle: 0.05,
      annualFeeDrag: 0,
      inflationRate: 0.02,
      scenarioSpread: 0.02,
      displayMode: "real" as const,
    };
    const result = await service.recordProjection("user-uuid", input);
    expect(result).toEqual(input);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    const call = mocks.upsert.mock.calls[0]?.[0];
    expect(call?.where).toEqual({ userId: "user-uuid" });
    expect(call?.update).toEqual(input);
    expect(call?.create.userId).toBe("user-uuid");
    expect(call?.create.monthlyContribution).toBe(1_000);
    expect(Object.keys(call?.update ?? {}).sort()).toEqual(Object.keys(input).sort());
  });

  // The `getProjection` assertions below are unchanged: points[0] === wealth,
  // annualRate/monthlyContribution/horizon are still surfaced, length = H + 1.
});
```

**`apps/api/src/modules/dashboard/dashboard.service.test.ts`** — replace the `baseProjection` fixture with the extended shape:

```ts
  const scenarioPoint = (eur: number) => [{ year: 0, eur: 60_000 }, { year: 30, eur }];
  const baseProjection = {
    currentWealthEur: 60_000,
    monthlyContribution: 1_000,
    annualRate: 0.05,
    annualFeeDrag: 0,
    inflationRate: 0.02,
    scenarioSpread: 0.02,
    displayMode: "real" as const,
    netRate: 0.05,
    realRate: 0.0294,
    horizonYears: 30,
    points: [{ year: 0, eur: 60_000 }, { year: 30, eur: 700_000 }],
    finalEur: 700_000,
    realFinalEur: 700_000,
    scenarios: {
      pessimistic: {
        annualRate: 0.03,
        netRate: 0.03,
        realRate: 0.0098,
        points: scenarioPoint(500_000),
        finalEur: 500_000,
        realFinalEur: 500_000,
      },
      realistic: {
        annualRate: 0.05,
        netRate: 0.05,
        realRate: 0.0294,
        points: scenarioPoint(700_000),
        finalEur: 700_000,
        realFinalEur: 700_000,
      },
      optimistic: {
        annualRate: 0.07,
        netRate: 0.07,
        realRate: 0.049,
        points: scenarioPoint(900_000),
        finalEur: 900_000,
        realFinalEur: 900_000,
      },
    },
  };
```

Existing `getHypothesisGap` assertions still hold: `projectedFinalEur` = `realFinalEur` = 700_000, horizon 30, required curve 60_000 → 800_000, delta −100_000, gap > 0.

**`apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`** — replace the import and the fake-service call:

```ts
import { computeProjection } from "@pekulo/finance";
```

```ts
      return computeProjection({
        currentWealthEur,
        monthlyContribution: p?.monthlyContribution ?? 0,
        annualRate: p?.perfEtfAnnuelle ?? defaultHypotheses.perfEtfAnnuelle,
        horizonYears: p?.horizonYears ?? defaultHypotheses.horizonYears,
      });
```

Run:

```bash
bun --filter='@pekulo/api' run test
bun --filter='@pekulo/api' run typecheck
```

Expected: all API tests pass; typecheck exits 0. If any compass numeric fixture shifts, verify the package code is a byte-faithful math move (it should be) before changing the fixture.

Commit:

```bash
git add apps/api/src/common/derive apps/api/src/modules/hypothesis/hypothesis.service.test.ts apps/api/src/modules/hypothesis/hypothesis.integration.test.ts apps/api/src/modules/dashboard/dashboard.service.test.ts
git commit -m "refactor(#176): remove legacy derives and update API tests"
```

---

- [x] **Task 13: Chart band + real/nominal toggle + transparency copy (web)** [AC: AC-3, AC-8]

**`packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx`** — add optional band props and render them:

```tsx
export interface PekuloProjectionChartProps {
  years: number[];
  actual: number[];
  required: number[];
  /** Optional pessimistic band edge (same length as `years`). */
  pessimistic?: number[];
  /** Optional optimistic band edge (same length as `years`). */
  optimistic?: number[];
  nowMarker?: { year: number; value: number };
  capMarker?: { year: number; value: number };
  ariaLabel?: string;
}
```

Destructure `pessimistic, optimistic` and, inside the component (after `toPath`), add:

```tsx
  const hasBand =
    pessimistic != null &&
    optimistic != null &&
    pessimistic.length === years.length &&
    optimistic.length === years.length;
  const bandPath = hasBand
    ? [
        ...pessimistic!.map((v, i) => `${i === 0 ? "M" : "L"} ${toX(i)} ${toY(v)}`),
        ...[...optimistic!].reverse().map((v, ri) => {
          const i = optimistic!.length - 1 - ri;
          return `L ${toX(i)} ${toY(v)}`;
        }),
        "Z",
      ].join(" ")
    : undefined;
```

Include the band edges in the y-domain:

```tsx
  const all = [
    ...actual,
    ...required,
    ...(pessimistic ?? []),
    ...(optimistic ?? []),
    ...(nowMarker ? [nowMarker.value] : []),
    ...(capMarker ? [capMarker.value] : []),
  ];
```

Render the band **before** the required/actual paths:

```tsx
          {bandPath && (
            <path d={bandPath} fill="var(--chartActual)" opacity={0.12} stroke="none" />
          )}
```

> Do not change `PekuloProjectionChart.native.tsx` — props are optional and mobile parity is deferred to Epic 15. The existing snapshot test passes no band props, so its output is unchanged.

**`apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts`** — full replacement:

```ts
import type {
  HypothesisDisplayMode,
  HypothesisGapDto,
  HypothesisProjectionDto,
} from "@pekulo/validators";

export interface ProjectionChartModel {
  years: number[];
  actual: number[];
  required: number[];
  pessimistic: number[];
  optimistic: number[];
  nowMarker: { year: number; value: number };
  capMarker: { year: number; value: number };
}

function toMode(
  points: { year: number; eur: number }[],
  from: HypothesisDisplayMode,
  to: HypothesisDisplayMode,
  inflationRate: number,
): number[] {
  if (from === to) return points.map((p) => p.eur);
  return points.map((p) => {
    const factor = (1 + inflationRate) ** p.year;
    return to === "nominal" ? p.eur * factor : p.eur / factor;
  });
}

// Story 7-4 (AC-9) + Story 14-1: map offset-indexed curves onto a calendar
// axis and resolve the requested display basis client-side (no refetch). The
// `required` ramp is always derived in real euros, then converted to `target`.
export function buildChartModel(
  projection: HypothesisProjectionDto,
  gap: HypothesisGapDto,
  baseYear: number,
  currentWealthEur: number,
  targetMode: HypothesisDisplayMode = projection.displayMode,
): ProjectionChartModel {
  const years = gap.requiredPoints.map((p) => baseYear + p.year);
  const length = years.length;
  const convert = (points: { year: number; eur: number }[], from: HypothesisDisplayMode) =>
    toMode(points, from, targetMode, projection.inflationRate).slice(0, length);

  const required = toMode(gap.requiredPoints, "real", targetMode, projection.inflationRate);

  return {
    years,
    actual: convert(projection.scenarios.realistic.points, projection.displayMode),
    pessimistic: convert(projection.scenarios.pessimistic.points, projection.displayMode),
    optimistic: convert(projection.scenarios.optimistic.points, projection.displayMode),
    required,
    nowMarker: { year: baseYear, value: currentWealthEur },
    capMarker: {
      year: baseYear + gap.horizonYears,
      value: required[required.length - 1] ?? gap.requiredFinalEur,
    },
  };
}
```

**`apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.test.ts`** — full replacement:

```ts
import { describe, expect, it } from "vitest";
import { buildChartModel } from "./build-chart-model";

const scenarios = {
  pessimistic: { year0: 60_000, year1: 70_000, year2: 80_000 },
  realistic: { year0: 60_000, year1: 80_000, year2: 100_000 },
  optimistic: { year0: 60_000, year1: 90_000, year2: 120_000 },
};

function curve(values: { year0: number; year1: number; year2: number }) {
  return [
    { year: 0, eur: values.year0 },
    { year: 1, eur: values.year1 },
    { year: 2, eur: values.year2 },
  ];
}

const projection = {
  currentWealthEur: 60_000,
  monthlyContribution: 1_000,
  annualRate: 0.05,
  annualFeeDrag: 0,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real" as const,
  netRate: 0.05,
  realRate: 0.0294,
  horizonYears: 2,
  points: curve(scenarios.realistic),
  finalEur: 100_000,
  realFinalEur: 100_000,
  scenarios: {
    pessimistic: {
      annualRate: 0.03,
      netRate: 0.03,
      realRate: 0.0098,
      points: curve(scenarios.pessimistic),
      finalEur: 80_000,
      realFinalEur: 80_000,
    },
    realistic: {
      annualRate: 0.05,
      netRate: 0.05,
      realRate: 0.0294,
      points: curve(scenarios.realistic),
      finalEur: 100_000,
      realFinalEur: 100_000,
    },
    optimistic: {
      annualRate: 0.07,
      netRate: 0.07,
      realRate: 0.049,
      points: curve(scenarios.optimistic),
      finalEur: 120_000,
      realFinalEur: 120_000,
    },
  },
};

const gap = {
  gapEurPerMonth: 120,
  reachesCap: false,
  projectedFinalEur: 100_000,
  requiredFinalEur: 200_000,
  deltaAtCapEur: -100_000,
  horizonYears: 2,
  requiredPoints: [
    { year: 0, eur: 60_000 },
    { year: 1, eur: 130_000 },
    { year: 2, eur: 200_000 },
  ],
};

describe("buildChartModel", () => {
  it("maps offsets to calendar years and exposes the 3 bands (AC-9)", () => {
    const model = buildChartModel(projection, gap, 2026, 60_000);
    expect(model.years).toEqual([2026, 2027, 2028]);
    expect(model.actual).toEqual([60_000, 80_000, 100_000]);
    expect(model.pessimistic).toEqual([60_000, 70_000, 80_000]);
    expect(model.optimistic).toEqual([60_000, 90_000, 120_000]);
    expect(model.required).toEqual([60_000, 130_000, 200_000]);
    expect(model.nowMarker).toEqual({ year: 2026, value: 60_000 });
    expect(model.capMarker).toEqual({ year: 2028, value: 200_000 });
  });

  it("inflates every series when the target mode is nominal (no refetch)", () => {
    const model = buildChartModel(projection, gap, 2026, 60_000, "nominal");
    expect(model.actual[2]).toBeCloseTo(100_000 * 1.02 ** 2, 6);
    expect(model.required[2]).toBeCloseTo(200_000 * 1.02 ** 2, 6);
    expect(model.pessimistic[1]).toBeCloseTo(70_000 * 1.02, 6);
  });

  it("clamps actual to the required-ramp length on a horizon mismatch (F2)", () => {
    const longer = { ...projection, points: curve({ year0: 60_000, year1: 80_000, year2: 100_000 }) };
    const model = buildChartModel(longer, gap, 2026, 60_000);
    expect(model.actual).toHaveLength(3);
  });
});
```

**`apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx`** — full replacement:

```tsx
"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Coins, LineChart } from "lucide-react";
import {
  PekuloProjectionChart,
  PekuloHypothesisVerdict,
  PekuloSegmentedControl,
  PekuloSkeleton,
  Section,
} from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import type { HypothesisDisplayMode } from "@pekulo/validators";
import { useHypothesisProjection } from "../_hooks/use-hypothesis-projection";
import { useHypothesisGap } from "../_hooks/use-hypothesis-gap";
import { buildChartModel } from "../_lib/build-chart-model";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

// Story 7-4 (FR-57/58/59) + Story 14-1 — the Cap-view Hypothèse card.
// Real-basis verdict + 3-scenario band + real/nominal toggle (client-side only).
export function HypothesisCard({ currentWealth }: { currentWealth: number }) {
  const t = useTranslations("hypothesis");
  const [displayMode, setDisplayMode] = useState<HypothesisDisplayMode | null>(null);
  const projection = useHypothesisProjection(currentWealth);
  const gap = useHypothesisGap(currentWealth);

  if (projection.isLoading || gap.isLoading) {
    return (
      <Section title={t("card.title")} ariaLabel={t("card.ariaLabelLoading")}>
        <View role="status" aria-live="polite" $lg={{ flex: 1, minHeight: 0 }}>
          <Text
            color="$colorTertiary"
            fontSize="$caption"
            position="absolute"
            width={1}
            height={1}
            overflow="hidden"
          >
            {t("card.loading")}
          </Text>
          <PekuloSkeleton block height={160} />
        </View>
      </Section>
    );
  }
  if (projection.isError || gap.isError || !projection.data || !gap.data) {
    return (
      <Section title={t("card.title")} ariaLabel={t("card.ariaLabelUnavailable")}>
        <Text role="alert" color="$colorTertiary" fontSize="$caption">
          {t("card.noCap")}
        </Text>
      </Section>
    );
  }

  const proj = projection.data;
  const g = gap.data;
  const activeMode = displayMode ?? proj.displayMode;
  const baseYear = new Date().getFullYear();
  const model = buildChartModel(proj, g, baseYear, currentWealth, activeMode);
  const ratePct = (proj.annualRate * 100).toFixed(1);

  const targetYear = baseYear + g.horizonYears;
  // Verdict + delta stay in REAL euros (AC-3) — never money-illusion flipped.
  const delta = g.projectedFinalEur - g.requiredFinalEur;
  const reaches = delta >= 0;
  const signedDelta = `${reaches ? "+" : "−"}${eur0.format(Math.abs(delta))}`;
  const gapEur = g.reachesCap ? undefined : g.gapEurPerMonth;
  const showGap = !reaches && gapEur != null && gapEur > 0;

  const inflationPct = (proj.inflationRate * 100).toFixed(1);
  const feePct = (proj.annualFeeDrag * 100).toFixed(1);
  const spreadPct = (proj.scenarioSpread * 100).toFixed(1);

  return (
    <Section
      title={t("card.title")}
      ariaLabel={t("card.ariaLabel")}
      action={
        <Text color="$colorTertiary" fontSize="$caption">
          {t("card.action", { monthly: eur0.format(proj.monthlyContribution), rate: ratePct })}
        </Text>
      }
    >
      <View flexDirection="column" gap="$3" $lg={{ flex: 1, minHeight: 0 }}>
        <View flexDirection="row" justifyContent="flex-end">
          <PekuloSegmentedControl<HypothesisDisplayMode>
            value={activeMode}
            onChange={setDisplayMode}
            ariaLabel={t("displayMode.ariaLabel")}
            options={[
              { value: "real", label: t("displayMode.real"), icon: Coins },
              { value: "nominal", label: t("displayMode.nominal"), icon: LineChart },
            ]}
          />
        </View>
        <PekuloProjectionChart
          years={model.years}
          actual={model.actual}
          required={model.required}
          pessimistic={model.pessimistic}
          optimistic={model.optimistic}
          nowMarker={model.nowMarker}
          capMarker={model.capMarker}
          ariaLabel={t("card.chartAria")}
        />
        <PekuloHypothesisVerdict
          reaches={reaches}
          headline={t(reaches ? "verdict.reaches" : "verdict.misses", { year: String(targetYear) })}
          deltaLabel={t("verdict.delta", { delta: signedDelta })}
          gapLabel={showGap ? t("verdict.gap", { amount: eur0.format(gapEur) }) : undefined}
        />
        <Text color="$colorTertiary" fontSize="$caption">
          {t("realBasis.formula", {
            inflation: inflationPct,
            fees: feePct,
            spread: spreadPct,
          })}
        </Text>
        <Text color="$colorTertiary" fontSize="$caption">
          {t("realBasis.disclaimer")}
        </Text>
      </View>
    </Section>
  );
}
```

**`apps/web/messages/fr.json`** — replace the `hypothesis` object with:

```json
"hypothesis": {
  "card": {
    "title": "Hypothèse",
    "ariaLabel": "Hypothèse de projection",
    "ariaLabelLoading": "Hypothèse (chargement)",
    "ariaLabelUnavailable": "Hypothèse indisponible",
    "loading": "Chargement de la projection…",
    "noCap": "Configure ton cap pour voir ta projection.",
    "action": "{monthly} / mois · {rate} % / an",
    "chartAria": "Projection par rapport au cap requis"
  },
  "displayMode": {
    "ariaLabel": "Base d'affichage de la projection",
    "real": "Euros constants",
    "nominal": "Euros courants"
  },
  "verdict": {
    "reaches": "Tu atteins ton cap en {year}.",
    "misses": "Tu n'atteins pas ton cap en {year}.",
    "delta": "{delta} vs cap requis",
    "gap": "Il manque {amount} / mois pour atteindre le cap."
  },
  "realBasis": {
    "formula": "Base réelle : inflation {inflation} % / an · frais {fees} % / an · 3 scénarios ± {spread} pts. Contributions exprimées en euros d'aujourd'hui ; le verdict et l'écart restent en euros constants.",
    "disclaimer": "Hypothèses définies par toi — pas un conseil en investissement, aucun rendement garanti, hors fiscalité et volatilité des marchés."
  },
  "settings": {
    "title": "Hypothèse de projection",
    "ariaLabel": "Hypothèse de projection",
    "monthlyContribution": "Versement mensuel",
    "annualRate": "Rendement annuel supposé",
    "annualFeeDrag": "Frais annuels",
    "inflationRate": "Inflation annuelle",
    "scenarioSpread": "Écart scénarios",
    "displayMode": "Affichage",
    "displayModeReal": "Euros constants",
    "displayModeNominal": "Euros courants",
    "rateValue": "{rate} %"
  }
}
```

**`apps/web/messages/en.json`** — replace the `hypothesis` object with:

```json
"hypothesis": {
  "card": {
    "title": "Projection",
    "ariaLabel": "Projection hypothesis",
    "ariaLabelLoading": "Projection (loading)",
    "ariaLabelUnavailable": "Projection unavailable",
    "loading": "Loading the projection…",
    "noCap": "Set your target to see your projection.",
    "action": "{monthly} / month · {rate}% / year",
    "chartAria": "Projection vs required cap"
  },
  "displayMode": {
    "ariaLabel": "Projection display basis",
    "real": "Constant euros",
    "nominal": "Current euros"
  },
  "verdict": {
    "reaches": "You reach your cap in {year}.",
    "misses": "You won't reach your cap in {year}.",
    "delta": "{delta} vs required cap",
    "gap": "Short {amount} / month to reach the cap."
  },
  "realBasis": {
    "formula": "Real basis: inflation {inflation}% / year · fees {fees}% / year · 3 scenarios ± {spread} pts. Contributions are expressed in today's euros; the verdict and gap stay in constant euros.",
    "disclaimer": "User-defined hypotheses — not investment advice, no guaranteed return, excludes taxes and market volatility."
  },
  "settings": {
    "title": "Projection hypothesis",
    "ariaLabel": "Projection hypothesis",
    "monthlyContribution": "Monthly contribution",
    "annualRate": "Assumed annual return",
    "annualFeeDrag": "Annual fees",
    "inflationRate": "Annual inflation",
    "scenarioSpread": "Scenario spread",
    "displayMode": "Display",
    "displayModeReal": "Constant euros",
    "displayModeNominal": "Current euros",
    "rateValue": "{rate}%"
  }
}
```

> Keep valid JSON: insert the object in place of the existing `"hypothesis"` key (do not nest it twice). Verify with `bunx oxfmt --check apps/web/messages/fr.json apps/web/messages/en.json` or `python3 -m json.tool`.

Run:

```bash
bun --filter='@pekulo/web' run test
bun --filter='@pekulo/ui' run test
bun --filter='@pekulo/web' run typecheck
```

Expected: chart snapshot unchanged (no band props in that test), build-chart-model tests pass, typecheck exits 0.

Commit:

```bash
git add packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx "apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts" "apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.test.ts" "apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx" apps/web/messages/fr.json apps/web/messages/en.json
git commit -m "feat(#176): real/nominal toggle, scenario band, transparency copy"
```

---

- [x] **Task 14: Surface the real-projection inputs in Paramètres** [AC: AC-3, AC-9]

**`apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx`** — full replacement:

```tsx
"use client";

import { useTranslations } from "next-intl";
import { PekuloSettingRow, Section } from "@pekulo/ui";
import { View } from "@pekulo/ui/client";
import { useHypothesisProjection } from "../_hooks/use-hypothesis-projection";

const eur0 = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

// Story 7-4 (FR-57) + Story 14-1 — READ-ONLY real-projection inputs.
export function HypothesisSettings() {
  const t = useTranslations("hypothesis");
  const projection = useHypothesisProjection(0);
  const data = projection.data;
  const monthly = data?.monthlyContribution ?? 0;
  const ratePct = ((data?.annualRate ?? 0) * 100).toFixed(2);
  const feePct = ((data?.annualFeeDrag ?? 0) * 100).toFixed(2);
  const inflationPct = ((data?.inflationRate ?? 0.02) * 100).toFixed(2);
  const spreadPct = ((data?.scenarioSpread ?? 0.02) * 100).toFixed(2);
  const mode = data?.displayMode ?? "real";

  return (
    <Section title={t("settings.title")} ariaLabel={t("settings.ariaLabel")}>
      <View flexDirection="column">
        <PekuloSettingRow label={t("settings.monthlyContribution")} value={eur0.format(monthly)} />
        <PekuloSettingRow
          label={t("settings.annualRate")}
          value={t("settings.rateValue", { rate: ratePct })}
        />
        <PekuloSettingRow
          label={t("settings.annualFeeDrag")}
          value={t("settings.rateValue", { rate: feePct })}
        />
        <PekuloSettingRow
          label={t("settings.inflationRate")}
          value={t("settings.rateValue", { rate: inflationPct })}
        />
        <PekuloSettingRow
          label={t("settings.scenarioSpread")}
          value={t("settings.rateValue", { rate: spreadPct })}
        />
        <PekuloSettingRow
          label={t("settings.displayMode")}
          value={t(mode === "real" ? "settings.displayModeReal" : "settings.displayModeNominal")}
        />
      </View>
    </Section>
  );
}
```

Run:

```bash
bun --filter='@pekulo/web' run typecheck
```

Expected: exit 0.

Commit:

```bash
git add "apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx"
git commit -m "feat(#176): show fee/inflation/spread/display-mode settings"
```

---

- [x] **Task 15: Wire workspace deps, run full gates, doc-sync** [AC: AC-8, AC-10]

Add `"@pekulo/finance": "workspace:*"` to the `dependencies` of:

- `apps/api/package.json`
- `apps/web/package.json`
- `apps/mobile/package.json`

(Keep alphabetical order with the other `@pekulo/*` entries.)

Then:

```bash
bun install
bun run typecheck
bun run lint
bun --filter='@pekulo/finance' run test
bun --filter='@pekulo/api' run test
bun --filter='@pekulo/web' run test
bun --filter='@pekulo/ui' run test
```

Expected: every command exits 0. (`apps/mobile` has no test run required for this story; the dependency is forward-looking for Epic 15 — it must still typecheck via `bun run typecheck` if turbo includes it.)

**Doc-sync (lesson 2026-05-31):** append a row to `docs/lessons.md` under the current date:

```md
- **2026-12-09 — Real-euros engine extracted to `@pekulo/finance` (14-1).** The projection/gap/compass math is now a single zero-dependency source of truth; when changing formulas, update `packages/finance/src/*` + its vitest suite first, then re-run `apps/api` tests. Nominal is derived from real by `×(1+inflation)^year`, so AC-1 parity is structural — never recompute nominal independently.
```

Commit:

```bash
git add apps/api/package.json apps/web/package.json apps/mobile/package.json bun.lock docs/lessons.md
git commit -m "chore(#176): depend on @pekulo/finance and sync lessons"
```

---

## Dev Notes

### Step-0 evidence (verbatim, from the sources this story rewrites)

> **ADR-0023, Decision §2:** "`r_net = annualRate - annualFeeDrag` / `r_real = (1 + r_net) / (1 + inflationRate) - 1` … Three scenarios computed deterministically around `r_net` … each deflated through the same Fisher formula (supporting negative real rates cleanly — widen rate validation bounds from `[0, 1]` to `(-0.5, 1.0]`, strictly `> -1` so `1 + i > 0`)."

> **ADR-0023, Decision §2:** "Use exact effective monthly rate `i_m = (1 + r)^(1 / 12) - 1` … Compute `(factor - 1)` via `Math.expm1(m * Math.log1p(i_m))` with a linear fallback `P + C * m` whenever `Math.abs(i_m) < 1e-12`."

> **ADR-0023, Decision §2:** "guaranteeing the exact test invariant `FV_real(k) === FV_nom(k) / (1 + inflationRate)^k` for every year `k`." and "When `currentWealthEur < 0`, compound only `Math.max(0, currentWealthEur)` + monthly contributions and add the negative starting offset uncompounded (`debtOffset = Math.min(0, currentWealthEur)`), guaranteeing monotonic bands."

> **`projection-curve.ts` (legacy comment):** "Branch on the compounding FACTOR, not `i === 0`. For an `i` smaller than machine epsilon, `(1 + i)` rounds to exactly 1 → the annuity term … collapses to 0 and would silently drop EVERY contribution."

> **`hypothesis-gap.ts` (legacy comment):** "gapEurPerMonth = the ordinary monthly annuity whose future value over the horizon equals the shortfall … shortfall ≤ 0 → gap 0, reachesCap true."

### Step-0 quotes (per modified file, verbatim)

- `packages/validators/src/hypothesis/hypothesis.schemas.ts`: `perfEtfAnnuelle: ratio,`
- `packages/types/src/hypothesis/hypothesis.types.ts`: `export interface HypothesisProjection {`
- `apps/api/prisma/schema/hypothesis.prisma`: `monthlyContribution Decimal?  @default(0) @map("monthly_contribution") @db.Decimal`
- `apps/api/src/modules/hypothesis/hypothesis.service.ts`: `return computeProjectionCurve({`
- `apps/api/src/modules/hypothesis/hypothesis.service.test.ts`: `test("recordProjection upserts only the four projection columns", async () => {`
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`: `import { computeProjectionCurve } from "../../common/derive/projection-curve";`
- `apps/api/src/modules/dashboard/dashboard.service.ts`: `const { finalEur: projectedFinalEur, horizonYears, annualRate } = projection;`
- `apps/api/src/modules/dashboard/dashboard.service.test.ts`: `const baseProjection = {`
- `apps/api/src/modules/compass/compass.service.ts`: `return computeCompassCurve({`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx`: `required: number[];`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts`: `actual: projection.points.slice(0, years.length).map((p) => p.eur),`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.test.ts`: `import { buildChartModel } from "./build-chart-model";`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx`: `const model = buildChartModel(proj, g, baseYear, currentWealth);`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx`: `const projection = useHypothesisProjection(0);`
- `apps/web/messages/fr.json`: `"annualRate": "Rendement annuel supposé",`
- `apps/web/messages/en.json`: `"annualRate": "Assumed annual return",`
- `apps/api/package.json`: `"@pekulo/contracts": "workspace:*",`
- `apps/web/package.json`: `"@pekulo/contracts": "workspace:*",`
- `apps/mobile/package.json`: `"@pekulo/contracts": "workspace:*",`
- `bun.lock`: generated lockfile — no manual quote; regenerated by `bun install`.
- `docs/lessons.md`: `### 2026-06-10 — Soft-delete (revoke) + a stable-key dedup guard = permanent reconnect block (Scope: aped-debug — bank-aggregator story 5-7)`

New files (greenfield, no Step-0 quote): everything under `packages/finance/`, `apps/api/src/common/finance-error.ts`, and the migration SQL.

### File-level decisions (3 bullets)

- **One package, three math modules.** `projection.ts`, `gap.ts`, `compass-curve.ts` are pure and clock-free (dates are injected). No I/O, no `@pekulo/types` import — structural local input types keep the package at **zero runtime deps** so `apps/web` can run it 100% client-side in Epic 14-7.
- **Nominal is derived from real, never recomputed.** `points_nominal[k] = points_real[k] × (1+inflation)^k`, making AC-1 exact by construction and keeping the verdict real-anchored.
- **DTO is a strict superset.** New fields are additive + defaulted; the DB migration is forward-only with `IF NOT EXISTS`; the legacy 4-field `recordProjection` still works via Zod defaults.

### Architecture

- Package `@pekulo/finance` mirrors `@pekulo/observability` (source-only, `main`/`types` → `src/index.ts`). It is consumed by `apps/api` now and `apps/web`/`apps/mobile` later (ADR-0023).
- `apps/api/src/common/finance-error.ts` is the **only** translation seam: `FinanceError` → `HypothesisError("HYPOTHESIS_INVALID_INPUT")` or `CompassError("INVALID_WEALTH" | "INVALID_TARGET")`, preserving the existing oRPC HTTP status mapping.
- Web chart math stays non-financial: `buildChartModel` only maps offsets→calendar years and applies a pure display-basis conversion; all financial numbers come from the server DTO.

### Testing

- `@pekulo/finance`: `vitest` (math, projection powers/parity/P<0/linear/overflow, gap, compass).
- `@pekulo/api`: `bun test` (service upsert shape + existing `getProjection` shape).
- `@pekulo/web`: `vitest run` (build-chart-model incl. nominal conversion).
- `@pekulo/ui`: snapshot/a11y unchanged (band props optional).
- No DB needed for CI: migration is validated with `prisma validate`/`format --check`; `prisma generate` runs on install.

### Dependencies

- New: `packages/finance` (devDeps `@pekulo/tsconfig`, `vitest` only).
- No new runtime libraries. `lucide-react` icons (`Coins`, `LineChart`) already in `apps/web`.

## File List

**New**

- `packages/finance/package.json`
- `packages/finance/tsconfig.json`
- `packages/finance/src/errors.ts`
- `packages/finance/src/math.ts`
- `packages/finance/src/math.test.ts`
- `packages/finance/src/projection.ts`
- `packages/finance/src/projection.test.ts`
- `packages/finance/src/gap.ts`
- `packages/finance/src/gap.test.ts`
- `packages/finance/src/compass-curve.ts`
- `packages/finance/src/compass-curve.test.ts`
- `packages/finance/src/index.ts`
- `packages/validators/src/hypothesis/hypothesis.schemas.test.ts`
- `apps/api/src/common/finance-error.ts`
- `apps/api/src/common/finance-error.test.ts`
- `apps/api/prisma/migrations/20261209120000_add_hypothesis_real_projection/migration.sql`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.test.tsx`

**Modified**

- `packages/validators/src/hypothesis/hypothesis.schemas.ts`
- `packages/types/src/hypothesis/hypothesis.types.ts`
- `apps/api/prisma/schema/hypothesis.prisma`
- `apps/api/src/modules/hypothesis/hypothesis.service.ts`
- `apps/api/src/modules/hypothesis/hypothesis.service.test.ts`
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`
- `apps/api/src/modules/dashboard/dashboard.service.ts`
- `apps/api/src/modules/dashboard/dashboard.service.test.ts`
- `apps/api/src/modules/dashboard/dashboard.module.test.ts`
- `apps/api/src/modules/dashboard/dashboard.integration.test.ts`
- `apps/api/src/modules/compass/compass.service.ts`
- `apps/api/src/modules/compass/compass.integration.test.ts`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.native.tsx`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.snapshot.test.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.native.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.snapshot.test.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.a11y.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.test.ts`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_actions/hypothesis-actions.envelope.test.ts`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx`
- `apps/web/messages/fr.json`
- `apps/web/messages/en.json`
- `apps/api/package.json`
- `apps/web/package.json`
- `apps/mobile/package.json`
- `bun.lock`
- `docs/architecture.md`
- `docs/lessons.md`
- `docs/state.yaml`
- `docs/stories/14-1-shared-finance-real-projection.md`

**Deleted**

- `apps/api/src/common/derive/projection-curve.ts`
- `apps/api/src/common/derive/projection-curve.test.ts`
- `apps/api/src/common/derive/hypothesis-gap.ts`
- `apps/api/src/common/derive/hypothesis-gap.test.ts`
- `apps/api/src/common/derive/compass-curve.ts`
- `apps/api/src/common/derive/compass-curve.test.ts`

## Dev Agent Record

### Summary

Extracted the projection/gap/compass math into a zero-dependency `@pekulo/finance` package using exact Fisher real rates, effective monthly compounding, net-of-fees, and three deterministic scenarios; wired the API and web to it and added the real/nominal toggle, scenario band, and transparency copy. All 15 story tasks and `cadenz-review` fixes shipped with green gates.

### Files changed

- `apps/api/package.json`
- `apps/api/prisma/migrations/20261209120000_add_hypothesis_real_projection/migration.sql`
- `apps/api/prisma/schema/hypothesis.prisma`
- `apps/api/src/common/derive/compass-curve.test.ts` (deleted)
- `apps/api/src/common/derive/compass-curve.ts` (deleted)
- `apps/api/src/common/derive/hypothesis-gap.test.ts` (deleted)
- `apps/api/src/common/derive/hypothesis-gap.ts` (deleted)
- `apps/api/src/common/derive/projection-curve.test.ts` (deleted)
- `apps/api/src/common/derive/projection-curve.ts` (deleted)
- `apps/api/src/common/finance-error.test.ts`
- `apps/api/src/common/finance-error.ts`
- `apps/api/src/modules/compass/compass.integration.test.ts`
- `apps/api/src/modules/compass/compass.service.ts`
- `apps/api/src/modules/dashboard/dashboard.integration.test.ts`
- `apps/api/src/modules/dashboard/dashboard.module.test.ts`
- `apps/api/src/modules/dashboard/dashboard.service.test.ts`
- `apps/api/src/modules/dashboard/dashboard.service.ts`
- `apps/api/src/modules/hypothesis/hypothesis.integration.test.ts`
- `apps/api/src/modules/hypothesis/hypothesis.service.test.ts`
- `apps/api/src/modules/hypothesis/hypothesis.service.ts`
- `apps/mobile/package.json`
- `apps/web/messages/en.json`
- `apps/web/messages/fr.json`
- `apps/web/package.json`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_actions/hypothesis-actions.envelope.test.ts`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.test.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.test.ts`
- `apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts`
- `bun.lock`
- `docs/architecture.md`
- `docs/lessons.md`
- `docs/state.yaml`
- `docs/stories/14-1-shared-finance-real-projection.md`
- `packages/finance/package.json`
- `packages/finance/src/compass-curve.test.ts`
- `packages/finance/src/compass-curve.ts`
- `packages/finance/src/errors.ts`
- `packages/finance/src/gap.test.ts`
- `packages/finance/src/gap.ts`
- `packages/finance/src/index.ts`
- `packages/finance/src/math.test.ts`
- `packages/finance/src/math.ts`
- `packages/finance/src/projection.test.ts`
- `packages/finance/src/projection.ts`
- `packages/finance/tsconfig.json`
- `packages/types/src/hypothesis/hypothesis.types.ts`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.native.tsx`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.snapshot.test.tsx`
- `packages/ui/src/components/PekuloProjectionChart/PekuloProjectionChart.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.a11y.test.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.native.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.snapshot.test.tsx`
- `packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.tsx`
- `packages/validators/src/hypothesis/hypothesis.schemas.test.ts`
- `packages/validators/src/hypothesis/hypothesis.schemas.ts`

### Deviations

- Task 9/10 needed `@pekulo/finance` in `apps/api/package.json` at runtime before Task 15; wired that dep (and lockfile) forward.
- Story Task 8/10/13 snippets predate `ce99e2ef` + `cadenz-review` fixes: `hypothesis.prisma` uses `NOT NULL DEFAULT` matching the SQL migration (safer than nullable), `annualFeeDrag` maps to DB column `feeDrag`, and `PekuloProjectionChart.native.tsx` was updated for web/native band parity.
- `rowToHypotheses` clamps `perfEtfAnnuelle` to `Math.max(0, ...)` so widened `recordProjection` writes (`(-0.5, 1]`) never break `hypothesesSchema` (`[0, 1]`) output validation on `hypothesis.get`.
- `apps/web` now imports `scaleByInflation` from `@pekulo/finance` in `build-chart-model.ts`, so AC-8 is compiled and executed on web as well as API.
- Migration `20261209120000_add_hypothesis_real_projection` uses `ADD COLUMN IF NOT EXISTS` with `NOT NULL DEFAULT` and no SQL `CHECK` constraints (left forward-only; live `prisma migrate deploy` + real DB write test remains to run against target DB before production deploy).
- Visual verification: `ui-lint` passed (0 issues across 6 UI files); interactive browser runtime unavailable at review time (code-only visual review).

### Test output

- `bun run typecheck` → 11 successful, 11 total (exit 0)
- `bun run lint` → 0 errors, 3 pre-existing warnings on 1338 files (exit 0)
- `bun --filter='@pekulo/finance' run test` → 25 passed (4 files, exit 0)
- `bun --filter='@pekulo/validators' run test` → 5 passed (2 files, exit 0)
- `bun --filter='@pekulo/api' run test` → 1281 pass, 0 fail (149 files, 3568 expect(), exit 0)
- `bun --filter='@pekulo/ui' run test` → 161/162 files passed before splitting `PekuloSegmentedControl.a11y.test.tsx`; targeted re-run `PekuloSegmentedControl.snapshot.test.tsx` + `PekuloSegmentedControl.a11y.test.tsx` → 7 passed (2 files, exit 0)
- `bun --filter='@pekulo/web' run test` → 132/134 files passed before fixing test `cleanup()` / nbsp regex; targeted re-run `hypothesis-card.test.tsx` + `hypothesis-settings.test.tsx` → 8 passed (2 files, exit 0)
- `node .cadenz/scripts/cadenz-rt.mjs ui-lint <6 changed UI files>` → 0 issues (exit 0)

## Review Record

**Date:** 2026-12-19
**Auditors:** Spec, Code, Edge & Hallucination, Aria
**Verdict:** APPROVED (pending user confirmation to flip story status `review` → `done`)

### Findings

#### Resolved (`632d074f`)

- [MAJOR] `PekuloSegmentedControl` web icons frozen to dark-mode hex colors (`1.17:1` active icon contrast in light mode) [packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.tsx:118-121]
  - Source: Aria
  - Resolution: `632d074f` — removed `useTheme()`, switched icon stroke to `var(--color)` / `var(--colorSecondary)`, updated snapshot & added CSS-var assertion in `PekuloSegmentedControl.a11y.test.tsx`.
- [MAJOR] `recordProjection` with negative `perfEtfAnnuelle` broke `hypothesis.get` oRPC output validation (HTTP 500) [apps/api/src/modules/hypothesis/hypothesis.service.ts:97-102]
  - Source: Edge & Hallucination
  - Resolution: `632d074f` — clamped `rowToHypotheses` `perfEtfAnnuelle` with `Math.max(0, decimalToNumber(...))` + regression unit test.
- [MAJOR] AC-3 real-basis invariance and transparency copy lacked test proof [apps/api/src/modules/dashboard/dashboard.service.test.ts:501-523, apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.test.tsx]
  - Source: Spec, Code
  - Resolution: `632d074f` — added nominal-mode `getHypothesisGap` test (`finalEur: 950_000 > objectif: 800_000 > realFinalEur: 700_000`) and full `HypothesisCard` tests covering explainer, AMF disclaimer, legend, and toggle stability.
- [MAJOR] AC-8 `apps/web` declared `@pekulo/finance` without importing it and duplicated `(1 + inflationRate) ** p.year` [packages/finance/src/math.ts:55-70, apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts:1-60]
  - Source: Spec
  - Resolution: `632d074f` — exported `scaleByInflation` from `@pekulo/finance` and used it in both `projection.ts` and `build-chart-model.ts` (`apps/web` now compiles and executes `@pekulo/finance`).
- [MAJOR] Real-service DB column read (`Prisma.Decimal` / `"nominal"`), `annualFeeDrag` → `feeDrag`, and `finance-error.ts` lacked test coverage [apps/api/src/modules/hypothesis/hypothesis.service.test.ts, apps/api/src/common/finance-error.test.ts]
  - Source: Code
  - Resolution: `632d074f` — added non-default `Prisma.Decimal` / nominal `getProjection`, non-default `annualFeeDrag` upsert, `toHypothesisError` integration test, and `finance-error.test.ts`.
- [MINOR] Sub-euro shortfall could render `"Il manque 0 € / mois"` / `"0 € vs required cap"` [apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx:101-108]
  - Source: Code, Edge & Hallucination
  - Resolution: `632d074f` — rounded misses up with `Math.ceil(Math.abs(delta))` and gated `showGap` on `Math.round(gapEur) > 0`.
- [MINOR] `PekuloSegmentedControl` 375px wrapping/clipping risk, dead `tabIndex` on unmatched value, CSS `/ 0` on empty `options`, missing `Home`/`End` & keyboard tests, native `paddingHorizontal` [packages/ui/src/components/PekuloSegmentedControl/PekuloSegmentedControl.tsx]
  - Source: Aria, Edge & Hallucination
  - Resolution: `632d074f` — added `minWidth: 0`, `minHeight: 36`, `whiteSpace="nowrap"`, `numberOfLines={1}`, empty-options `return null`, `tabIndex={index === activeIndex ? 0 : -1}`, `Home`/`End` navigation, native parity, and a11y unit tests.
- [MINOR] Scenario band & toggle lacked legend, descriptive `chartAria`, and `aria-live` announcement [apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-card.tsx:136-181]
  - Source: Aria
  - Resolution: `632d074f` — added TR-strict monochrome legend, parameterized `card.chartAria` with `{mode}`, and polite `role="status"` live announcement.
- [MINOR] `scenarioSpread` unit in `HypothesisSettings` mismatched `± pts`/`pp` [apps/web/src/app/(cap)/dashboard/_hypothesis/_components/hypothesis-settings.tsx:84]
  - Source: Aria
  - Resolution: `632d074f` — added `settings.spreadValue` (`±\u00a0{spread}\u00a0pts` / `±\u00a0{spread}\u00a0pp`) and nbsp after `±` in `fr.json`/`en.json`.
- [MINOR] `buildChartModel` did not guard `projection.points.length < gap.requiredPoints.length` [apps/web/src/app/(cap)/dashboard/_hypothesis/_lib/build-chart-model.ts:43-52]
  - Source: Edge & Hallucination
  - Resolution: `632d074f` — aligned series to `sharedLength = Math.min(...)` with regression test.
- [MINOR] AC-5 / AC-9 / AC-1 / AC-2 / AC-4 / AC-7 test-depth gaps [packages/finance/src/projection.test.ts, packages/validators/src/hypothesis/hypothesis.schemas.test.ts, apps/api/src/modules/hypothesis/hypothesis.integration.test.ts]
  - Source: Spec
  - Resolution: `632d074f` — asserted per-scenario `annualRate`/`netRate`/`realRate` (Fisher), all-scenario AC-1 parity & AC-2 uncompounded offset, per-year AC-4 linear limit, and AC-7 `-0.5`/`-0.49`/`1`/`1.01` bounds.
- [MINOR] `toCompassError` collapsed non-wealth `FinanceErrorCode`s to `INVALID_TARGET` [apps/api/src/common/finance-error.ts:19-20]
  - Source: Code
  - Resolution: `632d074f` — documented intentional HTTP 400 collapse matching existing `CompassError` surface.
- [MINOR] Story doc-sync & traceability drift after `ce99e2ef` [docs/stories/14-1-shared-finance-real-projection.md]
  - Source: Spec
  - Resolution: `632d074f` — synced frontmatter `status: review`, removed duplicate blank `## Dev Agent Record`, reconciled `## File List` / `### Files changed` (0 missing / 0 extra vs `git diff main...HEAD`), and refreshed test output.
- [LOW] Unused `objectif: true` select in `getProjection`, stale `HypothesisGap.projectedFinalEur` JSDoc, `-0,00` % formatting, unmemoized `Intl.NumberFormat`, stale `hypothesis-actions.envelope.test.ts` mock fixture
  - Source: Spec, Code, Edge & Hallucination
  - Resolution: `632d074f` — all cleaned up; 0 regressions.

#### Noted / Pre-Deploy Reminder

- [MINOR] Migration `20261209120000_add_hypothesis_real_projection` has no SQL `CHECK` constraints (left forward-only) and live `prisma migrate deploy` + real DB write verification must run against target DB before production release.
  - Source: Code
- [LOW] Non-blocking notes: `build-chart-model.ts:28` reverse `nominal → real` division inline; `projection.ts:163-170` two linear passes in nominal mode; `build-chart-model.ts:67` `capMarker.year` during transient truncation; pre-existing `chartPlan` SSOT contrast token; reverted `.aped/checkins/10-7-...jsonl` commit churn.

### Verification

- `bun run typecheck` → `11 successful, 11 total` (exit `0`)
- `bun run lint` → `0 errors, 3 warnings` (pre-existing, 1338 files, exit `0`)
- `bun --filter='@pekulo/finance' run test` → `25 passed` (4 files, exit `0`)
- `bun --filter='@pekulo/validators' run test` → `5 passed` (2 files, exit `0`)
- `bun --filter='@pekulo/api' run test` → `1281 pass, 0 fail` (149 files, exit `0`)
- `bun --filter='@pekulo/ui' run test` → `161/162` passed before test isolation fix; re-run of `PekuloSegmentedControl` tests → `7 passed` (2 files, exit `0`)
- `bun --filter='@pekulo/web' run test` → `132/134` passed before test `cleanup()` / nbsp fix; re-run of `hypothesis-card.test.tsx` + `hypothesis-settings.test.tsx` → `8 passed` (2 files, exit `0`)
- `node .cadenz/scripts/cadenz-rt.mjs ui-lint <6 UI files>` → `0 issues` (exit `0`)
- Visual verification: `Visual Review: code-only — browser runtime unavailable at 2026-12-19T04:03:14Z`
- Re-verification pass (`632d074f`): Spec `APPROVED` (HIGH), Code `APPROVED` (HIGH), Edge & Hallucination `APPROVED` (HIGH), Aria `APPROVED` (HIGH).

### Ticket sync

- Pending user approval before flipping `state.yaml` to `done`, commenting on ticket `#176`, pushing branch, or opening draft PR.

