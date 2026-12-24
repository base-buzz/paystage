import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selectRows: vi.fn(),
  prospectByHost: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({ selectRows: mocks.selectRows }));
// The list query also reads mint conversion; keep that read out of this fixture.
vi.mock("@/lib/prospect-conversion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/prospect-conversion")>();
  return { ...actual, readProspectConversion: vi.fn(async () => null) };
});
// The detail page is rendered against a fixture row; the actual query helpers stay real for the
// join/boundary tests below.
vi.mock("@/lib/prospects-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/prospects-query")>();
  return { ...actual, prospectByHost: mocks.prospectByHost };
});

import ProspectDetailPage from "@/app/(admin)/prospects/[host]/page";
import {
  CHASE_RULE_TEXT,
  UNSERVED_SOURCE_EXCLUSIONS,
  chaseConditions,
  meetsChaseRule,
  summariseUnservedEvents,
  unservedSentence,
  type UnservedEventRow,
} from "@/lib/prospect-unserved";
import { queryProspects, readUnservedDemand, type ProspectRow } from "@/lib/prospects-query";

/** Two requests on the same UTC day (one just before the day ends). */
const TWO_ON_ONE_DAY: UnservedEventRow[] = [
  { demand_host: "single.example", ts: "2026-12-20T01:00:00.000Z" },
  { demand_host: "single.example", ts: "2026-12-20T23:00:00.000Z" },
];

/** Two requests across a UTC midnight boundary: distinct days despite being two hours apart. */
const TWO_ON_TWO_DAYS: UnservedEventRow[] = [
  { demand_host: "split.example", ts: "2026-12-20T23:30:00.000Z" },
  { demand_host: "split.example", ts: "2026-12-21T00:30:00.000Z" },
];

const ONE_REQUEST: UnservedEventRow[] = [{ demand_host: "one.example", ts: "2026-12-20T10:00:00.000Z" }];

function prospectRow(host: string, rank: number, overrides: Partial<ProspectRow> = {}): ProspectRow {
  return {
    host,
    rank,
    name: host,
    category: "property-tax",
    dataset: "fixture",
    landing: null,
    ease: "M",
    domain_payers_7d: null,
    upper_bound_usd_7d: null,
    hits_are_proxy: true,
    generated_on: "2026-12-01",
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
    requests: 0,
    last_seen: null,
    distinct_utc_days: 0,
    ...overrides,
  };
}

beforeEach(() => {
  mocks.selectRows.mockReset();
  mocks.prospectByHost.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the chase rule: 2 requests on 1 UTC day is not chased, 2 on 2 days is", () => {
  it("counts both requests but does not chase two on one UTC day", () => {
    const demand = summariseUnservedEvents(TWO_ON_ONE_DAY).get("single.example");
    expect(demand).toEqual({
      requests: 2,
      distinct_utc_days: 1,
      last_seen: "2026-12-20T23:00:00.000Z",
    });
    expect(meetsChaseRule(demand!)).toBe(false);
    expect(chaseConditions(demand!).map((condition) => condition.met)).toEqual([true, false]);
    expect(unservedSentence(demand!)).toBe("2 requests on 1 UTC day · below the chase threshold");
  });

  it("chases two requests on two distinct UTC days", () => {
    const demand = summariseUnservedEvents(TWO_ON_TWO_DAYS).get("split.example");
    expect(demand).toEqual({
      requests: 2,
      distinct_utc_days: 2,
      last_seen: "2026-12-21T00:30:00.000Z",
    });
    expect(meetsChaseRule(demand!)).toBe(true);
    expect(chaseConditions(demand!).map((condition) => condition.met)).toEqual([true, true]);
    expect(unservedSentence(demand!)).toBe("2 requests on 2 UTC days · meets the chase rule");
  });

  it("renders one request as '1 request · below the chase threshold', never 0", () => {
    const demand = summariseUnservedEvents(ONE_REQUEST).get("one.example");
    expect(demand).toEqual({
      requests: 1,
      distinct_utc_days: 1,
      last_seen: "2026-12-20T10:00:00.000Z",
    });
    expect(unservedSentence(demand!)).toBe("1 request · below the chase threshold");
  });
});

