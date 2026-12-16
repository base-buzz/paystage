import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { selectRowsStrict, authorizeSiftRequest } = vi.hoisted(() => ({
  selectRowsStrict: vi.fn(),
  authorizeSiftRequest: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({ selectRowsStrict }));
vi.mock("@/lib/sift-auth", () => ({
  authorizeSiftRequest,
  siftUnauthorized: (auth: { status?: number; body?: string }) => ({
    status: auth.status ?? 401,
    body: auth.body ?? "unauthorized",
    headers: { "content-type": "text/plain; charset=utf-8" },
  }),
}));

import { GET } from "@/app/api/admin/daily/route";

const DAYS = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"];

function fixtures() {
  const rows: Array<Record<string, unknown>> = [];
  for (const day of DAYS) {
    rows.push({ day, metric: "queue.state.queued", value: 4, captured_at: `${day}T23:00:00Z` });
    rows.push({ day, metric: "queue.oldest_claim_minutes", value: 30, captured_at: `${day}T23:00:00Z` });
    rows.push({ day, metric: "property.traffic.paystage.xyz", value: 10, captured_at: `${day}T23:00:00Z` });
  }
  return rows;
}

beforeEach(() => {
  // Pin the clock: the fixture week ends on 2026-12-15, and `window=7d` is relative to today's UTC day.
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T20:00:00.000Z"));
  selectRowsStrict.mockReset();
  authorizeSiftRequest.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GET /api/admin/daily", () => {
  it("refuses an unauthenticated caller before reading the table", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: false, status: 401, body: "sign in" });
    const response = await GET(new Request("https://paystage.xyz/api/admin/daily?window=7d"));
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("sign in");
    expect(selectRowsStrict).not.toHaveBeenCalled();
  });

  it("returns the table's series for the requested window with no-store headers", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: true });
    selectRowsStrict.mockImplementation(async (_table: string, query: string) => {
      if (query.includes("select=day&order=day.asc&limit=1")) return { ok: true, rows: [{ day: "2026-12-09" }] };
      return { ok: true, rows: fixtures() };
    });
    const response = await GET(new Request("https://paystage.xyz/api/admin/daily?window=7d"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const body = await response.json();
    expect(body.window).toBe("7d");
    expect(body.ready).toBe(true);
    expect(body.recordingSince).toBe("2026-12-09");
    expect(body.queueStates[0].points).toHaveLength(7);
    expect(body.oldestClaimAge.points).toHaveLength(7);
    expect(body.propertyTraffic.find((s: { label: string }) => s.label === "paystage.xyz").points).toHaveLength(7);
  });

  it("an unread table is a named read failure, not an empty ok payload", async () => {
    authorizeSiftRequest.mockResolvedValue({ ok: true });
    selectRowsStrict.mockResolvedValue({ ok: false, reason: "no_service_key" });
    const response = await GET(new Request("https://paystage.xyz/api/admin/daily?window=bogus"));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.window).toBe("7d");
    expect(body.read).toEqual({ state: "no_service_key", n: null });
    expect(body.ready).toBe(false);
    expect(body.queueStates).toEqual([]);
  });
});
