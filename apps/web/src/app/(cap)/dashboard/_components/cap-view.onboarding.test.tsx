import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderWithTamagui } from "../../../../../test/setup";

const state = vi.hoisted(() => ({
  setupData: "incomplete" as "incomplete" | "complete" | undefined,
  compassData: null as { objectif: number; horizonYears: number } | null,
  searchParams: "",
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.searchParams),
}));

vi.mock("../_compass/_hooks/use-dashboard-compass", () => ({
  useDashboardCompass: () => ({
    setup: { data: state.setupData, isLoading: false, isError: false },
    compass: { data: state.compassData, isLoading: false, isError: false },
    progress: { data: undefined, isLoading: false, isError: false },
  }),
}));

vi.mock("../_compass/_components/compass-section", () => ({
  useCapDashboardState: () =>
    state.setupData === "complete"
      ? {
          currentWealth: 50_000,
          horizonAbsoluteYearMax: 2040,
          compassObjectif: 500_000,
          compassHorizonYears: 15,
        }
      : null,
}));

vi.mock("./dashboard-edit-context", () => ({
  useDashboardEdit: () => ({ editing: false, setEditing: vi.fn() }),
}));

vi.mock("../_hooks/use-dashboard-layout", () => ({
  useDashboardLayout: () => ({ widgets: [] }),
}));

vi.mock("../_hooks/use-dashboard-overview", () => ({
  useDashboardOverview: () => ({ data: { totalWealthEur: 50_000 } }),
}));

vi.mock("../_hooks/use-milestones", () => ({
  useMilestones: () => ({ data: [] }),
}));

vi.mock("../_widgets/widget-grid", () => ({
  WidgetGrid: () => <div data-testid="widget-grid">widget-grid</div>,
}));

vi.mock("../_onboarding/_components/onboarding-flow", () => ({
  OnboardingFlow: ({
    onComplete,
    onDismiss,
    initialPrefill,
  }: {
    onComplete: () => void;
    onDismiss: () => void;
    initialPrefill?: { objectif?: number };
  }) => (
    <div data-testid="onboarding-flow" data-prefill-objectif={initialPrefill?.objectif ?? ""}>
      <button type="button" onClick={onComplete}>
        finish-onboarding
      </button>
      <button type="button" onClick={onDismiss}>
        dismiss-onboarding
      </button>
    </div>
  ),
}));

import { CapView } from "./cap-view";

describe("CapView onboarding latch & prefill wiring (story 14-6, AC-1, AC-3)", () => {
  beforeEach(() => {
    state.setupData = "incomplete";
    state.compassData = null;
    state.searchParams = "";
  });

  it("renders OnboardingFlow for a new user with incomplete setup and forwards URL prefill", () => {
    state.searchParams = "objectif=650000&horizon=18";
    renderWithTamagui(<CapView />);

    const flow = screen.getByTestId("onboarding-flow");
    expect(flow).toBeInTheDocument();
    expect(flow.getAttribute("data-prefill-objectif")).toBe("650000");
    expect(screen.queryByTestId("widget-grid")).toBeNull();
  });

  it("keeps OnboardingFlow mounted when setup flips to complete mid-session until the user completes it", () => {
    const { rerender } = renderWithTamagui(<CapView />);
    expect(screen.getByTestId("onboarding-flow")).toBeInTheDocument();

    // Simulate Step 2 milestone creation flipping setup -> "complete"
    state.setupData = "complete";
    rerender(<CapView />);
    expect(screen.getByTestId("onboarding-flow")).toBeInTheDocument();
    expect(screen.queryByTestId("widget-grid")).toBeNull();

    // Completing onboarding reveals the full dashboard widget grid
    fireEvent.click(screen.getByRole("button", { name: "finish-onboarding" }));
    expect(screen.getByTestId("widget-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("onboarding-flow")).toBeNull();
  });

  it("renders the widget grid directly for an already-configured user", () => {
    state.setupData = "complete";
    state.compassData = { objectif: 500_000, horizonYears: 15 };
    renderWithTamagui(<CapView />);

    expect(screen.getByTestId("widget-grid")).toBeInTheDocument();
    expect(screen.queryByTestId("onboarding-flow")).toBeNull();
  });
});
