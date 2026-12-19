import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const trackFunnelEventMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: trackFunnelEventMock,
}));

vi.mock("@/components/auth-form", () => ({
  AuthForm: ({ mode }: { mode: string }) => <div data-testid="auth-form">{mode}</div>,
}));

import SignupPage from "./page";

describe("SignupPage funnel tracking (story 14-3, AC-2)", () => {
  beforeEach(() => {
    trackFunnelEventMock.mockClear();
  });

  it("emits signup_view when the signup page mounts", () => {
    const { getByTestId } = render(<SignupPage />);
    expect(getByTestId("auth-form")).toHaveTextContent("signup");
    expect(trackFunnelEventMock).toHaveBeenCalledTimes(1);
    expect(trackFunnelEventMock).toHaveBeenCalledWith("signup_view");
  });
});
