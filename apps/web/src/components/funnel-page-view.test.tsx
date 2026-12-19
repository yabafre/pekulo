import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const trackFunnelEventMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: trackFunnelEventMock,
}));

import { FunnelPageView } from "./funnel-page-view";

describe("FunnelPageView (story 14-3, AC-2)", () => {
  beforeEach(() => {
    trackFunnelEventMock.mockClear();
  });

  it("emits the event once on mount even under React StrictMode", () => {
    render(
      <StrictMode>
        <FunnelPageView event="landing_view" />
      </StrictMode>,
    );
    expect(trackFunnelEventMock).toHaveBeenCalledTimes(1);
    expect(trackFunnelEventMock).toHaveBeenCalledWith("landing_view");
  });
});
