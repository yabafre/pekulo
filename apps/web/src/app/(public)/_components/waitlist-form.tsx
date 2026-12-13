"use client";

import { useId, useState, type FormEvent } from "react";
import type { WaitlistSource } from "@pekulo/validators";
import { useWaitlistSignup } from "../_hooks/use-waitlist-signup";
import styles from "./public.module.css";

export interface WaitlistFormProps {
  source?: WaitlistSource;
  submitLabel?: string;
}

export function WaitlistForm({
  source = "landing_waitlist",
  submitLabel = "Rejoindre la liste d'attente",
}: WaitlistFormProps) {
  const emailId = useId();
  const consentId = useId();
  const errorId = useId();
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const { state, submit } = useWaitlistSignup();
  const hasError = state.kind === "error";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submit({ email, consent, source });
  }

  if (state.kind === "success") {
    return (
      <div role="status" className={styles.cardElevated}>
        <p className={styles.gain} style={{ margin: 0, fontWeight: 600 }}>
          {state.alreadyRegistered
            ? "Tu es déjà inscrit sur la liste d'attente."
            : "Inscription confirmée — tu seras prévenu dès l'ouverture de l'offre Fondateur."}
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gap: 8 }}>
        <label htmlFor={emailId} style={{ fontSize: 13, color: "var(--colorSecondary)" }}>
          Adresse e-mail
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
          <input
            id={emailId}
            name="email"
            type="email"
            autoComplete="email"
            required
            aria-invalid={hasError || undefined}
            aria-describedby={hasError ? errorId : undefined}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="toi@exemple.fr"
            className={`${styles.input}${hasError ? ` ${styles.inputInvalid}` : ""}`}
            style={{ flex: "1 1 240px" }}
          />
          <button
            type="submit"
            disabled={state.kind === "submitting"}
            className={styles.primaryPill}
          >
            {state.kind === "submitting" ? "Enregistrement…" : submitLabel}
          </button>
        </div>
      </div>

      <label htmlFor={consentId} className={styles.checkboxRow}>
        <input
          id={consentId}
          name="consent"
          type="checkbox"
          aria-invalid={hasError && !consent ? true : undefined}
          aria-describedby={hasError ? errorId : undefined}
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className={styles.checkbox}
        />
        <span>
          J&apos;accepte de recevoir un e-mail de Pekulo à l&apos;ouverture de l&apos;offre
          Fondateur (désinscription en un clic, zéro revente de données).
        </span>
      </label>

      {state.kind === "error" && (
        <p id={errorId} role="alert" className={styles.loss} style={{ margin: 0, fontSize: 13 }}>
          {state.message}
        </p>
      )}
    </form>
  );
}
