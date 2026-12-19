"use client";

import { useEffect, useRef } from "react";
import type { FunnelEvent } from "@pekulo/validators";
import { trackFunnelEvent } from "@/lib/analytics/funnel";

export function FunnelPageView({ event }: { event: FunnelEvent }) {
  const emittedRef = useRef<FunnelEvent | null>(null);
  useEffect(() => {
    if (emittedRef.current === event) return;
    emittedRef.current = event;
    trackFunnelEvent(event);
  }, [event]);
  return null;
}
