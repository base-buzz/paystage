import { beforeEach, describe, expect, it, vi } from "vitest";

// The query module imports `server-only` through the Supabase helper; the summaries below are pure.
vi.mock("server-only", () => ({}));

const supabase = vi.hoisted(() => ({ selectRows: vi.fn(), selectRowsStrict: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
  selectRows: supabase.selectRows,
  selectRowsStrict: supabase.selectRowsStrict,
}));

import {
  CHASE_RULE,
  CHASE_WINDOW_DAYS,
  chaseConditionLabel,
  describeRequestCount,
  hostDemandView,
  queryProspects,
  sortProspectRowsByRequests,
  summariseUnserved,
  type ProspectRow,
  type ProspectListRow,
  type UnservedEvent,
  type UnservedDemandRead,
} from "@/lib/prospects-query";

const NOW = new Date("2026-12-12T12:00:00Z");

function event(host: string, ts: string, source = "unknown-agent"): UnservedEvent {
  return { demand_host: host, ts, source };
}

function prospect(host: string, rank: number, requests: number | null): ProspectListRow {
  const row: ProspectRow = {
    host,
    rank,
    name: host.toUpperCase(),
    category: "test",
    dataset: "test",
    landing: null,
    ease: null,
    domain_payers_7d: null,
    upper_bound_usd_7d: null,
    hits_are_proxy: true,
    generated_on: "2026-12-12",
    verdict: null,
    verdict_note: null,
    detection: null,
    country: null,
    region: null,
    region_basis: null,
    jurisdiction_level: null,
    http_status: null,
    evidence_date: null,
    access_route: null,
    monetise_class: null,
    canonical_publisher: null,
  };
  return {
    ...row,
    state: "unknown",
    minted: null,
    mint_kind: null,
    minted_at: null,
    mint_count: null,
    endpoint_url: null,
    endpoint_probe: "unknown",
    endpoint_status: null,
    external_paid_calls: null,
    last_external_call: null,
    requests,
    last_seen: requests === null ? null : "2026-12-10T01:00:00.000Z",
    chase_condition: requests === null ? null : requests >= 2 ? "chased" : "fewer_than_two_requests",
    chased: requests === null ? null : requests >= 2,
  };
}

beforeEach(() => {
  supabase.selectRows.mockReset();
  supabase.selectRowsStrict.mockReset();
});

describe("the chase rule", () => {
  it("prints the rule literally, with the window as a constant rather than a retyped 14", () => {
    expect(CHASE_RULE).toBe("≥2 requests on ≥2 distinct UTC days in 14");
    expect(CHASE_WINDOW_DAYS).toBe(14);
  });

  it("does not chase 2 requests on one UTC day", () => {
    const demand = summariseUnserved(
      [event("a.example", "2026-12-10T01:00:00Z"), event("a.example", "2026-12-10T23:30:00Z")],
      NOW,
    );
    const host = demand.get("a.example");
    expect(host?.requests).toBe(2);
    expect(host?.distinct_utc_days).toBe(1);
    expect(host?.chased).toBe(false);
    expect(host?.chase_condition).toBe("single_utc_day");
    expect(describeRequestCount(host!.requests, host!.chase_condition)).toBe("2 requests · below the chase threshold");
    expect(chaseConditionLabel(host!.chase_condition)).toBe("2+ requests but one UTC day");
  });

  it("chases 2 requests on two distinct UTC days, including across the UTC midnight boundary", () => {
    const demand = summariseUnserved(
      [event("a.example", "2026-12-10T23:59:00Z"), event("a.example", "2026-12-11T00:01:00Z")],
      NOW,
    );
    const host = demand.get("a.example");
    expect(host?.requests).toBe(2);
    expect(host?.distinct_utc_days).toBe(2);
    expect(host?.chased).toBe(true);
    expect(host?.chase_condition).toBe("chased");
    expect(describeRequestCount(host!.requests, host!.chase_condition)).toBe("2 requests · meets the chase threshold");
    expect(chaseConditionLabel(host!.chase_condition)).toBe("2+ requests on 2+ distinct UTC days");
  });

  it("renders exactly one request in the singular, with the threshold note, and never 0", () => {
    const label = describeRequestCount(1, "fewer_than_two_requests");
    expect(label).toBe("1 request · below the chase threshold");
    expect(label).not.toContain("0");
  });

  it("counts only the 14-day window", () => {
    const demand = summariseUnserved(
      [event("a.example", "2026-11-27T12:00:00Z"), event("a.example", "2026-12-11T12:00:00Z")],
      NOW,
    );
    const host = demand.get("a.example");
    expect(host?.requests).toBe(1);
    expect(host?.chased).toBe(false);
  });
});

