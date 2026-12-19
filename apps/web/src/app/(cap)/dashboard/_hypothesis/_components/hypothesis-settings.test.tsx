import { beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import type { HypothesisProjectionDto } from "@pekulo/validators";
import { renderWithTamagui } from "../../../../../../test/setup";

const mockProjection = vi.fn();

vi.mock("../_hooks/use-hypothesis-projection", () => ({
  useHypothesisProjection: (wealth: number) => mockProjection(wealth),
}));

import { HypothesisSettings } from "./hypothesis-settings";

const projection: HypothesisProjectionDto = {
  currentWealthEur: 0,
  monthlyContribution: 1_000,
  annualRate: -0.00001,
  annualFeeDrag: 0.005,
  inflationRate: 0.02,
  scenarioSpread: 0.02,
  displayMode: "real",
  netRate: -0.00501,
  realRate: -0.0245,
  horizonYears: 20,
  points: [{ year: 0, eur: 0 }],
  finalEur: 200_000,
  realFinalEur: 200_000,
  scenarios: {
    pessimistic: {
      annualRate: -0.02,
      netRate: -0.025,
      realRate: -0.044,
      points: [{ year: 0, eur: 0 }],
      finalEur: 150_000,
      realFinalEur: 150_000,
    },
    realistic: {
      annualRate: -0.00001,
      netRate: -0.00501,
      realRate: -0.0245,
      points: [{ year: 0, eur: 0 }],
      finalEur: 200_000,
      realFinalEur: 200_000,
    },
    optimistic: {
      annualRate: 0.02,
      netRate: 0.015,
      realRate: -0.0049,
      points: [{ year: 0, eur: 0 }],
      finalEur: 250_000,
      realFinalEur: 250_000,
    },
  },
};

beforeEach(() => {
  cleanup();
  mockProjection.mockReset();
});

describe("HypothesisSettings", () => {
  test("renders loading state", () => {
    mockProjection.mockReturnValue({ isLoading: true, isError: false });
    expect(renderWithTamagui(<HypothesisSettings />).getByRole("status")).toBeInTheDocument();
  });

  test("renders error state", () => {
    mockProjection.mockReturnValue({ isLoading: false, isError: true });
    expect(renderWithTamagui(<HypothesisSettings />).getByRole("alert")).toBeInTheDocument();
  });

  test("formats scenarioSpread in percentage points and normalizes -0,00% rate", () => {
    mockProjection.mockReturnValue({ isLoading: false, isError: false, data: projection });
    const { getByText, queryByText } = renderWithTamagui(<HypothesisSettings />);
    expect(getByText("Écart scénarios")).toBeInTheDocument();
    expect(getByText(/±[\s\u00a0]2,00[\s\u00a0]pts/)).toBeInTheDocument();
    expect(queryByText(/-0,00/)).toBeNull();
    expect(getByText("Euros constants")).toBeInTheDocument();
  });
});
