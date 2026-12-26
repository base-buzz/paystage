import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { parseMergeHealth, readLoopTelemetry, type LoopTelemetryRead } from "@/lib/admin-loop";
import { summariseQueueTelemetry } from "@/lib/admin-queue";
import { fixtureQueue } from "@/lib/admin-fixtures";
import { QueueView } from "@/components/admin/tabs/QueueTab";

const NOW = Date.parse("2026-12-14T09:00:00.000Z");

const RAW_HEALTH = {
  as_of: "2026-12-14T08:00:00.000Z",
  window: "24h",
  conflict_rate: {
    as_of: "2026-12-14T08:00:00.000Z",
    window: "24h",
    n: 64,
    merge_attempts: 64,
    successes: 47,
    merge_failures: 17,
    conflict_failures: 8,
    conflict_rate: 0.125,
    conflict_pct: 12.5,
    failure_pct: 26.6,
    failures_by_reason: [
      { key: "needs-rebase", n: 8 },
      { key: "ci-failed", n: 6 },
      { key: "no-sha", n: 3 },
    ],
  },
  lanes_in_flight: {
    as_of: "2026-12-14T08:00:00.000Z",
    window: "24h",
    n: 12,
    in_flight: 12,
    cap: 15,
    limiting: "memory",
    cap_as_of: "2026-12-14T07:55:00.000Z",
    cap_source: "docs/state/lane-cap.json",
    cap_note: null,
    over_cap: false,
    stale_claims: 1,
    taken_claims: 13,
    oldest_claim_minutes: 117.8,
  },
  claim_age: {
    as_of: "2026-12-14T08:00:00.000Z",
    window: "24h",
    n: 13,
    ttl_minutes: 120,
    ttl_source: "lane-spawn DEFAULT_TTL_MIN (120m)",
    bins: [
      { key: "b0_15", label: "0–15m", from_min: 0, to_min: 15, count: 5, past_ttl: false },
      { key: "b15_30", label: "15–30m", from_min: 15, to_min: 30, count: 3, past_ttl: false },
      { key: "b30_45", label: "30–45m", from_min: 30, to_min: 45, count: 1, past_ttl: false },
      { key: "b45_60", label: "45–60m", from_min: 45, to_min: 60, count: 0, past_ttl: false },
      { key: "b60_75", label: "60–75m", from_min: 60, to_min: 75, count: 1, past_ttl: false },
      { key: "b75_90", label: "75–90m", from_min: 75, to_min: 90, count: 0, past_ttl: false },
      { key: "b90_105", label: "90–105m", from_min: 90, to_min: 105, count: 1, past_ttl: false },
      { key: "b105_120", label: "105–120m", from_min: 105, to_min: 120, count: 1, past_ttl: false },
      { key: "gt_120", label: ">120m", from_min: 120, to_min: null, count: 1, past_ttl: true },
    ],
    past_ttl_claims: 1,
    oldest_minutes: 154.2,
  },
  closures_by_day: {
    as_of: "2026-12-14T08:00:00.000Z",
    window: "24h",
    n: 8,
    on_attempt: 6,
    needed_rebase: 2,
    days: [
      { day: "2026-12-13T00:00:00.000Z", on_attempt: 2, needed_rebase: 1, total: 3 },
      { day: "2026-12-14T00:00:00.000Z", on_attempt: 4, needed_rebase: 1, total: 5 },
    ],
  },
};

describe("parseMergeHealth leaves absent figures null, never zero", () => {
  it("parses the four figures with their as_of/window/n", () => {
    const parsed = parseMergeHealth(RAW_HEALTH);
    expect(parsed).not.toBeNull();
    expect(parsed?.conflict_rate).toMatchObject({ n: 64, merge_attempts: 64, conflict_failures: 8, conflict_pct: 12.5 });
    expect(parsed?.lanes_in_flight).toMatchObject({ n: 12, in_flight: 12, cap: 15, over_cap: false });
    expect(parsed?.claim_age).toMatchObject({ n: 13, ttl_minutes: 120, past_ttl_claims: 1 });
    expect(parsed?.claim_age?.bins).toHaveLength(9);
    expect(parsed?.closures_by_day).toMatchObject({ n: 8, on_attempt: 6, needed_rebase: 2 });
  });

  it("returns null for a missing block, and keeps an unreadable figure null instead of fabricating it", () => {
    expect(parseMergeHealth(undefined)).toBeNull();
    expect(parseMergeHealth("nope")).toBeNull();
    const partial = parseMergeHealth({ as_of: "2026-12-14T08:00:00.000Z", window: "24h", conflict_rate: { n: "bad" } });
    expect(partial?.conflict_rate).toBeNull();
    expect(partial?.lanes_in_flight).toBeNull();
    expect(partial?.claim_age).toBeNull();
    expect(partial?.closures_by_day).toBeNull();
  });

  it("keeps a missing cap as null with its note", () => {
    const parsed = parseMergeHealth({
      ...RAW_HEALTH,
      lanes_in_flight: { ...RAW_HEALTH.lanes_in_flight, cap: null, limiting: null, cap_note: "lane cap record unreadable", over_cap: null },
    });
    expect(parsed?.lanes_in_flight?.cap).toBeNull();
    expect(parsed?.lanes_in_flight?.cap_note).toBe("lane cap record unreadable");
    expect(parsed?.lanes_in_flight?.over_cap).toBeNull();
  });
});

