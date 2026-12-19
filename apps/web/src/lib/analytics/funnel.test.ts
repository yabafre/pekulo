import { afterEach, describe, expect, it, vi } from "vitest";
import { shouldTrackFunnel, trackFunnelEvent } from "./funnel";

describe("cookieless funnel tracker (story 14-3, AC-2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window.navigator, "globalPrivacyControl");
    Reflect.deleteProperty(window.navigator, "doNotTrack");
  });

  it("posts the event with credentials omitted and without touching cookies or localStorage", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal("fetch", fetchMock);
    const cookieBefore = document.cookie;

    trackFunnelEvent("landing_view");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/v1/analytics/funnel");
    expect(init).toMatchObject({
      method: "POST",
      credentials: "omit",
      keepalive: true,
      body: JSON.stringify({ event: "landing_view" }),
    });
    expect(document.cookie).toBe(cookieBefore);
    expect(localStorage.length).toBe(0);
  });

  it("skips emission when Do Not Track is enabled", () => {
    Object.defineProperty(window.navigator, "doNotTrack", { value: "1", configurable: true });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(shouldTrackFunnel()).toBe(false);
    trackFunnelEvent("landing_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips emission when Global Privacy Control is enabled", () => {
    Object.defineProperty(window.navigator, "globalPrivacyControl", {
      value: true,
      configurable: true,
    });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    expect(shouldTrackFunnel()).toBe(false);
    trackFunnelEvent("signup_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a rejected fetch", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);

    expect(() => trackFunnelEvent("cap_set")).not.toThrow();
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
