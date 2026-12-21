import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { NextIntlClientProvider } from "next-intl";
import frMessages from "../../../../../../messages/fr.json";

const mocks = vi.hoisted(() => ({
  enrollTotpMfa: vi.fn(),
  verifyTotpEnrollment: vi.fn(),
  unenrollTotpMfa: vi.fn(),
  refresh: vi.fn(),
  toastSuccess: vi.fn(),
  toastDanger: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock("../_actions/mfa-actions", () => ({
  enrollTotpMfa: mocks.enrollTotpMfa,
  verifyTotpEnrollment: mocks.verifyTotpEnrollment,
  unenrollTotpMfa: mocks.unenrollTotpMfa,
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

import { renderWithTamagui } from "../../../../../../test/setup";
import { TotpMfaRow } from "./totp-mfa-row";

function renderRow(initialFactor: { id: string; friendlyName: string } | null) {
  return renderWithTamagui(
    <NextIntlClientProvider locale="fr" messages={frMessages}>
      <TotpMfaRow initialFactor={initialFactor} />
    </NextIntlClientProvider>,
  );
}

describe("TotpMfaRow (story 14-13, AC-1)", () => {
  beforeEach(() => {
    mocks.enrollTotpMfa.mockReset();
    mocks.verifyTotpEnrollment.mockReset();
    mocks.unenrollTotpMfa.mockReset();
    mocks.refresh.mockReset();
    mocks.toastSuccess.mockReset();
    mocks.toastDanger.mockReset();
  });

  it("enrolls a TOTP factor with QR code + manual secret and activates MFA on valid 6-digit code", async () => {
    mocks.enrollTotpMfa.mockResolvedValue({
      ok: true,
      factorId: "fac-new-1",
      qrCode: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E",
      secret: "JBSWY3DPEHPK3PXP",
    });
    mocks.verifyTotpEnrollment.mockResolvedValue({ ok: true });

    const { container } = renderRow(null);
    expect(await axe(container)).toHaveNoViolations();

    fireEvent.click(screen.getByRole("button", { name: /authentification à deux facteurs/i }));

    await waitFor(() => {
      expect(screen.getByText("JBSWY3DPEHPK3PXP")).toBeInTheDocument();
      const qr = screen.getByRole("img", { name: /qr code/i });
      expect(qr).toHaveAttribute("src", "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E");
    });

    fireEvent.change(screen.getByLabelText(/code à 6 chiffres/i), {
      target: { value: "123 456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /confirmer et activer/i }));

    await waitFor(() => {
      expect(mocks.verifyTotpEnrollment).toHaveBeenCalledWith({
        factorId: "fac-new-1",
        code: "123456",
      });
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/désactiver/i)).toBeInTheDocument();
    });
  });

  it("disables active TOTP MFA after confirmation", async () => {
    mocks.unenrollTotpMfa.mockResolvedValue({ ok: true });

    renderRow({ id: "fac-active-1", friendlyName: "Pekulo" });

    fireEvent.click(screen.getByRole("button", { name: /désactiver/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /désactiver la 2fa/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /désactiver la 2fa/i }));

    await waitFor(() => {
      expect(mocks.unenrollTotpMfa).toHaveBeenCalledWith({ factorId: "fac-active-1" });
      expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/activer/i)).toBeInTheDocument();
    });
  });

  it("shows inline alert on invalid code and cleans up unverified factor when cancelled", async () => {
    mocks.enrollTotpMfa.mockResolvedValue({
      ok: true,
      factorId: "fac-temp-1",
      qrCode: "data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E",
      secret: "JBSWY3DPEHPK3PXP",
    });
    mocks.verifyTotpEnrollment.mockResolvedValue({
      ok: false,
      code: "INVALID_CODE",
      message: "Code invalide ou expiré. Vérifie l'heure de ton appareil et réessaie.",
    });
    mocks.unenrollTotpMfa.mockResolvedValue({ ok: true });

    renderRow(null);
    fireEvent.click(screen.getByRole("button", { name: /authentification à deux facteurs/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/code à 6 chiffres/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/code à 6 chiffres/i), { target: { value: "999999" } });
    fireEvent.click(screen.getByRole("button", { name: /confirmer et activer/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/code invalide/i);
    });

    fireEvent.click(screen.getByRole("button", { name: /annuler/i }));

    await waitFor(() => {
      expect(mocks.unenrollTotpMfa).toHaveBeenCalledWith({ factorId: "fac-temp-1" });
    });
  });
});
