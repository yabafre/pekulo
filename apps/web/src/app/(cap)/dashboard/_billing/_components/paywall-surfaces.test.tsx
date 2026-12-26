import { beforeEach, describe, expect, test, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { BillingEntitlement, BankConnection } from "@pekulo/validators";
import type { RealEstate } from "@pekulo/types";
import { renderWithTamagui } from "../../../../../../test/setup";

const mocks = vi.hoisted(() => ({
  entitlement: null as BillingEntitlement | null,
  properties: [] as RealEstate[],
  connections: [] as BankConnection[],
  monthlyData: null as unknown,
  addMilestoneResult: {
    ok: false as const,
    code: "UPGRADE_REQUIRED" as const,
    message: "Pekulo Plus required",
  },
}));

vi.mock("../_hooks/use-billing", () => ({
  useBillingEntitlement: () => ({
    data: mocks.entitlement ?? undefined,
    isLoading: false,
    refetch: vi.fn(),
  }),
  useCreateCheckoutSession: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateBillingPortalSession: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelSubscription: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("../../_actions/milestones-actions", () => ({
  addMilestone: vi.fn(async () => mocks.addMilestoneResult),
}));

vi.mock("../../immobilier/_hooks/use-properties", () => ({
  useProperties: () => ({
    data: mocks.properties,
    isLoading: false,
    isFetching: false,
    error: null,
  }),
}));

vi.mock("../../immobilier/_hooks/use-list-property-derives", () => ({
  useListPropertyDerives: () => ({ data: [], isLoading: false, isFetching: false, error: null }),
}));

vi.mock("../../immobilier/_components/property-card", () => ({
  PropertyCard: ({ property }: { property: RealEstate }) => (
    <div data-testid="property-card">{property.label}</div>
  ),
}));

vi.mock("../../_bank/_hooks/use-bank-connections", () => ({
  useBankConnections: () => ({
    data: mocks.connections,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

vi.mock("../../_bank/_hooks/use-initiate-bank-connection", () => ({
  useInitiateBankConnection: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("../../mensuel/_hooks/use-monthly", () => ({
  useMonthly: () => ({ data: mocks.monthlyData, isLoading: false }),
}));

vi.mock("../../_onboarding/_hooks/use-onboarding-mutations", () => ({
  useOnboardingMutations: () => ({
    saveCapStep: vi.fn(async () => ({ ok: true })),
    saveMilestoneStep: vi.fn(async () => ({ ok: true })),
    saveAccountStep: vi.fn(async () => ({ ok: true, account: { id: "acc_1" } })),
    isSavingCap: false,
    isSavingMilestone: false,
    isSavingAccount: false,
  }),
}));

import { AddMilestoneForm } from "../../_components/add-milestone-form";
import { RealestateSection } from "../../immobilier/_components/realestate-section";
import { BankConnectionsSection } from "../../_bank/_components/bank-connections-section";
import { ClotureSection } from "../../mensuel/_components/cloture-section";
import { OnboardingFlow } from "../../_onboarding/_components/onboarding-flow";

const FREE_ENTITLEMENT: BillingEntitlement = {
  hasPlus: false,
  isFounder: false,
  effectivePlan: "free",
  activeGrant: null,
  founderSpotsTotal: 100,
  founderSpotsRemaining: 64,
  stripeConfigured: true,
};

const PLUS_ENTITLEMENT: BillingEntitlement = {
  hasPlus: true,
  isFounder: true,
  effectivePlan: "founder",
  activeGrant: {
    id: "subg_1",
    provider: "stripe",
    externalSubscriptionId: "sub_1",
    plan: "founder",
    status: "active",
    isFounder: true,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: "2027-12-20T00:00:00.000Z",
    graceUntil: null,
    withdrawalWaivedAt: "2026-12-20T00:00:00.000Z",
    providerEventAt: "2026-12-20T00:00:00.000Z",
  },
  founderSpotsTotal: 100,
  founderSpotsRemaining: 64,
  stripeConfigured: true,
};

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderWithTamagui(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("Story 14-5 — Web paywall & downgrade-safe surfaces", () => {
  beforeEach(() => {
    mocks.entitlement = FREE_ENTITLEMENT;
    mocks.properties = [];
    mocks.connections = [];
    mocks.monthlyData = null;
  });

  test("AC-3: Onboarding Step 1 (pre-verdict) shows ZERO paywall or upgrade CTA for Free users", () => {
    const { queryByText } = wrap(<OnboardingFlow onComplete={vi.fn()} onDismiss={vi.fn()} />);
    expect(queryByText(/Découvrir Pekulo Plus/)).toBeNull();
    expect(queryByText(/Offre Fondateur/)).toBeNull();
  });

  test("AC-3: AddMilestoneForm shows Free 2-milestone UpgradePrompt when Free user already has 2 milestones, and unlocks for Plus", () => {
    const freeView = wrap(<AddMilestoneForm milestoneCount={2} horizonAbsoluteYearMax={2045} />);
    expect(freeView.getByText(/Limite gratuite atteinte \(2 paliers\)/)).toBeTruthy();
    expect(
      (freeView.getByRole("button", { name: /Ajouter le palier/ }) as HTMLButtonElement).disabled,
    ).toBe(true);
    freeView.unmount();

    mocks.entitlement = PLUS_ENTITLEMENT;
    const plusView = wrap(<AddMilestoneForm milestoneCount={2} horizonAbsoluteYearMax={2045} />);
    expect(plusView.queryByText(/Limite gratuite atteinte/)).toBeNull();
    expect(
      (plusView.getByRole("button", { name: /Ajouter le palier/ }) as HTMLButtonElement).disabled,
    ).toBe(false);
    plusView.unmount();
  });

  test("AC-2 & AC-3: Downgraded Free user on RealestateSection still sees existing properties while new creation shows UpgradePrompt", () => {
    mocks.properties = [
      {
        id: "res_1",
        userId: "u1",
        label: "Appartement Lyon",
        propertyType: "residence-principale",
        currentValuation: 280_000,
        lastValuedOn: new Date("2026-06-01"),
        createdAt: new Date("2025-01-01"),
        updatedAt: new Date("2026-06-01"),
      },
    ];
    const { getByTestId, getByText } = wrap(<RealestateSection />);
    expect(getByTestId("property-card").textContent).toBe("Appartement Lyon");
    expect(getByText(/L'ajout de biens immobiliers nécessite Pekulo Plus/)).toBeTruthy();
  });

  test("AC-2 & AC-3: Downgraded Free user on BankConnectionsSection sees paused sync banner & badge (including sca_required), never stacks two prompts, and keeps rename/revoke accessible", () => {
    mocks.connections = [
      {
        id: "bnk_1",
        userId: "u1",
        provider: "bridge",
        providerItemId: "item_1",
        displayName: "BoursoBank",
        status: "sca_required",
        lastRefreshedAt: "2026-12-01T10:00:00.000Z",
        lastSyncedAt: "2026-12-01T10:00:00.000Z",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const { getByText, getByRole, queryByRole, getAllByRole } = wrap(<BankConnectionsSection />);
    expect(getByText(/Synchronisation automatique en pause/)).toBeTruthy();
    expect(getByText("Synchro en pause")).toBeTruthy();
    // Reconnect button hidden while paused on Free
    expect(queryByRole("button", { name: /Reconnecter cette banque/ })).toBeNull();
    // Clicking "Connecter une banque" must NOT stack a second UpgradePrompt banner
    fireEvent.click(getByRole("button", { name: /Connecter une banque/ }));
    expect(getAllByRole("link", { name: /Découvrir Pekulo Plus/ })).toHaveLength(1);
    expect(getByRole("button", { name: /Renommer BoursoBank/ })).toBeTruthy();
    expect(getByRole("button", { name: /Révoquer BoursoBank/ })).toBeTruthy();
  });

  test("AC-2 & AC-3: ClotureSection shows UpgradePrompt for Free unsigned month but preserves already signed-off months", () => {
    mocks.monthlyData = {
      source: "derived",
      record: {
        year: 2026,
        monthNum: 12,
        incomeEur: 4000,
        spendingEur: 2000,
        transfersEur: 0,
        netChangeEur: 2000,
        signedOffAt: null,
      },
    };
    const unsignedView = wrap(<ClotureSection year={2026} monthNum={12} />);
    expect(unsignedView.getByText(/La clôture mensuelle nécessite Pekulo Plus/)).toBeTruthy();
    unsignedView.unmount();

    mocks.monthlyData = {
      source: "persisted",
      record: {
        id: "mth_1",
        year: 2026,
        monthNum: 11,
        incomeEur: 4000,
        spendingEur: 2000,
        transfersEur: 0,
        netChangeEur: 2000,
        signedOffAt: "2026-11-30T18:00:00.000Z",
        createdAt: "2026-11-30T18:00:00.000Z",
      },
    };
    const signedView = wrap(<ClotureSection year={2026} monthNum={11} />);
    expect(signedView.queryByText(/La clôture mensuelle nécessite Pekulo Plus/)).toBeNull();
    expect(signedView.getByText(/Novembre/)).toBeTruthy();
    signedView.unmount();
  });
});
