"use client";

import { useRef, useState } from "react";
import {
  joinWaitlistResponseSchema,
  joinWaitlistSchema,
  type WaitlistSource,
} from "@pekulo/validators";

export type WaitlistUiState =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success"; alreadyRegistered: boolean }
  | { kind: "error"; message: string };

export function useWaitlistSignup() {
  const [state, setState] = useState<WaitlistUiState>({ kind: "idle" });
  const submittingRef = useRef(false);

  async function submit(input: { email: string; consent: boolean; source: WaitlistSource }) {
    if (submittingRef.current) return;

    const parsed = joinWaitlistSchema.safeParse(input);
    if (!parsed.success) {
      setState({
        kind: "error",
        message:
          parsed.error.issues[0]?.message ?? "Vérifie ton adresse e-mail et ton consentement.",
      });
      return;
    }

    submittingRef.current = true;
    setState({ kind: "submitting" });
    try {
      const res = await fetch("/v1/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(parsed.data),
      });

      if (res.status === 429) {
        const retryAfterRaw = res.headers.get("retry-after");
        const retryAfterSeconds = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : Number.NaN;
        const waitCopy =
          Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
            ? `dans ${retryAfterSeconds} s`
            : "dans une minute";
        setState({
          kind: "error",
          message: `Trop de tentatives. Réessaie ${waitCopy}.`,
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

      const raw = await res.json().catch(() => null);
      const validated = joinWaitlistResponseSchema.safeParse(raw);
      if (!validated.success) {
        setState({
          kind: "error",
          message: "Réponse inattendue du serveur. Réessaie dans quelques instants.",
        });
        return;
      }

      setState({
        kind: "success",
        alreadyRegistered: validated.data.status === "already_registered",
      });
    } catch {
      setState({
        kind: "error",
        message: "Erreur réseau. Vérifie ta connexion et réessaie.",
      });
    } finally {
      submittingRef.current = false;
    }
  }

  return { state, submit };
}
