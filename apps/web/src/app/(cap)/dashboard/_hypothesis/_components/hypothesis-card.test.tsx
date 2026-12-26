import { beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent } from "@testing-library/react";
import type { HypothesisGapDto, HypothesisProjectionDto } from "@pekulo/validators";
import { renderWithTamagui } from "../../../../../../test/setup";

const mockProjection = vi.fn();
const mockGap = vi.fn();
const mockEntitlement = vi.fn();

vi.mock("../_hooks/use-hypothesis-projection", () => ({
  useHypothesisProjection: (wealth: number) => mockProjection(wealth),
}));
vi.mock("../_hooks/use-hypothesis-gap", () => ({
  useHypothesisGap: (wealth: number) => mockGap(wealth),
}));
vi.mock("../../_billing/_hooks/use-billing", () => ({
  useBillingEntitlement: () => mockEntitlement(),
}));

import { HypothesisCard } from "./hypothesis-card";

const projection: HypothesisProjectionDto = {
  currentWealthEur: 60_000,
  monthlyContribution: 1_000,
  annualRate: 0.05,
  annualFeeDrag: 0.005,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real",
  netRate: 0.045,
  realRate: 1.045 / 1.02 - 1,
  horizonYears: 2,
  points: [
    { year: 0, eur: 60_000 },
    { year: 1, eur: 80_000 },
    { year: 2, eur: 100_000 },
  ],
  finalEur: 100_000,
  realFinalEur: 100_000,
  scenarios: {
    pessimistic: {
      annualRate: 0.03,
      netRate: 0.025,
      realRate: 1.025 / 1.02 - 1,
      points: [
        { year: 0, eur: 60_000 },
        { year: 1, eur: 75_000 },
        { year: 2, eur: 90_000 },
      ],
      finalEur: 90_000,
      realFinalEur: 90_000,
    },
    realistic: {
      annualRate: 0.05,
      netRate: 0.045,
      realRate: 1.045 / 1.02 - 1,
      points: [
        { year: 0, eur: 60_000 },
        { year: 1, eur: 80_000 },
        { year: 2, eur: 100_000 },
      ],
      finalEur: 100_000,
      realFinalEur: 100_000,
    },
    optimistic: {
      annualRate: 0.07,
      netRate: 0.065,
      realRate: 1.065 / 1.02 - 1,
      points: [
        { year: 0, eur: 60_000 },
        { year: 1, eur: 85_000 },
        { year: 2, eur: 110_000 },
      ],
      finalEur: 110_000,
      realFinalEur: 110_000,
    },
  },
};

const gap: HypothesisGapDto = {
  gapEurPerMonth: 450,
  reachesCap: false,
  projectedFinalEur: 100_000,
  requiredFinalEur: 200_000,
  deltaAtCapEur: -100_000,
  horizonYears: 2,
  requiredPoints: [
    { year: 0, eur: 60_000 },
    { year: 1, eur: 130_000 },
    { year: 2, eur: 200_000 },
  ],
};

beforeEach(() => {
  cleanup();
  mockProjection.mockReset();
  mockGap.mockReset();
  mockEntitlement.mockReturnValue({ data: undefined });
});

