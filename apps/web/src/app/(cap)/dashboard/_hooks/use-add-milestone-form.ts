"use client";

import { useActionMutation } from "@zapaction/query";
import { FREE_MILESTONES_CAP, MILESTONES_PER_USER_CAP } from "@pekulo/validators";
import { milestonesTags } from "@/lib/zapaction/keys";
import { addMilestone } from "../_actions/milestones-actions";
import { useBillingEntitlement } from "../_billing/_hooks/use-billing";

// Mutation orchestrator. Component reads `{ submit, isPending, capReached,
// freeCapReached }` directly — no separate useForm hook in this V1 pass.
// Story 14-5 (ADR-0021): Free users are capped at FREE_MILESTONES_CAP (2) on
// creation; Plus users get MILESTONES_PER_USER_CAP (20). When entitlement is
// still loading (`undefined`), stay neutral (20) to avoid flashing a paywall
// while the server remains authoritative on submit.
export function useAddMilestoneForm(args: { milestoneCount: number }) {
  const { data: entitlement } = useBillingEntitlement();
  const mutation = useActionMutation(addMilestone, {
    invalidateWithTags: [milestonesTags.list()],
  });
  const isFree = entitlement !== undefined && !entitlement.hasPlus;
  const freeCapReached = isFree && args.milestoneCount >= FREE_MILESTONES_CAP;
  const hardCapReached = args.milestoneCount >= MILESTONES_PER_USER_CAP;
  return {
    submit: mutation.mutate,
    isPending: mutation.isPending,
    error: mutation.error,
    capReached: hardCapReached || freeCapReached,
    freeCapReached,
    founderSpotsRemaining: entitlement?.founderSpotsRemaining,
    tag: milestonesTags.list(),
  };
}
