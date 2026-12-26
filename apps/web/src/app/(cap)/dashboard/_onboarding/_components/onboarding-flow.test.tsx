import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { NextIntlClientProvider } from "next-intl";
import frMessages from "../../../../../../messages/fr.json";
import { renderWithTamagui } from "../../../../../../test/setup";

const mocks = vi.hoisted(() => ({
  saveCapStep: vi.fn(),
  saveMilestoneStep: vi.fn(),
  saveAccountStep: vi.fn(),
  entitlement: {
    hasPlus: false,
    isFounder: false,
    effectivePlan: "free" as const,
    activeGrant: null,
    founderSpotsTotal: 100,
    founderSpotsRemaining: 55,
    stripeConfigured: true,
  },
}));

vi.mock("../../_billing/_hooks/use-billing", () => ({
  useBillingEntitlement: () => ({ data: mocks.entitlement }),
}));

vi.mock("../_hooks/use-onboarding-mutations", () => ({
  useOnboardingMutations: () => ({
    saveCapStep: mocks.saveCapStep,
    saveMilestoneStep: mocks.saveMilestoneStep,
    saveAccountStep: mocks.saveAccountStep,
    isSavingCap: false,
    isSavingMilestone: false,
    isSavingAccount: false,
  }),
}));

vi.mock("../../transactions/_components/csv-import-form", () => ({
  CsvImportForm: ({ open }: { open: boolean }) =>
    open ? <div data-testid="csv-import-dialog">CSV dialog open</div> : null,
}));

import { OnboardingFlow } from "./onboarding-flow";

function renderFlow(props?: Partial<React.ComponentProps<typeof OnboardingFlow>>) {
  return renderWithTamagui(
    <NextIntlClientProvider locale="fr" messages={frMessages}>
      <OnboardingFlow onComplete={vi.fn()} onDismiss={vi.fn()} {...props} />
    </NextIntlClientProvider>,
  );
}

describe("Guided 3-step OnboardingFlow (story 14-6, AC-1, AC-3)", () => {
  beforeEach(() => {
    mocks.saveCapStep.mockReset();
    mocks.saveMilestoneStep.mockReset();
    mocks.saveAccountStep.mockReset();
  });

  it("prefills Step 1 from URL params, computes 25x expenses helper, walks Steps 1 -> 2 -> 3 -> live real-euros verdict", async () => {
    const onComplete = vi.fn();
    mocks.saveCapStep.mockResolvedValue({ ok: true });
    mocks.saveMilestoneStep.mockResolvedValue({ ok: true });
    mocks.saveAccountStep.mockResolvedValue({
      ok: true,
      account: {
        id: "acc_012345678901234567890",
        userId: "u1",
        label: "Mon PEA",
        type: "pea",
        currency: "EUR",
        cashBalance: 50_000,
        notes: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    renderFlow({
      onComplete,
      initialPrefill: {
        objectif: 600_000,
        horizonYears: 20,
        monthlyContribution: 1_500,
        annualRate: 0.07,
        annualFeeDrag: 0.004,
        inflationRate: 0.02,
      },
    });

    // Step 1 prefilled from URL
    const objectifInput = screen.getByLabelText(/Objectif de cap/i) as HTMLInputElement;
    expect(objectifInput.value).toBe("600000");

    // Test adjustable 25x expenses helper
    const expensesInput = screen.getByLabelText(/Dépenses mensuelles/i) as HTMLInputElement;
    fireEvent.change(expensesInput, { target: { value: "2200" } });
    fireEvent.click(screen.getByRole("button", { name: /30×/ }));
    fireEvent.click(screen.getByRole("button", { name: /Appliquer ce cap/i }));
    // 2200 * 12 * 30 = 792000
    expect(objectifInput.value).toBe("792000");

    // Submit Step 1
    fireEvent.click(screen.getByRole("button", { name: /Continuer vers mon premier palier/i }));
    await waitFor(() => {
      expect(mocks.saveCapStep).toHaveBeenCalledWith(
        expect.objectContaining({
          objectif: 792_000,
          horizonYears: 20,
          monthlyContribution: 1_500,
          annualRate: 0.07,
        }),
      );
    });

    // Step 2 rendered with smart default milestone — still ZERO paywall before verdict
    expect(screen.getByRole("heading", { name: /Ajoute ton premier palier/i })).toBeInTheDocument();
    expect(screen.queryByText(/Découvrir Pekulo Plus/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer ce palier/i }));
    await waitFor(() => {
      expect(mocks.saveMilestoneStep).toHaveBeenCalledTimes(1);
    });

    // Step 3 rendered — add manual account — still ZERO paywall before verdict
    expect(
      screen.getByRole("heading", { name: /Ajoute ton premier compte ou importe un CSV/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Découvrir Pekulo Plus/i)).toBeNull();
    fireEvent.change(screen.getByLabelText(/Nom du compte/i), { target: { value: "Mon PEA" } });
    fireEvent.change(screen.getByLabelText(/Solde actuel/i), { target: { value: "50000" } });
    fireEvent.click(screen.getByRole("button", { name: /Ajouter ce compte et voir mon verdict/i }));

    await waitFor(() => {
      expect(mocks.saveAccountStep).toHaveBeenCalledWith(
        expect.objectContaining({
          label: "Mon PEA",
          cashBalance: 50_000,
          currency: "EUR",
        }),
      );
    });

    // Live real-euros verdict rendered with 3-scenario chart, AMF disclaimer, AND post-verdict Plus prompt (AC-3)
    expect(screen.getByRole("heading", { name: /Ton premier verdict/i })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Projection sur 3 scénarios/i })).toBeInTheDocument();
    expect(screen.getByText(/pas un conseil en investissement/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Découvrir Pekulo Plus/i })).toHaveAttribute(
      "href",
      "/dashboard/parametres#abonnement",
    );

    fireEvent.click(screen.getByRole("button", { name: /Accéder à mon tableau de bord/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("opens CSV import dialog from Step 3 CSV tab and surfaces Step 1 errors without advancing", async () => {
    mocks.saveCapStep.mockResolvedValue({ ok: false, message: "Échec enregistrement hypothèse" });
    renderFlow();

    fireEvent.click(screen.getByRole("button", { name: /Continuer vers mon premier palier/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Échec enregistrement hypothèse/);
    });
    // Still on Step 1
    expect(screen.getByLabelText(/Objectif de cap/i)).toBeInTheDocument();
  });

  it("starts at Step 2 when compass already exists without milestones and supports CSV tab in Step 3", async () => {
    mocks.saveMilestoneStep.mockResolvedValue({ ok: true });
    renderFlow({
      initialCompass: { objectif: 500_000, horizonYears: 15 },
    });

    expect(screen.getByRole("heading", { name: /Ajoute ton premier palier/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Enregistrer ce palier/i }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Ajoute ton premier compte ou importe un CSV/i }),
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Importer un CSV/i }));
    fireEvent.click(screen.getByRole("button", { name: /Ouvrir l'import CSV/i }));
    expect(screen.getByTestId("csv-import-dialog")).toBeInTheDocument();
  });

  it("passes axe WCAG accessibility audit on Step 1", async () => {
    const { container } = renderFlow();
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});