describe("HypothesisCard (AC-3)", () => {
  test("renders loading state with status role", () => {
    mockProjection.mockReturnValue({ isLoading: true, isError: false });
    mockGap.mockReturnValue({ isLoading: false, isError: false });
    const loading = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(loading.getByRole("status")).toBeInTheDocument();
  });

  test("renders error state with alert role", () => {
    mockProjection.mockReturnValue({ isLoading: false, isError: true });
    mockGap.mockReturnValue({ isLoading: false, isError: false });
    const err = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(err.getByRole("alert")).toBeInTheDocument();
  });

  test("renders noCap state without alert role", () => {
    mockProjection.mockReturnValue({ isLoading: false, isError: false, data: projection });
    mockGap.mockReturnValue({ isLoading: false, isError: false, data: null });
    const noCap = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(noCap.queryByRole("alert")).toBeNull();
    expect(noCap.getByText(/Configure ton cap/)).toBeInTheDocument();
  });

  test("renders explainer, AMF disclaimer, legend, and keeps verdict/delta/gap unchanged on nominal toggle", () => {
    mockProjection.mockReturnValue({ isLoading: false, isError: false, data: projection });
    mockGap.mockReturnValue({ isLoading: false, isError: false, data: gap });
    const { getByText, getByRole } = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);

    expect(getByText(/Base réelle/)).toBeInTheDocument();
    expect(getByText(/±[\s\u00a0]2,00[\s\u00a0]pts/)).toBeInTheDocument();
    expect(getByText(/pas un conseil en investissement/)).toBeInTheDocument();
    expect(getByText("Médian")).toBeInTheDocument();
    expect(getByText("Cap requis")).toBeInTheDocument();

    const targetYear = String(new Date().getFullYear() + 2);
    expect(getByText(`Tu n'atteins pas ton cap en ${targetYear}.`)).toBeInTheDocument();
    expect(getByText(/100[\s\u00a0\u202f]000/)).toBeInTheDocument();
    expect(getByText(/Il manque 450[\s\u00a0\u202f]€ \/ mois/)).toBeInTheDocument();

    fireEvent.click(getByRole("radio", { name: "Euros courants" }));
    expect(getByRole("status")).toHaveTextContent("Courbe affichée en Euros courants.");
    expect(getByText(`Tu n'atteins pas ton cap en ${targetYear}.`)).toBeInTheDocument();
    expect(getByText(/100[\s\u00a0\u202f]000/)).toBeInTheDocument();
    expect(getByText(/Il manque 450[\s\u00a0\u202f]€ \/ mois/)).toBeInTheDocument();
  });

  test("never displays '0 €' delta or 'Il manque 0 € / mois' on a sub-euro shortfall", () => {
    mockProjection.mockReturnValue({
      isLoading: false,
      isError: false,
      data: { ...projection, annualRate: -0.00001 },
    });
    mockGap.mockReturnValue({
      isLoading: false,
      isError: false,
      data: {
        ...gap,
        projectedFinalEur: 199_999.7,
        requiredFinalEur: 200_000,
        deltaAtCapEur: -0.3,
        gapEurPerMonth: 0.2,
      },
    });
    const { queryByText, getByText } = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(queryByText(/Il manque/)).toBeNull();
    expect(getByText(/−1[\s\u00a0\u202f]€ vs cap requis/)).toBeInTheDocument();
    expect(queryByText(/-0,00/)).toBeNull();
  });

  test("Story 14-5 AC-3: shows post-verdict upgrade prompt for Free users only after verdict renders, never before or for Plus", () => {
    mockEntitlement.mockReturnValue({
      data: {
        hasPlus: false,
        isFounder: false,
        effectivePlan: "free",
        activeGrant: null,
        founderSpotsTotal: 100,
        founderSpotsRemaining: 50,
        stripeConfigured: true,
      },
    });
    // No verdict yet -> zero paywall
    mockProjection.mockReturnValue({ isLoading: false, isError: false, data: null });
    mockGap.mockReturnValue({ isLoading: false, isError: false, data: null });
    const noVerdict = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(noVerdict.queryByText(/Découvrir Pekulo Plus/)).toBeNull();
    noVerdict.unmount();

    // Verdict rendered for Free user -> post-verdict prompt appears
    mockProjection.mockReturnValue({ isLoading: false, isError: false, data: projection });
    mockGap.mockReturnValue({ isLoading: false, isError: false, data: gap });
    const freeVerdict = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(freeVerdict.getByText(/Découvrir Pekulo Plus/)).toBeInTheDocument();
    freeVerdict.unmount();

    // Verdict rendered for Plus user -> zero paywall
    mockEntitlement.mockReturnValue({
      data: {
        hasPlus: true,
        isFounder: true,
        effectivePlan: "founder",
        activeGrant: null,
        founderSpotsTotal: 100,
        founderSpotsRemaining: 50,
        stripeConfigured: true,
      },
    });
    const plusVerdict = renderWithTamagui(<HypothesisCard currentWealth={60_000} />);
    expect(plusVerdict.queryByText(/Découvrir Pekulo Plus/)).toBeNull();
  });
});
