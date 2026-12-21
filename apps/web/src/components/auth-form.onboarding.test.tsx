import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import frMessages from "../../messages/fr.json";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signIn: vi.fn(),
  trackFunnelEvent: vi.fn(),
  toastSuccess: vi.fn(),
  toastDanger: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/app/(auth)/_actions/auth-actions", () => ({
  signUp: mocks.signUp,
  signIn: mocks.signIn,
}));

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: mocks.trackFunnelEvent,
}));

vi.mock("@pekulo/ui", async () => {
  const actual = await vi.importActual<typeof import("@pekulo/ui")>("@pekulo/ui");
  return {
    ...actual,
    useToast: () => ({
      success: mocks.toastSuccess,
      danger: mocks.toastDanger,
    }),
  };
});

import { renderWithTamagui } from "../../test/setup";
import { AuthForm } from "./auth-form";

describe("AuthForm onboarding prefill carry-through (story 14-6, AC-3)", () => {
  beforeEach(() => {
    mocks.signUp.mockReset();
    mocks.trackFunnelEvent.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastDanger.mockReset();
    window.history.replaceState({}, "", "/signup");
  });

  it("forwards sanitized onboarding prefill parameters from URL to signUp", async () => {
    window.history.replaceState(
      {},
      "",
      "/signup?objectif=600000&horizon=20&monthly=1200&rate=0.07&email=ignored@example.com",
    );
    mocks.signUp.mockResolvedValue({ ok: true });

    const { container } = renderWithTamagui(
      <NextIntlClientProvider locale="fr" messages={frMessages}>
        <AuthForm mode="signup" />
      </NextIntlClientProvider>,
    );

    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.email), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.password), {
      target: { value: "StrongPassword123!" },
    });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(mocks.signUp).toHaveBeenCalledWith(
        "alex@pekulo.app",
        "StrongPassword123!",
        "/dashboard?objectif=600000&horizon=20&monthly=1200&rate=0.07",
      );
    });
  });
});