describe("the join reads events where decision='unserved' in 14 days, excluding our own sources", () => {
  it("builds the PostgREST window and source exclusion", async () => {
    mocks.selectRows.mockResolvedValue(TWO_ON_TWO_DAYS);
    const read = await readUnservedDemand(["split.example"], new Date("2026-12-21T12:00:00.000Z"));
    const [, query] = mocks.selectRows.mock.calls[0] as [string, string];
    expect(query).toContain("decision=eq.unserved");
    expect(query).toContain(`source=not.in.(${UNSERVED_SOURCE_EXCLUSIONS.join(",")})`);
    expect(query).toContain("ts=gte.2026-12-07T12%3A00%3A00.000Z");
    expect(query).toContain("ts=lte.2026-12-21T12%3A00%3A00.000Z");
    expect(query).toContain('demand_host=in.("split.example")');
    expect(read.ok).toBe(true);
    expect(read.byHost.get("split.example")?.requests).toBe(2);
    expect(read.byHost.get("split.example")?.distinct_utc_days).toBe(2);
  });

  it("treats an unreadable events response as unknown, not zero", async () => {
    mocks.selectRows.mockResolvedValue(null);
    const read = await readUnservedDemand(["split.example"], new Date("2026-12-21T12:00:00.000Z"));
    expect(read.ok).toBe(false);
    expect(read.byHost.size).toBe(0);
  });

  it("attaches requests and last_seen to the list rows and sorts by requests", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T12:00:00.000Z"));
    mocks.selectRows
      .mockResolvedValueOnce([prospectRow("single.example", 1), prospectRow("split.example", 2)])
      .mockResolvedValueOnce([...TWO_ON_ONE_DAY, ...TWO_ON_TWO_DAYS]);

    const page = await queryProspects({ sort: "requests", pageSize: 10 });

    expect(mocks.selectRows.mock.calls[0]?.[1]).toContain("select=");
    expect(page.rows.map((row) => row.host)).toEqual(["single.example", "split.example"]);
    expect(page.rows[0]).toMatchObject({
      requests: 2,
      distinct_utc_days: 1,
      last_seen: "2026-12-20T23:00:00.000Z",
    });
    expect(page.rows[1]).toMatchObject({
      requests: 2,
      distinct_utc_days: 2,
      last_seen: "2026-12-21T00:30:00.000Z",
    });
  });
});

describe("the detail card prints the chase rule and which condition the host meets", () => {
  it("renders the rule, the exclusion, and the one-request sentence without a zero", async () => {
    mocks.prospectByHost.mockResolvedValue(
      prospectRow("one.example", 1, {
        requests: 1,
        distinct_utc_days: 1,
        last_seen: "2026-12-20T10:00:00.000Z",
      }),
    );

    const html = renderToStaticMarkup(
      await ProspectDetailPage({ params: Promise.resolve({ host: "one.example" }) }),
    );

    expect(html).toContain(CHASE_RULE_TEXT);
    expect(html).toContain("requests, not callers");
    expect(html).toContain("1 request · below the chase threshold");
    expect(html).not.toContain("0 requests");
    expect(html).toContain('data-chase-condition="requests" data-met="false"');
    expect(html).toContain('data-chase-condition="days" data-met="false"');
  });

  it("says when both conditions are met", async () => {
    mocks.prospectByHost.mockResolvedValue(
      prospectRow("split.example", 1, {
        requests: 2,
        distinct_utc_days: 2,
        last_seen: "2026-12-21T00:30:00.000Z",
      }),
    );

    const html = renderToStaticMarkup(
      await ProspectDetailPage({ params: Promise.resolve({ host: "split.example" }) }),
    );

    expect(html).toContain("2 requests on 2 UTC days · meets the chase rule");
    expect(html).toContain('data-chase-condition="requests" data-met="true"');
    expect(html).toContain('data-chase-condition="days" data-met="true"');
  });

  it("does not print a zero count when the events read failed", async () => {
    mocks.prospectByHost.mockResolvedValue(
      prospectRow("unread.example", 1, {
        requests: null,
        distinct_utc_days: null,
        last_seen: null,
      }),
    );

    const html = renderToStaticMarkup(
      await ProspectDetailPage({ params: Promise.resolve({ host: "unread.example" }) }),
    );

    expect(html).toContain("data-unserved-unreadable");
    expect(html).not.toContain("below the chase threshold");
  });
});
