import { describe, expect, it, vi, beforeEach } from "vitest";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { BillingEntitlement } from "@pekulo/validators";
import { renderWithTamagui } from "../../../../../../test/setup";
import fr from "../../../../../../messages/fr.json";
import { BillingSection } from "./billing-section";

const {
  useBillingEntitlementMock,
  checkoutMutate,
  portalMutate,
  cancelMutate,
  trackFunnelEventMock,
} = vi.hoisted(() => ({
  useBillingEntitlementMock: vi.fn(),
  checkoutMutate: vi.fn(),
  portalMutate: vi.fn(),
  cancelMutate: vi.fn(),
  trackFunnelEventMock: vi.fn(),
}));

vi.mock("../_hooks/use-billing", () => ({
  useBillingEntitlement: () => useBillingEntitlementMock(),
  useCreateCheckoutSession: () => ({
    mutate: checkoutMutate,
    isPending: false,
    error: null,
    reset: vi.fn(),
  }),
  useCreateBillingPortalSession: () => ({
    mutate: portalMutate,
    isPending: false,
    error: null,
    reset: vi.fn(),
  }),
  useCancelSubscription: () => ({
    mutate: cancelMutate,
    isPending: false,
    error: null,
    reset: vi.fn(),
  }),
}));

vi.mock("@/lib/analytics/funnel", () => ({
  trackFunnelEvent: trackFunnelEventMock,
}));

const FREE_ENTITLEMENT: BillingEntitlement = {
  hasPlus: false,
  isFounder: false,
  effectivePlan: "free",
  activeGrant: null,
  founderSpotsTotal: 100,
  founderSpotsRemaining: 17,
  stripeConfigured: true,
};

const FOUNDER_ACTIVE_ENTITLEMENT: BillingEntitlement = {
  hasPlus: true,
  isFounder: true,
  effectivePlan: "founder",
  activeGrant: {
    id: "subg_1",
    provider: "stripe",
    externalSubscriptionId: "sub_123",
    plan: "founder",
    status: "active",
    isFounder: true,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2027-12-20T18:00:00.000Z",
    graceUntil: null,
    withdrawalWaivedAt: "2026-12-20T18:00:00.000Z",
    providerEventAt: "2026-12-20T18:00:05.000Z",
  },
  founderSpotsTotal: 100,
  founderSpotsRemaining: 16,
  stripeConfigured: true,
};

beforeEach(() => {
  useBillingEntitlementMock.mockReset();
  checkoutMutate.mockReset();
  portalMutate.mockReset();
  cancelMutate.mockReset();
  trackFunnelEventMock.mockReset();
});

describe("BillingSection (story 14-4, AC-1 / AC-3)", () => {
  it("requires explicit Art. L.221-28 withdrawal waiver before starting Stripe Checkout and emits checkout_started", async () => {
    useBillingEntitlementMock.mockReturnValue({
      data: FREE_ENTITLEMENT,
      isLoading: false,
      error: null,
    });
    const user = userEvent.setup();
    const { getByRole, getByText } = renderWithTamagui(<BillingSection />);

    expect(getByText(/17/)).toBeInTheDocument();
    const checkoutBtn = getByRole("button", { name: fr.settings.billing.checkoutAction });
    expect(checkoutBtn).toBeDisabled();

    // Accept the 14-day withdrawal waiver
    await user.click(getByRole("checkbox"));
    expect(checkoutBtn).toBeEnabled();

    await user.click(checkoutBtn);
    expect(trackFunnelEventMock).toHaveBeenCalledWith("checkout_started");
    expect(checkoutMutate).toHaveBeenCalledTimes(1);
    expect(checkoutMutate.mock.calls[0]![0]).toEqual({
      plan: "founder",
      withdrawalWaiverAccepted: true,
    });
  });

  it("completes Loi 2022-1158 subscription cancellation in 2 clicks from Settings", async () => {
    useBillingEntitlementMock.mockReturnValue({
      data: FOUNDER_ACTIVE_ENTITLEMENT,
      isLoading: false,
      error: null,
    });
    const user = userEvent.setup();
    const { getByRole, findByText } = renderWithTamagui(<BillingSection />);

    // Click 1: "Résilier mon abonnement"
    await user.click(getByRole("button", { name: fr.settings.billing.cancelLabel }));

    // Dialog opens with accessible cancel button and confirm button
    const confirmBtn = getByRole("button", { name: fr.settings.billing.cancelConfirm });
    // Click 2: confirm cancellation
    await user.click(confirmBtn);
    expect(cancelMutate).toHaveBeenCalledTimes(1);

    const onSuccess = (
      cancelMutate.mock.calls[0]![1] as {
        onSuccess: (res: {
          ok: true;
          cancelAtPeriodEnd: boolean;
          currentPeriodEnd: string | null;
        }) => void;
      }
    ).onSuccess;

    await act(async () =>
      onSuccess({
        ok: true,
        cancelAtPeriodEnd: true,
        currentPeriodEnd: "2027-12-20T18:00:00.000Z",
      }),
    );

    expect(await findByText(fr.settings.billing.cancelConfirmedNotice)).toBeInTheDocument();
  });

  it("surfaces FOUNDER_SOLD_OUT cleanly when the 100th spot is claimed", async () => {
    useBillingEntitlementMock.mockReturnValue({
      data: FREE_ENTITLEMENT,
      isLoading: false,
      error: null,
    });
    const user = userEvent.setup();
    const { getByRole, findByRole } = renderWithTamagui(<BillingSection />);

    await user.click(getByRole("checkbox"));
    await user.click(getByRole("button", { name: fr.settings.billing.checkoutAction }));

    const onSuccess = (
      checkoutMutate.mock.calls[0]![1] as {
        onSuccess: (res: { ok: false; code: string; message: string }) => void;
      }
    ).onSuccess;

    await act(async () => onSuccess({ ok: false, code: "FOUNDER_SOLD_OUT", message: "sold out" }));
    expect(await findByRole("alert")).toHaveTextContent(fr.settings.billing.errorFounderSoldOut);
  });

  it("never mentions Epic 12 private advisory in paid tier copy (ADR-0016 §2)", () => {
    useBillingEntitlementMock.mockReturnValue({
      data: FREE_ENTITLEMENT,
      isLoading: false,
      error: null,
    });
    const { container } = renderWithTamagui(<BillingSection />);
    expect(container.textContent?.toLowerCase()).not.toMatch(/advisory|conseil en investissement/);
  });
});
