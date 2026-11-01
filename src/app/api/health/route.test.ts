import { afterEach, describe, expect, it, vi } from "vitest";

const ping = vi.hoisted(() => vi.fn());
const logError = vi.hoisted(() => vi.fn());

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@/lib/health-repository", () => ({ createHealthRepository: () => ({ ping }) }));
vi.mock("@/lib/log", () => ({ log: { error: logError } }));

import { GET } from "./route";

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("GET /api/health", () => {
  it("answers 200 with no detail when the database responds", async () => {
    ping.mockResolvedValue(undefined);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("answers 503 and logs only a fixed code when the query fails", async () => {
    ping.mockRejectedValue(new Error("connect ECONNREFUSED postgresql://u:secret@db:5432/x"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("secret");
    expect(logError).toHaveBeenCalledWith({ event: "health.failed", code: "db_unavailable" });
  });

  it("answers 503 when the database does not respond in time", async () => {
    vi.useFakeTimers();
    ping.mockReturnValue(new Promise(() => {}));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(2_500);
    const res = await pending;
    expect(res.status).toBe(503);
  });
});
