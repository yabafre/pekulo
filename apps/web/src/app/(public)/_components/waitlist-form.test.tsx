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

  it("blocks submission when consent is unchecked", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<WaitlistForm />);

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/consentement/i);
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

  it("surfaces rate-limit 429 cleanly", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ code: "RATE_LIMITED" }), { status: 429 }),
    );
    render(<WaitlistForm />);

    fireEvent.change(screen.getByLabelText("Adresse e-mail"), {
      target: { value: "alex@pekulo.app" },
    });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: /Rejoindre la liste/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Trop de tentatives/i);
  });
});
