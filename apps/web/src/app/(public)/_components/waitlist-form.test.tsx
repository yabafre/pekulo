import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WaitlistForm } from "./waitlist-form";

// AC-3 (verbatim from story 14-2-landing-pricing-and-waitlist:16):
//   Given a visitor submitting a valid email with explicit consent (`consent: true`) on `/`,
//   When `POST /v1/waitlist` runs, Then the entry persists idempotently in Postgres
//   (email normalized to lowercase and unique — duplicate submissions return HTTP 200
//   without creating a duplicate row), invalid email or missing consent returns HTTP 400,
//   exceeding the per-IP rate limit (15 requests / 60 s) returns HTTP 429 with `Retry-After`,
//   and the waitlist table enforces deny-all RLS for public PostgREST roles while passing
//   all repository schema, RLS, GDPR, and lint gates.
describe("WaitlistForm (story 14-2, AC-3)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("blocks submission when consent is unchecked and links aria-invalid / aria-describedby", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<WaitlistForm />);

    const emailInput = screen.getByLabelText("Adresse e-mail");
    const checkbox = screen.getByRole("checkbox");
    fireEvent.change(emailInput, { target: { value: "alex@pekulo.app" } });
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/consentement/i);
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(emailInput).toHaveAttribute("aria-describedby", alert.id);
    expect(checkbox).toHaveAttribute("aria-invalid", "true");
    expect(checkbox).toHaveAttribute("aria-describedby", alert.id);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("submits valid email + consent and renders confirmation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "created" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    render(<WaitlistForm source="pricing_founder" />);

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/Inscription confirmée/i);
    });
  });

  it("surfaces rate-limit 429 cleanly with Retry-After duration", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "RATE_LIMITED" }), {
        status: 429,
        headers: { "retry-after": "37" },
      }),
    );
    render(<WaitlistForm />);

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Trop de tentatives.*37 s/i);
  });

  it("shows an error instead of fake success when a 2xx response has an invalid contract", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ unexpected: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    render(<WaitlistForm />);

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Réponse inattendue/i);
  });
});
