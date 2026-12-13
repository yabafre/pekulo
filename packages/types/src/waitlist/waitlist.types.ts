export const WAITLIST_SOURCES = [
  "landing_hero",
  "landing_waitlist",
  "pricing_founder",
  "pricing_plus",
] as const;

export type WaitlistSource = (typeof WAITLIST_SOURCES)[number];

export interface JoinWaitlistInput {
  email: string;
  consent: true;
  source: WaitlistSource;
}

export interface JoinWaitlistResponse {
  status: "created" | "already_registered";
}
