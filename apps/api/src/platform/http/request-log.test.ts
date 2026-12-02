// Story 13-2 AC-1 (NFR-25): the oRPC request log never carries a raw user UUID.
// AC-1 (verbatim from story 13-2:22): Given any authenticated oRPC request,
//   When logRpcRequest emits a stdout JSON line, Then userId is a
//   deterministic 16-hex SHA-256 hash and never the raw UUID.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { hashUserId } from "../../common/security-primitives/hash-user-id";
import { ANONYMOUS_USER, logRpcRequest } from "./request-log";

const RAW_USER = "3f6c1a52-9b1e-4c4e-8f43-1d2b7a9e0c11";

describe("logRpcRequest (NFR-25, story 13-2)", () => {
  let lines: string[];
  let spy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    lines = [];
    spy = spyOn(console, "log").mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
  });

  afterEach(() => {
    spy.mockRestore();
  });

  test("emits the 16-hex hash of the user id, never the raw UUID", () => {
    logRpcRequest({
      requestId: "r1",
      route: "accounts.list",
      userId: RAW_USER,
      durationMs: 3,
      status: 200,
    });
    expect(lines).toHaveLength(1);
    const payload = JSON.parse(lines[0]!) as { userId: string };
    expect(payload.userId).toBe(hashUserId(RAW_USER));
    expect(payload.userId).toMatch(/^[0-9a-f]{16}$/);
    expect(lines[0]).not.toContain(RAW_USER);
  });

  test("hashes error lines too", () => {
    logRpcRequest({
      requestId: "r2",
      route: "accounts.list",
      userId: RAW_USER,
      durationMs: 5,
      status: 500,
      errorCode: "INTERNAL",
    });
    expect(lines[0]).not.toContain(RAW_USER);
    expect((JSON.parse(lines[0]!) as { userId: string }).userId).toBe(hashUserId(RAW_USER));
  });

  test("is deterministic across lines for the same user", () => {
    logRpcRequest({ requestId: "a", route: "x.y", userId: RAW_USER, durationMs: 1, status: 200 });
    logRpcRequest({ requestId: "b", route: "x.y", userId: RAW_USER, durationMs: 1, status: 200 });
    const [first, second] = lines.map((l) => (JSON.parse(l) as { userId: string }).userId);
    expect(first).toBe(second);
  });

  test("keeps the anonymous marker unhashed", () => {
    logRpcRequest({
      requestId: "r3",
      route: "x.y",
      userId: ANONYMOUS_USER,
      durationMs: 1,
      status: 401,
    });
    expect((JSON.parse(lines[0]!) as { userId: string }).userId).toBe("anonymous");
  });
});
