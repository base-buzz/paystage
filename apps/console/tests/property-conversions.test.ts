import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildConversionRow,
  CONVERSION_DECISION,
  CONVERSION_SOURCE,
  readConversionCounts,
  recordConversion,
} from "@/lib/property-conversions";
import { GET, POST } from "@/app/api/property/conversion/route";

/**
 * #1008 — the three conversion counters that had no writer.
 *
 * The two refusals are the point of the row: an unknown metric must not be coerced into a known one, and a missing
 * property must never become `paystage.xyz`. The write is asserted at the row level, because the row shape is the
 * contract with `public.events`, and the windowed read is asserted against a mocked store the same way the existing
 * console tests mock PostgREST (`pageview.test.ts`).
 */

const ENV = { url: "https://example.supabase.co", key: "test-service-key" };
const AT = "2026-12-12T09:30:00.000Z";
const NOW = new Date("2026-12-12T12:00:00.000Z");

function validInput() {
  return {
    property: "paystage.xyz",
    metric: "installs" as const,
    value: 1,
    at: AT,
    evidence: "npm-weekly:2026-12-12",
  };
}

describe("recordConversion refusals", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("refuses an unknown metric instead of coercing it, and writes nothing", async () => {
    for (const metric of ["clicks", "install", "PASSES_USED", "", null, undefined]) {
      const result = await recordConversion({ ...validInput(), metric }, ENV, fetchMock);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("unknown_metric");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a missing or blank property instead of defaulting it to paystage.xyz", async () => {
    for (const property of [undefined, null, "", "   ", 42, {}]) {
      const result = await recordConversion({ ...validInput(), property }, ENV, fetchMock);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe("missing_property");
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // The row builder cannot manufacture a default either: there is no fallback value in the code to trip.
    const built = buildConversionRow({ ...validInput(), property: "" });
    expect(built.ok).toBe(false);
  });
});

describe("recordConversion write", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
  });

  it("writes exactly one events row with the property and metric dimensions", async () => {
    const result = await recordConversion(validInput(), ENV, fetchMock);

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://example.supabase.co/rest/v1/events");
    expect(init.method).toBe("POST");

    const row = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(row).toMatchObject({
      source: CONVERSION_SOURCE,
      tool: "installs",
      decision: CONVERSION_DECISION,
      network: "none",
      referrer: "paystage.xyz",
      amount_usdc: 1,
      ts: AT,
      request_id: "npm-weekly:2026-12-12",
    });
    // `events` has no generic value column; the numeric slot is the only one, so the row must not carry money.
    expect(row).not.toHaveProperty("value");
    expect(row).not.toHaveProperty("property");
  });

  it("records each of the three named metrics", async () => {
    for (const metric of ["installs", "external_citations", "passes_used"] as const) {
      fetchMock.mockClear();
      const result = await recordConversion({ ...validInput(), metric }, ENV, fetchMock);
      expect(result.ok).toBe(true);
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect((JSON.parse(String(init.body)) as { tool: string }).tool).toBe(metric);
    }
  });

  it("refuses without a configured store, and does not call the network", async () => {
    const result = await recordConversion(validInput(), { url: "", key: "" }, fetchMock);
    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns a refusal rather than throwing when the network fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const result = await recordConversion(validInput(), ENV, fetchMock);
    expect(result).toMatchObject({ ok: false, reason: "unreachable" });
  });
});

describe("readConversionCounts", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
  });

  it("counts rows per property for the day and week windows", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response(
          JSON.stringify([
            { referrer: "paystage.xyz", amount_usdc: 1 },
            { referrer: "paystage.xyz", amount_usdc: 1 },
            { referrer: "402board.com", amount_usdc: 1 },
            { referrer: null, amount_usdc: 1 },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );

    const week = await readConversionCounts({ window: "week", now: NOW, env: ENV, fetchImpl: fetchMock });
    expect(week.ok).toBe(true);
    if (!week.ok) return;
    expect(week.window).toBe("week");
    expect(week.since).toBe(new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1_000).toISOString());
    expect(week.until).toBe(NOW.toISOString());
    expect(week.counts).toEqual([
      { property: "402board.com", count: 1, value: 1 },
      { property: "paystage.xyz", count: 2, value: 2 },
    ]);

    fetchMock.mockClear();
    const day = await readConversionCounts({ window: "day", now: NOW, env: ENV, fetchImpl: fetchMock });
    expect(day.ok).toBe(true);
    if (!day.ok) return;
    expect(day.since).toBe(new Date(NOW.getTime() - 24 * 60 * 60 * 1_000).toISOString());

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("decision=eq.conversion");
    expect(url).toContain(`ts=gte.${encodeURIComponent(day.since)}`);
    expect(url).toContain("select=referrer,amount_usdc");
  });

  it("returns an empty list for a window with no conversions, not zero rows invented for properties", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    const result = await readConversionCounts({ window: "day", now: NOW, env: ENV, fetchImpl: fetchMock });
    expect(result).toMatchObject({ ok: true, counts: [] });
  });

  it("names a refused read instead of reporting zero conversions", async () => {
    fetchMock.mockResolvedValue(new Response("forbidden", { status: 403 }));
    const result = await readConversionCounts({ window: "week", now: NOW, env: ENV, fetchImpl: fetchMock });
    expect(result).toMatchObject({ ok: false, reason: "forbidden" });
  });
});

describe("/api/property/conversion", () => {
  it("refuses both methods without the operator session, and writes nothing", async () => {
    const previous = process.env.SIFT_OPERATOR_ADDRESSES;
    delete process.env.SIFT_OPERATOR_ADDRESSES;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const get = await GET(new Request("https://paystage.xyz/api/property/conversion?window=week"));
      expect(get.status).toBe(401);

      const post = await POST(
        new Request("https://paystage.xyz/api/property/conversion", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(validInput()),
        }),
      );
      expect(post.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      if (previous === undefined) delete process.env.SIFT_OPERATOR_ADDRESSES;
      else process.env.SIFT_OPERATOR_ADDRESSES = previous;
    }
  });
});
