import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { NextIntlClientProvider } from "next-intl";
import frMessages from "../../../../../../messages/fr.json";

const searchParamsState = vi.hoisted(() => ({
  value: new URLSearchParams(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParamsState.value,
}));

import { renderWithTamagui } from "../../../../../../test/setup";
import { clearPendingMfaPrompt, MfaPostBankPrompt } from "./mfa-post-bank-prompt";

function renderPrompt(hasMfaEnabled: boolean) {
  return renderWithTamagui(
    <NextIntlClientProvider locale="fr" messages={frMessages}>
      <MfaPostBankPrompt hasMfaEnabled={hasMfaEnabled} />
    </NextIntlClientProvider>,
  );
}

describe("MfaPostBankPrompt (story 14-13, AC-3)", () => {
  beforeEach(() => {
    localStorage.clear();
    searchParamsState.value = new URLSearchParams();
  });

  it("renders a dismissible 2FA prompt linking to Settings Security when bankLinked=1 and MFA is disabled", async () => {
    searchParamsState.value = new URLSearchParams("tab=patrimoine&bankLinked=1");
    const { container } = renderPrompt(false);

    await waitFor(() => {
      expect(screen.getByRole("region", { name: /protéger ton compte/i })).toBeInTheDocument();
    });
    const link = screen.getByRole("link", { name: /activer la 2fa/i });
    expect(link).toHaveAttribute("href", "/dashboard/parametres#securite");
    expect(await axe(container)).toHaveNoViolations();
  });

  it("persists dismissal so the prompt stays hidden on subsequent renders", async () => {
    searchParamsState.value = new URLSearchParams("tab=patrimoine&bankLinked=1");
    const { unmount } = renderPrompt(false);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /fermer/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /fermer/i }));
    expect(screen.queryByRole("region", { name: /protéger ton compte/i })).not.toBeInTheDocument();

    unmount();
    renderPrompt(false);
    expect(screen.queryByRole("region", { name: /protéger ton compte/i })).not.toBeInTheDocument();
  });

  it("never renders when MFA is already enabled", async () => {
    searchParamsState.value = new URLSearchParams("tab=patrimoine&bankLinked=1");
    renderPrompt(true);
    expect(screen.queryByRole("region", { name: /protéger ton compte/i })).not.toBeInTheDocument();
  });

  it("persists pending prompt across tab switch until dismissed or cleared on MFA activation", async () => {
    searchParamsState.value = new URLSearchParams("tab=patrimoine&bankLinked=1");
    const { unmount } = renderPrompt(false);
    await waitFor(() => {
      expect(screen.getByRole("region", { name: /protéger ton compte/i })).toBeInTheDocument();
    });
    unmount();

    // User switches to Cap tab (query param gone, not yet dismissed)
    searchParamsState.value = new URLSearchParams();
    const { unmount: unmountSecond } = renderPrompt(false);
    await waitFor(() => {
      expect(screen.getByRole("region", { name: /protéger ton compte/i })).toBeInTheDocument();
    });
    unmountSecond();

    // Enabling MFA clears the pending prompt
    clearPendingMfaPrompt();
    renderPrompt(false);
    expect(screen.queryByRole("region", { name: /protéger ton compte/i })).not.toBeInTheDocument();
  });

  it("still renders and dismisses gracefully when localStorage throws SecurityError", async () => {
    const getSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const setSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    try {
      searchParamsState.value = new URLSearchParams("tab=patrimoine&bankLinked=1");
      renderPrompt(false);

      await waitFor(() => {
        expect(screen.getByRole("region", { name: /protéger ton compte/i })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole("button", { name: /fermer/i }));
      expect(
        screen.queryByRole("region", { name: /protéger ton compte/i }),
      ).not.toBeInTheDocument();
    } finally {
      getSpy.mockRestore();
      setSpy.mockRestore();
    }
  });
});
