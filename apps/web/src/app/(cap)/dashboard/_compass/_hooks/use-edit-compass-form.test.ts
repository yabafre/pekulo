import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  trackFunnelEvent: vi.fn(),
}));

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: mocks.trackFunnelEvent,
}));

vi.mock("./use-update-compass", () => ({
  useUpdateCompass: () => ({
    mutate: mocks.mutate,
    isPending: false,
    error: null,
    isSuccess: false,
  }),
}));

import { useEditCompassForm } from "./use-edit-compass-form";

describe("useEditCompassForm funnel tracking (story 14-3, AC-2)", () => {
  beforeEach(() => {
    mocks.mutate.mockReset();
    mocks.trackFunnelEvent.mockReset();
  });

  it("emits cap_set only when the compass mutation succeeds", () => {
    const { result } = renderHook(() => useEditCompassForm());
    const input = { objectif: 500_000, horizonYears: 15 };

    result.current.submit(input);
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.trackFunnelEvent).not.toHaveBeenCalled();

    const [, options] = mocks.mutate.mock.calls[0]!;
    options.onSuccess();
    expect(mocks.trackFunnelEvent).toHaveBeenCalledTimes(1);
    expect(mocks.trackFunnelEvent).toHaveBeenCalledWith("cap_set");
  });

  it("does not emit cap_set when the mutation fails", () => {
    const { result } = renderHook(() => useEditCompassForm());
    result.current.submit({ objectif: 500_000, horizonYears: 15 });

    const [, options] = mocks.mutate.mock.calls[0]!;
    options.onError?.(new Error("boom"));
    expect(mocks.trackFunnelEvent).not.toHaveBeenCalled();
  });
});
