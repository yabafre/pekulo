"use client";

// apps/web/src/app/(cap)/dashboard/_components/cap-view.tsx
// Cap view — `/dashboard` default. Story 7-2 (D1): the hand-built bento +
// placeholders are gone; the page now renders the CONFIGURABLE widget grid.
// resolveLayout merges the user's saved layout against the registry defaults
// (AC-6, FR-41 default order); `editing` (from the shell's "Personnaliser"
// toggle, via context) swaps the read grid for the dnd edit layer. The hero
// reads total wealth from the 7-1 overview (AC-8); the compass donut % is its
// own widget. AddMilestoneDialogProvider stays so the milestones widget can
// open the add-milestone dialog.
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { View } from "@pekulo/ui/client";
import { parseOnboardingPrefill } from "@/lib/onboarding/prefill";
import { AddMilestoneDialogProvider } from "./add-milestone-dialog";
import { useCapDashboardState } from "../_compass/_components/compass-section";
import { useDashboardCompass } from "../_compass/_hooks/use-dashboard-compass";
import { useDashboardEdit } from "./dashboard-edit-context";
import { useDashboardLayout } from "../_hooks/use-dashboard-layout";
import { useDashboardOverview } from "../_hooks/use-dashboard-overview";
import { useMilestones } from "../_hooks/use-milestones";
import { OnboardingFlow } from "../_onboarding/_components/onboarding-flow";
import { resolveLayout } from "../_widgets/layout";
import { WidgetGrid } from "../_widgets/widget-grid";
import { FxFallbackBanner } from "./fx-fallback-banner";

export function CapView() {
  const searchParams = useSearchParams();
  const { setup, compass } = useDashboardCompass();
  const cap = useCapDashboardState();
  const horizonMax = cap?.horizonAbsoluteYearMax ?? new Date().getUTCFullYear() + 1;
  const { data: overview } = useDashboardOverview();
  const { data: milestones } = useMilestones();
  const { widgets } = useDashboardLayout();
  const { editing } = useDashboardEdit();
  const resolved = resolveLayout(widgets);

  // Story 14-6 (AC-1): latch the onboarding wizard open once we observe
  // `setup === "incomplete"` so Step 2's milestone creation (which flips
  // `setup` → `"complete"`) never yanks the wizard away before Step 3 and
  // the live real-euros verdict.
  const [onboardingSessionActive, setOnboardingSessionActive] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

  useEffect(() => {
    if (setup.data === "incomplete" && !onboardingDismissed) {
      setOnboardingSessionActive(true);
    }
  }, [setup.data, onboardingDismissed]);

  const initialPrefill = useMemo(() => parseOnboardingPrefill(searchParams), [searchParams]);

  const showOnboarding =
    !onboardingDismissed && (onboardingSessionActive || setup.data === "incomplete");

  if (showOnboarding) {
    return (
      <View flexDirection="column" gap="$4" width="100%">
        <OnboardingFlow
          initialCompass={compass.data}
          initialPrefill={initialPrefill}
          existingAccountsTotalEur={overview?.totalWealthEur ?? 0}
          existingMilestoneCount={milestones?.length ?? 0}
          onComplete={() => {
            setOnboardingSessionActive(false);
            setOnboardingDismissed(true);
          }}
          onDismiss={() => {
            setOnboardingSessionActive(false);
            setOnboardingDismissed(true);
          }}
        />
      </View>
    );
  }

  return (
    <AddMilestoneDialogProvider horizonAbsoluteYearMax={horizonMax}>
      <View flexDirection="column" gap="$4" width="100%">
        <FxFallbackBanner
          source={overview?.fx?.source}
          missingCurrencies={overview?.fx?.missingCurrencies}
        />
        <WidgetGrid widgets={resolved} editing={editing} />
      </View>
    </AddMilestoneDialogProvider>
  );
}
