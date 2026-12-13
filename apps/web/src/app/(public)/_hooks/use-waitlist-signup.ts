"use client";

import { useState } from "react";
import { joinWaitlistSchema, type WaitlistSource } from "@pekulo/validators";

export type WaitlistUiState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success"; alreadyRegistered: boolean }
  | { kind: "error"; message: string };

export function useWaitlistSignup() {
  const [state, setState] = useState<WaitlistUiState>({ kind: "idle" });

  async function submit(input: { email: string; consent: boolean; source: WaitlistSource }) {
    const parsed = joinWaitlistSchema.safeParse(input);
    if (!parsed.success) {
      setState({
        kind: "error",
        message:
          parsed.error.issues[0]?.message ?? "Vérifie ton adresse e-mail et ton consentement.",
      });
      return;
    }

    setState({ kind: "submitting" });
    try {
      const res = await fetch("/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      if (res.status === 429) {
        setState({
          kind: "error",
          message: "Trop de tentatives. Réessaie dans une minute.",
        });
        return;
      }

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        setState({
          kind: "error",
          message: errBody.message ?? "Impossible d'enregistrer ton inscription pour le moment.",
        });
        return;
      }

      const data = (await res.json().catch(() => ({}))) as { status?: string };
      setState({
        kind: "success",
        alreadyRegistered: data.status === "already_registered",
      });
    } catch {
      setState({
        kind: "error",
        message: "Erreur réseau. Vérifie ta connexion et réessaie.",
      });
    }
  }

  return { state, submit };
}
