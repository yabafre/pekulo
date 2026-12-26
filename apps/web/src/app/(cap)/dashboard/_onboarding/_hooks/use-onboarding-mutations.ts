"use client";

import type { Account, CreateAccountInput, HypothesisDisplayMode } from "@pekulo/validators";
import { trackFunnelEvent } from "@/lib/analytics/funnel";
import { useUpdateCompass } from "../../_compass/_hooks/use-update-compass";
import { useRecordHypothesisProjection } from "../../_hypothesis/_hooks/use-record-hypothesis-projection";
import { useAddMilestoneForm } from "../../_hooks/use-add-milestone-form";
import { useCreateAccount } from "../../_accounts/_hooks/use-create-account";

export interface SaveCapStepInput {
  objectif: number;
  horizonYears: number;
  monthlyContribution: number;
  annualRate: number;
  annualFeeDrag: number;
  inflationRate: number;
  scenarioSpread: number;
  displayMode: HypothesisDisplayMode;
}

export interface SaveMilestoneStepInput {
  targetCapital: number;
  targetYear: number;
  label?: string;
}

export type OnboardingStepResult = { ok: true } | { ok: false; message: string };
export type OnboardingAccountResult =
  | { ok: true; account: Account }
  | { ok: false; message: string };

// ADR-0010 orchestrator hook: composes existing feature hooks without importing
// Server Actions directly inside components.
export function useOnboardingMutations(args: { milestoneCount: number }) {
  const updateCompass = useUpdateCompass();
  const recordProjection = useRecordHypothesisProjection();
  const addMilestone = useAddMilestoneForm({ milestoneCount: args.milestoneCount });
  const createAccount = useCreateAccount();

  async function saveCapStep(input: SaveCapStepInput): Promise<OnboardingStepResult> {
    try {
      await updateCompass.mutateAsync({
        objectif: input.objectif,
        horizonYears: input.horizonYears,
      });
      trackFunnelEvent("cap_set");
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "compass update failed",
      };
    }

    try {
      const projectionResult = await recordProjection.mutateAsync({
        objectif: input.objectif,
        horizonYears: input.horizonYears,
        monthlyContribution: input.monthlyContribution,
        perfEtfAnnuelle: input.annualRate,
        annualFeeDrag: input.annualFeeDrag,
        inflationRate: input.inflationRate,
        scenarioSpread: input.scenarioSpread,
        displayMode: input.displayMode,
      });
      if (!projectionResult.ok) {
        return { ok: false, message: projectionResult.message };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "hypothesis projection failed",
      };
    }
  }

  function saveMilestoneStep(input: SaveMilestoneStepInput): Promise<OnboardingStepResult> {
    return new Promise((resolve) => {
      addMilestone.submit(input, {
        onSuccess: (result) => {
          if (result && "ok" in result && !result.ok) {
            resolve({ ok: false, message: result.message });
            return;
          }
          resolve({ ok: true });
        },
        onError: (err) =>
          resolve({
            ok: false,
            message: err instanceof Error ? err.message : "milestone failed",
          }),
      });
    });
  }

  async function saveAccountStep(input: CreateAccountInput): Promise<OnboardingAccountResult> {
    try {
      const account = await createAccount.mutateAsync(input);
      return { ok: true, account };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "account creation failed",
      };
    }
  }

  return {
    saveCapStep,
    saveMilestoneStep,
    saveAccountStep,
    isSavingCap: updateCompass.isPending || recordProjection.isPending,
    isSavingMilestone: addMilestone.isPending,
    isSavingAccount: createAccount.isPending,
  };
}
