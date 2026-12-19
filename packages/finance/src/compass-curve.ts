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
  const startMs = startDate.getTime();
  const todayMs = today.getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(todayMs)) {
    throw new FinanceError("INVALID_INPUT", "startDate and today must be valid dates");
  }
  for (const s of snapshots) {
    if (!Number.isFinite(s.at.getTime())) {
      throw new FinanceError("INVALID_INPUT", "snapshot date must be valid");
    }
    if (!Number.isFinite(s.totalEur) || s.totalEur < 0) {
      throw new FinanceError("INVALID_WEALTH", "snapshot totalEur must be a finite number >= 0");
    }
  }

  const endMs = startMs + compass.horizonYears * DAYS_PER_YEAR * MS_PER_DAY;
  const span = endMs - startMs;
  if (!Number.isFinite(span) || span <= 0 || !Number.isFinite(new Date(endMs).getTime())) {
    throw new FinanceError("INVALID_TARGET", "horizonYears produces an invalid or empty date span");
  }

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
