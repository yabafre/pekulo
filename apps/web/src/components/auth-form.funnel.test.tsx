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

function renderSignupForm() {
  return renderWithTamagui(
    <NextIntlClientProvider locale="fr" messages={frMessages}>
      <AuthForm mode="signup" />
    </NextIntlClientProvider>,
  );
}

describe("AuthForm signup funnel tracking (story 14-3, AC-2)", () => {
  beforeEach(() => {
    mocks.signUp.mockReset();
    mocks.trackFunnelEvent.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastDanger.mockReset();
  });

  it("emits signup_created only when signUp succeeds", async () => {
    mocks.signUp.mockResolvedValue({ ok: true });
    const { container } = renderSignupForm();

    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.email), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.password), {
      target: { value: "StrongPassword123!" },
    });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(mocks.signUp).toHaveBeenCalledWith("alex@pekulo.app", "StrongPassword123!");
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
      expect(mocks.trackFunnelEvent).toHaveBeenCalledTimes(1);
      expect(mocks.trackFunnelEvent).toHaveBeenCalledWith("signup_created");
    });
  });

  it("does not emit signup_created when signUp is rejected", async () => {
    mocks.signUp.mockResolvedValue({ ok: false, message: "Compte existant" });
    const { container } = renderSignupForm();

    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.email), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.password), {
      target: { value: "StrongPassword123!" },
    });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(mocks.toastDanger).toHaveBeenCalledTimes(1);
    });
    expect(mocks.trackFunnelEvent).not.toHaveBeenCalled();
  });
});
