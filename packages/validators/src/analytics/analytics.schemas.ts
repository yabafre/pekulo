import { z } from "@pekulo/zod";

export const FUNNEL_EVENTS = [
  "landing_view",
  "signup_view",
  "signup_created",
  "cap_set",
  "checkout_started",
] as const;

export type FunnelEvent = (typeof FUNNEL_EVENTS)[number];

export const recordFunnelEventSchema = z
  .object({
    event: z.enum(FUNNEL_EVENTS),
  })
  .strict();

export type RecordFunnelEventInput = z.infer<typeof recordFunnelEventSchema>;

export const recordFunnelEventResponseSchema = z.object({
  status: z.literal("recorded"),
});

export type RecordFunnelEventResponse = z.infer<typeof recordFunnelEventResponseSchema>;
