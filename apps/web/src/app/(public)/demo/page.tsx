import type { Metadata } from "next";
import { PublicShell } from "../_components/public-shell";
import { DemoDashboard } from "./_components/demo-dashboard";

export const metadata: Metadata = {
  title: "Mode démo",
  description:
    "Teste Pekulo immédiatement sur un patrimoine fictif : cap, paliers, projection en euros constants et verdict mensuel sans créer de compte.",
};

export default function DemoPage() {
  return (
    <PublicShell>
      <DemoDashboard />
    </PublicShell>
  );
}
