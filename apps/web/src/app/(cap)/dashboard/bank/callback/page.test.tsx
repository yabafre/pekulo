import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  completeBankConnection: vi.fn(),
  listBankConnections: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("next-intl/server", () => ({
  getTranslations: vi.fn(async () => (key: string) => key),
}));

vi.mock("../../_bank/_actions/bank-aggregator-actions", () => ({
  completeBankConnection: mocks.completeBankConnection,
  listBankConnections: mocks.listBankConnections,
}));

import BridgeCallbackPage from "./page";

describe("BridgeCallbackPage post-bank-link 2FA redirect (story 14-13, AC-3)", () => {
  beforeEach(() => {
    mocks.redirect.mockClear();
    mocks.completeBankConnection.mockReset();
    mocks.listBankConnections.mockReset();
  });

  it("redirects with bankLinked=1 after completing the user's first bank connection", async () => {
    mocks.completeBankConnection.mockResolvedValue({ ok: true, connection: { id: "bnk_1" } });
    mocks.listBankConnections.mockResolvedValue([{ id: "bnk_1" }]);

    await expect(
      BridgeCallbackPage({
        searchParams: Promise.resolve({
          source: "connect",
          success: "true",
          item_id: "item-1",
          user_uuid: "uuid-1",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard?tab=patrimoine&bankLinked=1");
  });

  it("redirects without bankLinked=1 when the user already has multiple bank connections", async () => {
    mocks.completeBankConnection.mockResolvedValue({ ok: true, connection: { id: "bnk_2" } });
    mocks.listBankConnections.mockResolvedValue([{ id: "bnk_1" }, { id: "bnk_2" }]);

    await expect(
      BridgeCallbackPage({
        searchParams: Promise.resolve({
          source: "connect",
          success: "true",
          item_id: "item-2",
          user_uuid: "uuid-1",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard?tab=patrimoine");
  });

  it("falls back cleanly to /dashboard?tab=patrimoine when listBankConnections throws", async () => {
    mocks.completeBankConnection.mockResolvedValue({ ok: true, connection: { id: "bnk_1" } });
    mocks.listBankConnections.mockRejectedValue(new Error("transient timeout"));

    await expect(
      BridgeCallbackPage({
        searchParams: Promise.resolve({
          source: "connect",
          success: "true",
          item_id: "item-1",
          user_uuid: "uuid-1",
        }),
      }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard?tab=patrimoine");
  });
});
