import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { readLoopItems } from "@/lib/admin-loop";
import { ageLabel, percentileCont, summariseQueueItems } from "@/lib/admin-queue";

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

describe("percentileCont matches Postgres percentile_cont(0.5) with linear interpolation", () => {
  it("interpolates between the two middle values on an even sample", () => {
    expect(percentileCont(0.5, [60, 90, 120, 180])).toBe(105);
    expect(percentileCont(0.5, [1, 2, 3, 4])).toBe(2.5);
  });

  it("returns the middle value on an odd sample and handles one value / no values", () => {
    expect(percentileCont(0.5, [10, 20, 30])).toBe(20);
    expect(percentileCont(0.5, [7])).toBe(7);
    expect(percentileCont(0.5, [])).toBeNull();
  });

  it("sorts unsorted input and ignores non-finite values", () => {
    expect(percentileCont(0.5, [30, Number.NaN, 10, 20])).toBe(20);
    expect(percentileCont(0.5, [120, 60, 240, 90, 180])).toBe(120);
  });
});

describe("summariseQueueItems computes p50 over closed rows in the window", () => {
  it("ignores open rows, rows closed outside the window, and null closed_at", () => {
    const read = {
      ok: true as const,
      generatedAt: "2026-12-14T08:00:00.000Z",
      items: [
        { id: 1, title: "open", state: "blocked", gate: "money", created_at: "2026-12-10T09:00:00.000Z", closed_at: null },
        { id: 2, title: "in a", state: "closed", gate: null, created_at: "2026-12-14T05:00:00.000Z", closed_at: "2026-12-14T06:00:00.000Z" },
        { id: 3, title: "in b", state: "closed", gate: null, created_at: "2026-12-14T04:00:00.000Z", closed_at: "2026-12-14T07:00:00.000Z" },
        { id: 4, title: "in c", state: "closed", gate: null, created_at: "2026-12-14T01:00:00.000Z", closed_at: "2026-12-14T07:00:00.000Z" },
        { id: 5, title: "outside", state: "closed", gate: null, created_at: "2026-12-10T09:00:00.000Z", closed_at: "2026-12-10T10:00:00.000Z" },
        { id: 6, title: "no created", state: "closed", gate: null, created_at: null, closed_at: "2026-12-14T06:00:00.000Z" },
        { id: 7, title: "imported closed", state: "closed", gate: null, created_at: "2026-12-01T00:00:00.000Z", closed_at: null },
      ],
    };
    const summary = summariseQueueItems(read, "24h", NOW);
    expect(summary.state).toBe("ok");
    expect(summary.rows).toHaveLength(7);
    // Durations in the 24h window: 60, 180, 360 minutes → p50 = 180.
    expect(summary.p50Close).toEqual({ minutes: 180, n: 3 });
  });

  it("is [null], not a zero, when no row closed in the window", () => {
    const summary = summariseQueueItems({ ok: true, generatedAt: null, items: [] }, "24h", NOW);
    expect(summary.state).toBe("ok");
    expect(summary.p50Close).toBeNull();
  });

  it("keeps an unread source named and carries no rows or p50", () => {
    const summary = summariseQueueItems({ ok: false, reason: "not_configured" }, "24h", NOW);
    expect(summary).toEqual({ state: "not_configured", generatedAt: null, rows: [], p50Close: null });
  });
});

describe("ageLabel", () => {
  it("formats minutes, hours and days from the row's created_at", () => {
    expect(ageLabel("2026-12-14T08:30:00.000Z", "2026-12-14T09:00:00.000Z")).toBe("30m");
    expect(ageLabel("2026-12-14T05:48:00.000Z", "2026-12-14T09:00:00.000Z")).toBe("3h 12m");
    expect(ageLabel("2026-12-12T09:00:00.000Z", "2026-12-14T09:00:00.000Z")).toBe("2d 0h");
  });

  it("returns null for missing or unreadable timestamps", () => {
    expect(ageLabel(null, "2026-12-14T09:00:00.000Z")).toBeNull();
    expect(ageLabel("not-a-date", "2026-12-14T09:00:00.000Z")).toBeNull();
  });
});

describe("readLoopItems", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LOOP_API_URL;
    delete process.env.LOOP_API_TOKEN;
  });

  it("is not_configured without URL/token and never calls fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await readLoopItems()).toEqual({ ok: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("parses the six fields from GET /items and sorts by id", async () => {
    process.env.LOOP_API_URL = "https://loop.example";
    process.env.LOOP_API_TOKEN = "test-token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe("https://loop.example/items");
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
        return new Response(
          JSON.stringify({
            generated_at: "2026-12-14T08:00:00.000Z",
            count: 2,
            items: [
              { id: 20, title: "second", state: "taken", gate: "none", created_at: "2026-12-14T07:00:00Z", closed_at: null },
              { id: 10, title: "first", state: "closed", gate: null, created_at: "2026-12-14T05:00:00Z", closed_at: "2026-12-14T06:00:00Z" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const read = await readLoopItems();
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.generatedAt).toBe("2026-12-14T08:00:00.000Z");
    expect(read.items.map((row) => row.id)).toEqual([10, 20]);
    expect(read.items[0]).toEqual({
      id: 10,
      title: "first",
      state: "closed",
      gate: null,
      created_at: "2026-12-14T05:00:00.000Z",
      closed_at: "2026-12-14T06:00:00.000Z",
    });
  });

  it("names a refused token as forbidden and a malformed body as unreachable", async () => {
    process.env.LOOP_API_URL = "https://loop.example";
    process.env.LOOP_API_TOKEN = "test-token";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 401 })));
    expect(await readLoopItems()).toEqual({ ok: false, reason: "forbidden" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ generated_at: null }), { status: 200 })));
    expect(await readLoopItems()).toEqual({ ok: false, reason: "unreachable" });
  });
});
