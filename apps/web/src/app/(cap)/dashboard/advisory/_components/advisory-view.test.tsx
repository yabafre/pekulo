import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, screen, fireEvent } from "@testing-library/react";
import { PekuloToastViewport } from "@pekulo/ui";
import { renderWithTamagui } from "../../../../../../test/setup";

// AC-1 (verbatim from story 12-4-advisory-private-page:17):
//   Given an allowlisted user (status: "active" or owner: true), When they open /dashboard/advisory,
//   Then the analysis + recommendations render with the prominent "private internal tool — not regulated investment advice" notice visible.
// AC-3 (verbatim from story 12-4-advisory-private-page:19):
//   Given the rendered advisory page, When analysis and recommendations are shown,
//   Then the active provider, model, EU-region posture, and no-train guarantee are surfaced for transparency.

const mockMutate = vi.fn();
const mockRefetch = vi.fn();
let mockSession: unknown = null;
let mockIsLoading = false;
let mockIsError = false;
let mockIsPending = false;

vi.mock("../_hooks/use-advisory", () => ({
  useAdvisoryStatus: () => ({ data: { access: "active", owner: true } }),
  useAdvisoryLatestSession: () => ({
    data: mockSession,
    isLoading: mockIsLoading,
    isError: mockIsError,
    refetch: mockRefetch,
  }),
  useGenerateAdvisoryAnalysis: () => ({
    mutate: mockMutate,
    isPending: mockIsPending,
  }),
}));

import { AdvisoryView } from "./advisory-view";

function makeSession() {
  return {
    id: "advs_1",
    userId: "11111111-1111-4111-8111-111111111111",
    snapshotVersion: 1,
    model: "claude-3-5-sonnet",
    provider: "anthropic",
    createdAt: "2026-10-27T18:00:00.000Z",
    updatedAt: "2026-10-27T18:00:00.000Z",
    sessionData: {
      snapshot: {
        schemaVersion: 1,
        baseCurrency: "EUR",
        wealth: {
          totalEur: 100000,
          investableEur: 60000,
          cashEur: 20000,
          investmentsEur: 40000,
          realEstateEquityEur: 40000,
          unrealizedPnlEur: 5000,
        },
        allocation: [
          { key: "cash", amountEur: 20000, pct: 20 },
          { key: "investments", amountEur: 40000, pct: 40 },
          { key: "real-estate", amountEur: 40000, pct: 40 },
        ],
        compass: {
          targetEur: 200000,
          currentWealthEur: 100000,
          percent: 50,
          gapEur: 100000,
        },
        monthlyCashflow: {
          year: 2026,
          monthNum: 10,
          incomeEur: 3000,
          spendingEur: 2000,
          transfersEur: 0,
          netChangeEur: 1000,
          source: "derived",
        },
        portfolio: null,
        fiscalite: { computation: "none", envelopes: [], properties: [], cryptoEur: 0 },
        fx: { base: "EUR", source: "live", asOf: "2026-10-27" },
      },
      analysis: {
        overview: "Portefeuille résilient avec 60% actions.",
        strengths: ["Bonne épargne de sécurité"],
        risks: ["Exposition USD"],
        allocationAdvice: "Renforcer les obligations d'État européennes.",
        recommendations: [
          {
            id: "rec_1",
            title: "Acheter ETF Obligations",
            action: "buy",
            target: "Obligations",
            rationale: "Stabiliser la volatilité.",
            priority: "high",
            instrumentRecommendation: {
              symbol: "AGGH",
              isin: "IE00BDBRDM35",
              action: "buy",
              rationale: "ETF global agrégé hedgé EUR.",
            },
          },
        ],
      },
      generatedAt: "2026-10-27T18:00:00.000Z",
    },
  };
}

function renderView() {
  return renderWithTamagui(
    <>
      <AdvisoryView initialStatus={{ access: "active", owner: true }} />
      <PekuloToastViewport />
    </>,
  );
}

describe("AdvisoryView", () => {
  beforeEach(() => {
    mockMutate.mockClear();
    mockRefetch.mockClear();
    mockIsError = false;
    mockIsPending = false;
  });

  it("renders regulatory disclaimer banner (AC-1)", () => {
    mockSession = null;
    mockIsLoading = false;
    renderView();
    expect(
      screen.getByRole("region", { name: "Outil privé, pas un conseil réglementé" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/pas un conseil en investissement réglementé/i)).toBeInTheDocument();
  });

  it("renders empty state when no session exists and triggers generate", () => {
    mockSession = null;
    mockIsLoading = false;
    renderView();
    expect(screen.getByText("Pas encore d'analyse")).toBeInTheDocument();
    const generateBtns = screen.getAllByRole("button", { name: /Générer une analyse/i });
    // Unslop: the primary action is plain text — no Sparkles.
    for (const btn of generateBtns) expect(btn.querySelector("svg")).toBeNull();
    fireEvent.click(generateBtns[0]!);
    expect(mockMutate).toHaveBeenCalledWith({ forceRefresh: true }, expect.any(Object));
  });

  it("renders an actionable error state when the session query fails", () => {
    mockSession = null;
    mockIsLoading = false;
    mockIsError = true;
    renderView();

    expect(screen.getByText("Analyse indisponible")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Réessayer/i }));
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("renders session overview and recommendations with provider badge (AC-1, AC-3)", () => {
    mockSession = makeSession();
    mockIsLoading = false;

    renderView();

    expect(screen.getByText("Portefeuille résilient avec 60% actions.")).toBeInTheDocument();
    expect(screen.getByText("Acheter ETF Obligations")).toBeInTheDocument();
    expect(screen.getByText(/AGGH/)).toBeInTheDocument();
    expect(screen.getAllByText(/anthropic \/ claude-3-5-sonnet/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/aucun entraînement/i)).toBeInTheDocument();
    expect(screen.getByText("Patrimoine total")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Analyse patrimoniale" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/100[\s\u00a0\u202f]000/).length).toBeGreaterThan(0);
  });

  // AC-3 (verbatim from docs/stories/13-1-advisory-crypto-and-consent.md):
  //   Given an allowlisted user who has not opted in to third-party LLM processing,
  //   When they call advisory.generateAnalysis, Then the request is rejected
  //   before any external LLM call is made.
  it("renders the localised consent toast when opt-in is refused and stays silent on ok:true", () => {
    mockSession = null;
    mockIsLoading = false;
    renderView();
    const generateBtns = screen.getAllByRole("button", { name: /Générer une analyse/i });
    fireEvent.click(generateBtns[0]!);
    const options = mockMutate.mock.calls.at(-1)?.[1] as {
      onSuccess?: (result: unknown) => void;
      onError?: (error: Error) => void;
    };
    expect(typeof options.onSuccess).toBe("function");
    expect(typeof options.onError).toBe("function");

    act(() => {
      options.onSuccess?.({ ok: true, session: makeSession() });
    });
    expect(screen.queryByText("Consentement requis")).not.toBeInTheDocument();

    act(() => {
      options.onSuccess?.({ ok: false, code: "LLM_OPT_IN_REQUIRED", message: "x" });
    });
    expect(screen.getByText("Consentement requis")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Active le traitement par une IA tierce dans Paramètres pour générer une analyse.",
      ),
    ).toBeInTheDocument();
  });
});
