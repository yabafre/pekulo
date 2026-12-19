import type { FunnelEvent } from "@pekulo/validators";

interface NavigatorWithPrivacySignals extends Navigator {
  globalPrivacyControl?: boolean;
}

export function shouldTrackFunnel(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as NavigatorWithPrivacySignals;
  if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return false;
  return true;
}

export function trackFunnelEvent(event: FunnelEvent): void {
  if (!shouldTrackFunnel()) return;
  try {
    void fetch("/v1/analytics/funnel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ event }),
      credentials: "omit",
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics is best-effort and must never break a user flow.
  }
}
