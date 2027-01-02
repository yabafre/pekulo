import type { Metadata } from "next";
import { PublicShell } from "../_components/public-shell";
import { CapCalculator } from "./_components/cap-calculator";

export const metadata: Metadata = {
  title: "Calculateur de cap FIRE",
  description:
    "Calcule ton cap financier et ta trajectoire en euros constants ou courants directement dans ton navigateur, sans compte et sans envoyer aucune donnée.",
};

export default function CalculateurPage() {
  return (
    <PublicShell>
      <CapCalculator />
    </PublicShell>
  );
}
