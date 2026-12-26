"use server";

import { defineAction } from "@zapaction/core";
import { ORPCError } from "@orpc/client";
import { z } from "@pekulo/zod";
import {
  addMilestoneInputSchema,
  deleteMilestoneInputSchema,
  deleteMilestoneOutputSchema,
  getStatusesInputSchema,
  listMilestonesOutputSchema,
  milestoneSchema,
  updateMilestoneInputSchema,
  type AddMilestoneInput,
  type DeleteMilestoneInput,
  type DeleteMilestoneOutput,
  type GetStatusesInput,
  type Milestone,
  type MilestoneStatusEntry,
  type UpdateMilestoneInput,
} from "@pekulo/validators";
import { milestonesClient } from "@/lib/orpc/modules";
import { ensureRequestContext } from "@/lib/orpc/request-context";
import { milestonesTags } from "@/lib/zapaction/keys";
import type { ActionContext } from "@/lib/zapaction/context";
import "@/lib/zapaction/context";

// Story 1-4 — thin oRPC delegators. MUST NOT import compass-actions.ts
// (pekulo/no-cross-feature-action-import). Cross-feature work happens at
// the hook layer (e.g. useMilestoneStatuses passes currentWealth from
// useDashboardCompass into milestones.getStatuses).
//
// Each handler ensures request context defensively before the oRPC call —
// see lesson L25 + the comment at the top of compass-actions.ts.

export const listMilestones = defineAction<void, Milestone[], ActionContext>({
  name: "listMilestones",
  input: z.void(),
  output: listMilestonesOutputSchema,
  handler: async () => {
    await ensureRequestContext();
    return milestonesClient.list();
  },
});

export const getMilestoneStatuses = defineAction<
  GetStatusesInput,
  MilestoneStatusEntry[],
  ActionContext
>({
  name: "getMilestoneStatuses",
  input: getStatusesInputSchema,
  handler: async ({ input }) => {
    await ensureRequestContext();
    return milestonesClient.getStatuses(input);
  },
});

/**
 * Discriminated-union envelope for addMilestone (Story 14-5, lesson 2026-05-20).
 * Omits `output:` so Next.js production Server Action error redaction never
 * strips typed `UPGRADE_REQUIRED` / `MILESTONE_LIMIT_EXCEEDED` error codes.
 */
export type AddMilestoneResult =
  | { ok: true; milestone: Milestone }
  | {
      ok: false;
      code: "UPGRADE_REQUIRED" | "MILESTONE_LIMIT_EXCEEDED";
      message: string;
    };

export const addMilestone = defineAction<AddMilestoneInput, AddMilestoneResult, ActionContext>({
  name: "addMilestone",
  input: addMilestoneInputSchema,
  tags: [milestonesTags.list()],
  handler: async ({ input }) => {
    await ensureRequestContext();
    try {
      const milestone = await milestonesClient.add(input);
      return { ok: true as const, milestone };
    } catch (err) {
      if (
        err instanceof ORPCError &&
        (err.code === "UPGRADE_REQUIRED" || err.code === "MILESTONE_LIMIT_EXCEEDED")
      ) {
        return { ok: false as const, code: err.code, message: err.message };
      }
      throw err;
    }
  },
});

export const updateMilestone = defineAction<UpdateMilestoneInput, Milestone, ActionContext>({
  name: "updateMilestone",
  input: updateMilestoneInputSchema,
  output: milestoneSchema,
  tags: [milestonesTags.list()],
  handler: async ({ input }) => {
    await ensureRequestContext();
    return milestonesClient.update(input);
  },
});

export const deleteMilestone = defineAction<
  DeleteMilestoneInput,
  DeleteMilestoneOutput,
  ActionContext
>({
  name: "deleteMilestone",
  input: deleteMilestoneInputSchema,
  output: deleteMilestoneOutputSchema,
  tags: [milestonesTags.list()],
  handler: async ({ input }) => {
    await ensureRequestContext();
    return milestonesClient.delete(input);
  },
});