describe("excluding our own traffic", () => {
  it("drops our-probe, dev-loadgen and operator-agent rows, including legacy spellings", () => {
    const demand = summariseUnserved(
      [
        event("a.example", "2026-12-10T01:00:00Z", "our-probe"),
        event("a.example", "2026-12-10T02:00:00Z", "dev-loadgen"),
        event("a.example", "2026-12-10T03:00:00Z", "operator-agent"),
        event("a.example", "2026-12-10T04:00:00Z", "test"),
        event("a.example", "2026-12-10T05:00:00Z", "synthetic"),
        event("a.example", "2026-12-10T06:00:00Z", "unknown-agent"),
      ],
      NOW,
    );
    expect(demand.get("a.example")?.requests).toBe(1);
  });

  it("filters the exclusion at the store as well as in the summary", async () => {
    supabase.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
    supabase.selectRows.mockResolvedValue([]);
    await queryProspects();
    const [, query] = supabase.selectRowsStrict.mock.calls[0] as [string, string];
    expect(supabase.selectRowsStrict.mock.calls[0]?.[0]).toBe("events");
    expect(query).toContain("decision=eq.unserved");
    expect(query).toContain("source=not.in.(our-probe,dev-loadgen,operator-agent)");
    expect(query).toContain("demand_host=not.is.null");
  });
});

describe("a failed demand read is not a zero", () => {
  it("leaves requests null so the card can say unread", () => {
    const failed: UnservedDemandRead = { ok: false, reason: "forbidden" };
    expect(hostDemandView(failed, "a.example")).toEqual({
      requests: null,
      last_seen: null,
      chase_condition: null,
      chased: null,
    });
  });

  it("turns a successful read with no row for the host into a measured zero", () => {
    const read: UnservedDemandRead = {
      ok: true,
      byHost: new Map(),
      window_start: "2026-11-28T12:00:00.000Z",
      read_at: NOW.toISOString(),
      query: "x",
    };
    expect(hostDemandView(read, "a.example")).toEqual({
      requests: 0,
      last_seen: null,
      chase_condition: "fewer_than_two_requests",
      chased: false,
    });
  });
});

describe("sorting by requests", () => {
  it("orders by requests descending, unknown last, with rank as the tie-break", () => {
    const rows = [prospect("a.example", 1, 1), prospect("b.example", 2, 4), prospect("c.example", 3, null), prospect("d.example", 4, 4)];
    expect(sortProspectRowsByRequests(rows).map((row) => row.host)).toEqual([
      "b.example",
      "d.example",
      "a.example",
      "c.example",
    ]);
  });

  it("serves the joined sort through queryProspects and keeps the page totals", async () => {
    const rows = [prospect("a.example", 1, 0), prospect("b.example", 2, 3), prospect("c.example", 3, 1)];
    supabase.selectRows.mockImplementation(async (_table: string, query: string) => {
      if (query.split("&")[0] === "select=host") return rows.map((row) => ({ host: row.host }));
      return rows;
    });
    // `queryProspects` reads the window from the wall clock, so the fixtures are relative to now:
    // fixed dates fall out of the 14-day window as the calendar moves and the test goes red without a code change.
    const utcMidnight = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const daysAgo = (days: number, hour = 1) => new Date(utcMidnight - days * 86_400_000 + hour * 3_600_000).toISOString();
    supabase.selectRowsStrict.mockResolvedValue({
      ok: true,
      rows: [
        event("a.example", daysAgo(2)),
        event("b.example", daysAgo(2)),
        event("b.example", daysAgo(1)),
        event("b.example", daysAgo(1, 2)),
        event("c.example", daysAgo(2)),
        event("c.example", daysAgo(1)),
      ],
    });

    const page = await queryProspects({ sort: "requests", pageSize: 2 });
    expect(page.rows.map((row) => row.host)).toEqual(["b.example", "c.example"]);
    expect(page.rows[0]?.requests).toBe(3);
    expect(page.rows[0]?.chase_condition).toBe("chased");
    expect(page.total).toBe(3);
    expect(page.demandConfigured).toBe(true);
  });

  it("marks the list demand-unreadable rather than filling it with zeroes", async () => {
    supabase.selectRows.mockResolvedValue([prospect("a.example", 1, null)]);
    supabase.selectRowsStrict.mockResolvedValue({ ok: false, reason: "forbidden" });
    const page = await queryProspects({ sort: "requests" });
    expect(page.demandConfigured).toBe(false);
    expect(page.rows[0]?.requests).toBeNull();
  });
});
