// AC-4 (verbatim from story 13-4-durable-webhook-inbox:26):
//   Given a container restart mid-processing or repeated transient refresh
//   failures, When the processing lease expires or the retry backoff elapses,
//   Then the drainer reclaims the row without double-claiming...
// Regression guard for the aped-review 6-4 BLOCKER + story 13-4 (ADR-0022):
// every background scheduler MUST be started and stopped through schedulers.ts.
import { describe, expect, mock, test } from "bun:test";
import { startSchedulers, stopSchedulers } from "./schedulers";

const makeScheduler = () => ({ start: mock(() => {}), stop: mock(() => {}) });
const makeDeps = () => {
  const bank = makeScheduler();
  const backfill = makeScheduler();
  const webhookDrainer = makeScheduler();
  const founderSweep = makeScheduler();
  return {
    bank,
    backfill,
    webhookDrainer,
    founderSweep,
    deps: {
      bankAggregatorModule: { scheduledTask: bank },
      suggestionBackfillTask: backfill,
      webhookInboxDrainer: webhookDrainer,
      billingModule: { founderSweepScheduler: founderSweep },
    },
  };
};

describe("bootstrap schedulers — wiring guard", () => {
  test("startSchedulers boots bank-refresh, suggestion-backfill, webhook-inbox drainer, AND founder sweep", () => {
    const { bank, backfill, webhookDrainer, founderSweep, deps } = makeDeps();
    startSchedulers(deps);
    expect(bank.start).toHaveBeenCalledTimes(1);
    expect(backfill.start).toHaveBeenCalledTimes(1);
    expect(webhookDrainer.start).toHaveBeenCalledTimes(1);
    expect(founderSweep.start).toHaveBeenCalledTimes(1);
  });

  test("stopSchedulers stops all four schedulers", () => {
    const { bank, backfill, webhookDrainer, founderSweep, deps } = makeDeps();
    stopSchedulers(deps);
    expect(bank.stop).toHaveBeenCalledTimes(1);
    expect(backfill.stop).toHaveBeenCalledTimes(1);
    expect(webhookDrainer.stop).toHaveBeenCalledTimes(1);
    expect(founderSweep.stop).toHaveBeenCalledTimes(1);
  });
});
