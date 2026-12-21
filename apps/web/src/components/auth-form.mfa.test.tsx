import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import frMessages from "../../messages/fr.json";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  verifyMfaLogin: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
  toastSuccess: vi.fn(),
  toastDanger: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }),
}));

vi.mock("@/app/(auth)/_actions/auth-actions", () => ({
  signUp: mocks.signUp,
  signIn: mocks.signIn,
  signOut: mocks.signOut,
  verifyMfaLogin: mocks.verifyMfaLogin,
}));

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: vi.fn(),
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

function renderLoginForm(initialMfaFactorId?: string | null) {
  return renderWithTamagui(
    <NextIntlClientProvider locale="fr" messages={frMessages}>
      <AuthForm mode="login" initialMfaFactorId={initialMfaFactorId} />
    </NextIntlClientProvider>,
  );
}

describe("AuthForm TOTP login challenge (story 14-13, AC-2)", () => {
  beforeEach(() => {
    mocks.signIn.mockReset();
    mocks.signOut.mockReset();
    mocks.verifyMfaLogin.mockReset();
    mocks.push.mockReset();
    mocks.refresh.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastDanger.mockReset();
  });

  it("transitions to TOTP challenge after password sign-in and navigates to /dashboard only after verify", async () => {
    mocks.signIn.mockResolvedValue({ ok: true, mfaRequired: true, factorId: "fac-totp-1" });
    mocks.verifyMfaLogin.mockResolvedValue({ ok: true });

    const { container } = renderLoginForm();

    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.email), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.change(screen.getByLabelText(frMessages.auth.fields.password), {
      target: { value: "StrongPassword123!" },
    });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(
        screen.getByLabelText(/code.*6 chiffres|code d'authentification/i),
      ).toBeInTheDocument();
    });
    expect(mocks.push).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/code.*6 chiffres|code d'authentification/i), {
      target: { value: "123 456" },
    });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => {
      expect(mocks.verifyMfaLogin).toHaveBeenCalledWith("fac-totp-1", "123456");
      expect(mocks.push).toHaveBeenCalledWith("/dashboard");
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });
  });

  it("opens directly on the TOTP challenge when initialMfaFactorId is provided and supports cancel/sign-out", async () => {
    mocks.signOut.mockResolvedValue({ ok: true });
    renderLoginForm("fac-totp-9");

    expect(screen.getByLabelText(/code.*6 chiffres|code d'authentification/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(frMessages.auth.fields.password)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /changer de compte|annuler|retour/i }));

    await waitFor(() => {
      expect(mocks.signOut).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText(frMessages.auth.fields.email)).toBeInTheDocument();
    });
  });
});
