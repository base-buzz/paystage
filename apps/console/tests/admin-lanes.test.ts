import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The tab modules reach `server-only`; no test opens a socket.
vi.mock("server-only", () => ({}));

const readView = vi.hoisted(() => ({ selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ selectRowsStrict: readView.selectRowsStrict }));

import { fixtureQueue } from "@/lib/admin-fixtures";
import { QueueView, queueBanners } from "@/components/admin/tabs/QueueTab";
import {
  LANE_CAP,
  formatLaneAge,
  lanesFailureSentence,
  lanesSummaryLine,
  readLanes,
  shortLane,
  summariseLanes,
  type LanesRead,
} from "@/lib/admin-lanes";

const NOW = Date.parse("2026-12-20T14:00:00.000Z");

const row = (overrides: Partial<Parameters<typeof summariseLanes>[0]["rows"][number]> & { id: number }) => ({
  title: `row ${overrides.id}`,
  repo: "paystage",
  taken_by: "session-658cd043-bd50-4890-8c23-38e716028ece",
  taken_at: "2026-12-20T13:30:00.000Z",
  lease_expires_at: "2026-12-20T14:10:00.000Z",
  ...overrides,
});

const read = (rows: ReturnType<typeof row>[]): LanesRead => ({ state: "ok", rows, n: rows.length });

describe("the Lanes summary (#1744)", () => {
  it("classifies a lease as live, stale or unknown by its expiry against now", () => {
    const view = summariseLanes(
      read([
        row({ id: 1, lease_expires_at: "2026-12-20T14:10:00.000Z" }),
        row({ id: 2, lease_expires_at: "2026-12-20T13:59:00.000Z" }),
        row({ id: 3, lease_expires_at: null }),
      ]),
      NOW,
    );
    expect(view.state).toBe("ok");
    expect(view.rows.map((entry) => entry.lease)).toEqual(["live", "stale", "unknown"]);
    expect(view.summary).toMatchObject({ live: 1, stale: 1, cap: LANE_CAP });
    expect(view.summary?.oldest).toEqual({ id: 1, title: "row 1", ageMinutes: 30 });
  });

  it("orders the oldest claim first by taken_at, undated rows last by id", () => {
    const view = summariseLanes(
      read([
        row({ id: 30, taken_at: "2026-12-20T12:00:00.000Z" }),
        row({ id: 10, taken_at: "2026-12-20T13:00:00.000Z" }),
        row({ id: 20, taken_at: null }),
        row({ id: 5, taken_at: "2026-12-20T11:00:00.000Z" }),
      ]),
      NOW,
    );
    expect(view.rows.map((entry) => entry.id)).toEqual([5, 30, 10, 20]);
    expect(view.summary?.oldest?.id).toBe(5);
    expect(view.rows[0].ageMinutes).toBe(180);
    expect(view.rows[3].ageMinutes).toBeNull();
  });

  it("shortens taken_by to the lane id and shows a missing holder as a dash", () => {
    expect(shortLane("session-658cd043-bd50-4890-8c23-38e716028ece")).toBe("658cd043");
    expect(shortLane("lane-a")).toBe("lane-a");
    expect(shortLane(null)).toBe("—");
  });

  it("formats the age and the summary line the table prints", () => {
    expect(formatLaneAge(45)).toBe("45m");
    expect(formatLaneAge(120)).toBe("2h");
    expect(formatLaneAge(165)).toBe("2h 45m");
    expect(formatLaneAge(null)).toBe("—");
    expect(formatLaneAge(-5)).toBe("in the future");
    expect(
      lanesSummaryLine({ live: 2, stale: 1, cap: 30, oldest: { id: 42, title: "t", ageMinutes: 75 } }),
    ).toBe("2 of 30 live · 1 stale · oldest claim #42 1h 15m");
  });

  it("names the absence for an unread view, never a zero", () => {
    expect(lanesFailureSentence("view_missing")).toContain("loop_lanes view is not applied");
    expect(lanesFailureSentence("not_configured")).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(lanesFailureSentence("forbidden")).toContain("401/403");
    const unread = summariseLanes({ state: "view_missing", rows: [], n: null }, NOW);
    expect(unread.summary).toBeNull();
    expect(unread.rows).toEqual([]);
  });
});