describe("readLoopTelemetry sends the selected window and reads merge_health", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.LOOP_API_URL;
    delete process.env.LOOP_API_TOKEN;
  });

  it("requests /telemetry?window=7d and parses the merge-health block", async () => {
    process.env.LOOP_API_URL = "https://loop.example";
    process.env.LOOP_API_TOKEN = "test-token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        expect(url).toBe("https://loop.example/telemetry?window=7d");
        expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
        return new Response(
          JSON.stringify({
            generated_at: "2026-12-14T08:00:00.000Z",
            window: "7d",
            hours: [],
            sessions: [],
            queue: [{ state: "open", n: 12 }],
            merge_health: RAW_HEALTH,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const read = await readLoopTelemetry("7d");
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.generatedAt).toBe("2026-12-14T08:00:00.000Z");
    expect(read.mergeHealth?.conflict_rate?.conflict_pct).toBe(12.5);
    expect(read.mergeHealth?.claim_age?.ttl_minutes).toBe(120);
  });

  it("parses an old API response with no merge_health as null, not an empty figure set", async () => {
    process.env.LOOP_API_URL = "https://loop.example";
    process.env.LOOP_API_TOKEN = "test-token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ generated_at: "2026-12-14T08:00:00.000Z", hours: [], sessions: [], queue: [] }), { status: 200 })),
    );
    const read = await readLoopTelemetry("24h");
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.mergeHealth).toBeNull();
  });
});

describe("summariseQueueTelemetry carries merge health and fills closure days", () => {
  const baseRead: Extract<LoopTelemetryRead, { ok: true }> = {
    ok: true,
    generatedAt: "2026-12-14T08:00:00.000Z",
    lastTick: null,
    hours: [],
    sessions: [],
    queue: [],
    mergeHealth: parseMergeHealth(RAW_HEALTH),
  };

  it("maps the four figures and fills zero closure days across the window", () => {
    const summary = summariseQueueTelemetry(baseRead, "24h", NOW);
    expect(summary.state).toBe("ok");
    expect(summary.mergeHealth.state).toBe("ok");
    expect(summary.mergeHealth.conflictRate).toMatchObject({ n: 64, conflictPct: 12.5, conflictFailures: 8, mergeAttempts: 64 });
    expect(summary.mergeHealth.lanes).toMatchObject({ n: 12, inFlight: 12, cap: 15 });
    expect(summary.mergeHealth.claimAge?.bins).toHaveLength(9);
    expect(summary.mergeHealth.claimAge?.ttlMinutes).toBe(120);
    expect(summary.mergeHealth.closures?.n).toBe(8);
    // The 24h window ending 09:00Z on 2026-12-14 spans 2026-12-13 and 2026-12-14 UTC days.
    expect(summary.mergeHealth.closures?.days.map((d) => d.key)).toEqual(["2026-12-13", "2026-12-14"]);
    expect(summary.mergeHealth.closures?.days[0]).toEqual({ key: "2026-12-13", onAttempt: 2, neededRebase: 1, total: 3 });
    expect(summary.mergeHealth.closures?.days[1]).toEqual({ key: "2026-12-14", onAttempt: 4, neededRebase: 1, total: 5 });
  });

  it("names a missing merge-health block instead of showing zeros", () => {
    const summary = summariseQueueTelemetry({ ...baseRead, mergeHealth: null }, "24h", NOW);
    expect(summary.state).toBe("ok");
    expect(summary.mergeHealth.state).toBe("missing");
    expect(summary.mergeHealth.conflictRate).toBeNull();
    expect(summary.mergeHealth.lanes).toBeNull();
    expect(summary.mergeHealth.claimAge).toBeNull();
    expect(summary.mergeHealth.closures).toBeNull();
  });

  it("keeps a failed loop read named through mergeHealth too", () => {
    const summary = summariseQueueTelemetry({ ok: false, reason: "not_configured" }, "24h", NOW);
    expect(summary.mergeHealth.state).toBe("not_configured");
  });
});

