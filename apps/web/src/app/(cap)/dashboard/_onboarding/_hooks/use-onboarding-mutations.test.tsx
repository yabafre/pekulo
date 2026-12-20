import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  updateCompassAsync: vi.fn(),
  recordProjectionAsync: vi.fn(),
  addMilestoneSubmit: vi.fn(),
  createAccountAsync: vi.fn(),
  trackFunnelEvent: vi.fn(),
}));

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: mocks.trackFunnelEvent,
}));

vi.mock("../../_compass/_hooks/use-update-compass", () => ({
  useUpdateCompass: () => ({
    mutateAsync: mocks.updateCompassAsync,
    isPending: false,
  }),
}));

vi.mock("../../_hypothesis/_hooks/use-record-hypothesis-projection", () => ({
  useRecordHypothesisProjection: () => ({
    mutateAsync: mocks.recordProjectionAsync,
    isPending: false,
  }),
}));

vi.mock("../../_hooks/use-add-milestone-form", () => ({
  useAddMilestoneForm: () => ({
    submit: mocks.addMilestoneSubmit,
    isPending: false,
    error: null,
    capReached: false,
  }),
}));

vi.mock("../../_accounts/_hooks/use-create-account", () => ({
  useCreateAccount: () => ({
    mutateAsync: mocks.createAccountAsync,
    isPending: false,
  }),
}));

import { useOnboardingMutations } from "./use-onboarding-mutations";

describe("useOnboardingMutations (story 14-6, ADR-0010)", () => {
  beforeEach(() => {
    mocks.updateCompassAsync.mockReset();
    mocks.recordProjectionAsync.mockReset();
    mocks.addMilestoneSubmit.mockReset();
    mocks.createAccountAsync.mockReset();
    mocks.trackFunnelEvent.mockReset();
  });

  it("persists compass, emits cap_set, and records projection hypotheses on saveCapStep", async () => {
    mocks.updateCompassAsync.mockResolvedValue({ objectif: 500_000, horizonYears: 15 });
    mocks.recordProjectionAsync.mockResolvedValue({ ok: true, projection: {} });

    const { result } = renderHook(() => useOnboardingMutations({ milestoneCount: 0 }));
    const res = await result.current.saveCapStep({
      objectif: 500_000,
      horizonYears: 15,
      monthlyContribution: 1_200,
      annualRate: 0.07,
      annualFeeDrag: 0.004,
      inflationRate: 0.02,
      scenarioSpread: 0.02,
      displayMode: "real",
    });

    expect(res).toEqual({ ok: true });
    expect(mocks.updateCompassAsync).toHaveBeenCalledWith({
      objectif: 500_000,
      horizonYears: 15,
    });
    expect(mocks.trackFunnelEvent).toHaveBeenCalledWith("cap_set");
    expect(mocks.recordProjectionAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        objectif: 500_000,
        horizonYears: 15,
        monthlyContribution: 1_200,
        perfEtfAnnuelle: 0.07,
        displayMode: "real",
      }),
    );
  });

  it("surfaces { ok: false } envelope from recordProjection without swallowing failure", async () => {
    mocks.updateCompassAsync.mockResolvedValue({ objectif: 500_000, horizonYears: 15 });
    mocks.recordProjectionAsync.mockResolvedValue({
      ok: false,
      code: "INVALID_RATE",
      message: "Taux invalide",
    });

    const { result } = renderHook(() => useOnboardingMutations({ milestoneCount: 0 }));
    const res = await result.current.saveCapStep({
      objectif: 500_000,
      horizonYears: 15,
      monthlyContribution: 1_200,
      annualRate: 0.07,
      annualFeeDrag: 0.004,
      inflationRate: 0.02,
      scenarioSpread: 0.02,
      displayMode: "real",
    });

    expect(res).toEqual({ ok: false, message: "Taux invalide" });
  });
});