describe("readLanes reads the public loop_lanes view", () => {
  it("asks the view for the taken rows and maps them", async () => {
    readView.selectRowsStrict.mockResolvedValueOnce({
      ok: true,
      rows: [{ id: 7, title: "a row", repo: "paystage", taken_by: "session-x", taken_at: "2026-12-20T13:00:00.000Z", lease_expires_at: null }],
    });
    const lanes = await readLanes();
    expect(readView.selectRowsStrict).toHaveBeenCalledWith(
      "loop_lanes",
      "select=id,title,repo,taken_by,taken_at,lease_expires_at&order=taken_at.asc",
    );
    expect(lanes).toEqual({
      state: "ok",
      n: 1,
      rows: [{ id: 7, title: "a row", repo: "paystage", taken_by: "session-x", taken_at: "2026-12-20T13:00:00.000Z", lease_expires_at: null }],
    });
  });

  it("reports a missing view (404) as view_missing, not as an empty list", async () => {
    readView.selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "unreachable", status: 404 });
    expect(await readLanes()).toEqual({ state: "view_missing", rows: [], n: null });
    readView.selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "forbidden", status: 403 });
    expect((await readLanes()).state).toBe("forbidden");
    readView.selectRowsStrict.mockResolvedValueOnce({ ok: false, reason: "not_configured" });
    expect((await readLanes()).state).toBe("not_configured");
  });
});

describe("the admin Lanes table (#1744)", () => {
  it("renders the fixture table with the summary, the columns and the row ids", () => {
    const markup = renderToStaticMarkup(createElement(QueueView, { data: fixtureQueue("24h") }));
    expect(markup).toContain('data-panel="queue-lanes"');
    expect(markup).toContain("data-lanes-summary");
    expect(markup).toContain("1 of 30 live");
    for (const head of ["Row", "Lane", "Repo", "Taken", "Age", "Lease"]) expect(markup).toContain(`>${head}<`);
    expect(markup).toContain("#1739");
    expect(markup).toContain("#1742");
    expect(markup).toContain("658cd043");
    expect(markup).toContain("stale (expired");
  });

  it("renders a named absence and no Lanes panel when the view is missing", () => {
    const data = fixtureQueue("24h");
    const markup = renderToStaticMarkup(
      createElement(QueueView, {
        data: { ...data, lanes: { state: "view_missing", rows: [], summary: null } },
      }),
    );
    expect(markup).toContain("data-absence");
    expect(markup).toContain("loop_lanes view is not applied");
    expect(markup).not.toContain('data-panel="queue-lanes"');
    expect(queueBanners({ ...data, lanes: { state: "view_missing", rows: [], summary: null } }).some((b) => b.source.includes("Lanes"))).toBe(true);
  });

  it("renders words, not a zero, when no row is taken", () => {
    const data = fixtureQueue("24h");
    const empty = summariseLanes({ state: "ok", rows: [], n: 0 }, Date.parse(data.readAt));
    const markup = renderToStaticMarkup(createElement(QueueView, { data: { ...data, lanes: empty } }));
    expect(markup).toContain("no loop row is taken");
  });
});

describe("the loop_lanes view DDL", () => {
  it("reads loop.items for the Lanes table and exposes it to service_role only", () => {
    const sql = readFileSync(new URL("../sql/loop_lanes.sql", import.meta.url), "utf8");
    expect(sql).toContain("create or replace view public.loop_lanes as");
    expect(sql).toContain("from loop.items i");
    expect(sql).toContain("where i.state = 'taken'");
    expect(sql).toContain("revoke all on public.loop_lanes from anon, authenticated");
    expect(sql).toContain("grant select on public.loop_lanes to service_role");
    expect(sql).not.toMatch(/grant[^;]*to\s+(anon|authenticated)/i);
    expect(sql).not.toMatch(/with\s*\(\s*security_invoker/i);
  });
});