describe("QueueView renders the four merge-health panels with meta and the TTL line", () => {
  it("shows conflict rate, lanes vs cap, claim age with TTL, and closures split", () => {
    const markup = renderToStaticMarkup(createElement(QueueView, { data: fixtureQueue() }));
    for (const id of ["queue-conflict-rate", "queue-lanes-in-flight", "queue-claim-age", "queue-closures-per-day"]) {
      expect(markup, id).toContain(`data-panel="${id}"`);
    }
    expect(markup).toContain('data-value="12.5%"');
    expect(markup).toContain("12 / 15");
    expect(markup).toContain('data-histogram');
    expect(markup).toContain('data-ttl-minutes="120"');
    expect(markup).toContain("TTL 120m");
    expect(markup).toContain("&gt;120m");
    expect(markup).toContain("120+");
    // Zero-count bins show their number but no flat bar that reads like a data mark.
    expect(markup).not.toContain('class="admin-histogram-bar" style="height:0%"');
    expect(markup).toContain("merged on attempt");
    expect(markup).toContain("needed a rebase");
    expect(markup).toContain('data-row="2026-12-13"');
    expect(markup).toContain('data-row="2026-12-14"');
  });

  it("conflict panel meta carries as-of, window and n = merge attempts", () => {
    const markup = renderToStaticMarkup(createElement(QueueView, { data: fixtureQueue() }));
    const chunk = markup.split("<section").find((part) => part.includes('data-panel="queue-conflict-rate"')) ?? "";
    expect(chunk).toContain('data-as-of="2026-12-14T08:00:00.000Z"');
    expect(chunk).toContain('data-window="24h"');
    expect(chunk).toContain('data-n="64"');
    expect(chunk).toContain("n 64 merge attempts");
  });

  it("a missing merge-health block is one banner, hides the new panels, and does not print zeroes", () => {
    const data = fixtureQueue();
    const markup = renderToStaticMarkup(
      createElement(QueueView, {
        data: {
          ...data,
          telemetry: {
            ...data.telemetry,
            mergeHealth: { state: "missing", asOf: null, window: null, conflictRate: null, lanes: null, claimAge: null, closures: null },
          },
        },
      }),
    );
    expect(markup).toContain("did not report merge health");
    expect(markup.match(/did not report merge health/g)).toHaveLength(1);
    expect(markup).not.toContain('data-panel="queue-conflict-rate"');
    expect(markup).toContain('data-panel="queue-open-by-state"');
    expect(markup).not.toContain('data-value="0"');
  });

  it("no merge attempts in the window says so instead of printing 0%", () => {
    const data = fixtureQueue();
    const markup = renderToStaticMarkup(
      createElement(QueueView, {
        data: {
          ...data,
          telemetry: {
            ...data.telemetry,
            mergeHealth: {
              ...data.telemetry.mergeHealth,
              conflictRate: {
                n: 0,
                mergeAttempts: 0,
                successes: 0,
                mergeFailures: 0,
                conflictFailures: 0,
                conflictPct: null,
                failurePct: null,
                byReason: [],
                asOf: "2026-12-14T08:00:00.000Z",
                window: "24h",
              },
            },
          },
        },
      }),
    );
    expect(markup).toContain("no merge attempt in this window");
    expect(markup).not.toContain("0.0%");
  });

  it("an unrecorded cap is shown with its reason, never as a zero cap", () => {
    const data = fixtureQueue();
    const markup = renderToStaticMarkup(
      createElement(QueueView, {
        data: {
          ...data,
          telemetry: {
            ...data.telemetry,
            mergeHealth: {
              ...data.telemetry.mergeHealth,
              lanes: {
                ...data.telemetry.mergeHealth.lanes!,
                cap: null,
                limiting: null,
                capSource: null,
                capNote: "cannot read docs/state/lane-cap.json",
                overCap: null,
              },
            },
          },
        },
      }),
    );
    expect(markup).toContain("cannot read docs/state/lane-cap.json");
    expect(markup).toContain("cap not recorded");
    expect(markup).not.toContain("12 / 0");
  });
});
