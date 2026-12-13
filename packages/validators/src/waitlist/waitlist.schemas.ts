import { z } from "@pekulo/zod";

export const WAITLIST_SOURCES = [
  "landing_hero",
  "landing_waitlist",
  "pricing_founder",
  "pricing_plus",
] as const;

export type WaitlistSource = (typeof WAITLIST_SOURCES)[number];

export const joinWaitlistSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Adresse e-mail invalide")
    .max(254, "Adresse e-mail trop longue"),
  consent: z.literal(true, {
    error: "Le consentement explicite est requis",
  }),
  source: z.enum(WAITLIST_SOURCES).default("landing_waitlist"),
});

export type JoinWaitlistInput = z.infer<typeof joinWaitlistSchema>;

export const joinWaitlistResponseSchema = z.object({
  status: z.enum(["created", "already_registered"]),
});

export type JoinWaitlistResponse = z.infer<typeof joinWaitlistResponseSchema>;
