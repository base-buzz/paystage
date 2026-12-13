import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Both modules are server-only; the unit tests import them directly, with the client guard dissolved — the same
// seam `tests/pageview.test.ts` uses for the one other `events` writer in this app.
vi.mock("server-only", () => ({}));

import {
  CONVERSION_METRICS,
  CONVERSION_PROPERTIES,
  recordConversion,
  readConversionCounts,
  summariseConversions,
  validateConversion,
} from "@/lib/property-conversions";
import { PROPERTIES } from "@/lib/properties-query";
import { POST, GET } from "@/app/api/property/conversion/route";

const ENV = { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" };
const TOKEN = "conversion-test-token";

const BASE = {
  property: "paystage.xyz",
  metric: "installs" as const,
  value: 3,
  at: "2026-12-12T00:00:00Z",
  evidence: "npm downloads for @paystage/preflight, api.npmjs.org, read 2026-12-12",
};

/** A fetch that records what was sent and answers with one canned Response. */
function fetchSpy(response: Response = new Response(null, { status: 201 })) {
  const mock = vi.fn(async () => response);
  return { mock, fetchImpl: mock as unknown as typeof fetch };
}

beforeEach(() => {
  process.env.PROPERTY_CONVERSION_TOKEN = TOKEN;
  process.env.NEXT_PUBLIC_SUPABASE_URL = ENV.NEXT_PUBLIC_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = ENV.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.PROPERTY_CONVERSION_TOKEN;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

describe("the allowed vocabulary is read from the published lists", () => {
  it("accepts exactly the three metrics the plan names", () => {
    expect(CONVERSION_METRICS).toEqual(["installs", "external_citations", "passes_used"]);
  });

  it("accepts exactly the seven published properties, not a guess", () => {
    expect(CONVERSION_PROPERTIES).toEqual(PROPERTIES.map((property) => property.domain));
    expect(CONVERSION_PROPERTIES).toHaveLength(7);
  });
});

describe("recordConversion", () => {
  it.each(CONVERSION_METRICS.map((metric) => [metric] as const))(
    "writes exactly one events row for %s",
    async (metric) => {
      const { mock, fetchImpl } = fetchSpy();

      const result = await recordConversion({ ...BASE, metric }, ENV, fetchImpl);

      expect(result.ok).toBe(true);
      expect(mock).toHaveBeenCalledTimes(1);
      const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("https://example.supabase.co/rest/v1/events");
      expect(init.method).toBe("POST");
      const row = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(row.property).toBe("paystage.xyz");
      expect(row.metric).toBe(metric);
      expect(row.value).toBe(3);
      expect(row.evidence).toBe(BASE.evidence);
      expect(row.ts).toBe("2026-12-12T00:00:00.000Z");
      expect(row.source).toBe("our-probe");
      expect(row.network).toBe("none");
    },
  );

  it("refuses a metric that is not one of the three, and writes nothing", async () => {
    const { mock, fetchImpl } = fetchSpy();

    const result = await recordConversion({ ...BASE, metric: "pageviews" }, ENV, fetchImpl);

    expect(result).toMatchObject({ ok: false, reason: "unknown_metric" });
    expect((result as { detail: string }).detail).toBe("metric must be one of: installs, external_citations, passes_used");
    expect(mock).not.toHaveBeenCalled();
  });

  it("refuses an unknown property instead of defaulting it to paystage.xyz", async () => {
    const { mock, fetchImpl } = fetchSpy();

    const result = await recordConversion({ ...BASE, property: "example.com" }, ENV, fetchImpl);

    expect(result).toMatchObject({ ok: false, reason: "unknown_property" });
    expect((result as { detail: string }).detail).toBe(
      "property must be one of the seven published properties: paystage.xyz, 402board.com, vouchguard.app, intel402.xyz, the402pump.fun, mint402.xyz, sift402.com",
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it("refuses a missing property instead of guessing one", async () => {
    const { mock, fetchImpl } = fetchSpy();

    const result = await recordConversion({ ...BASE, property: undefined }, ENV, fetchImpl);

    expect(result).toMatchObject({ ok: false, reason: "unknown_property" });
    expect(mock).not.toHaveBeenCalled();
  });

  it("refuses a conversion with no evidence, and writes nothing", async () => {
    const { mock, fetchImpl } = fetchSpy();

    const result = await recordConversion({ ...BASE, evidence: "   " }, ENV, fetchImpl);

    expect(result).toMatchObject({ ok: false, reason: "missing_evidence" });
    expect((result as { detail: string }).detail).toBe(
      "evidence is required: a conversion row with no evidence is an unlabelled number",
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it("refuses a non-integer or zero value", async () => {
    for (const value of [0, -1, 1.5, Number.NaN, "3"]) {
      const { mock, fetchImpl } = fetchSpy();
      const result = await recordConversion({ ...BASE, value }, ENV, fetchImpl);
      expect(result).toMatchObject({ ok: false, reason: "invalid_value" });
      expect(mock).not.toHaveBeenCalled();
    }
  });

  it("refuses an unparseable timestamp", async () => {
    const { mock, fetchImpl } = fetchSpy();
    const result = await recordConversion({ ...BASE, at: "yesterday" }, ENV, fetchImpl);
    expect(result).toMatchObject({ ok: false, reason: "invalid_at" });
    expect(mock).not.toHaveBeenCalled();
  });

  it("refuses rather than dropping the property column when the table lacks it", async () => {
    const missing = new Response(
      `{"code":"PGRST204","details":null,"hint":null,"message":"Could not find the 'property' column of 'events' in the schema cache"}`,
      { status: 400 },
    );
    const { mock, fetchImpl } = fetchSpy(missing);

    const result = await recordConversion(BASE, ENV, fetchImpl);

    expect(result).toMatchObject({ ok: false, reason: "events_missing_column" });
    expect((result as { detail: string }).detail).toContain("the events table has no 'property' column");
    expect((result as { detail: string }).detail).toContain("Nothing was written.");
    // One attempt, no retry without the property: a conversion row that lost its property is not a row.
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("says the deployment is not configured instead of writing nowhere", async () => {
    const { mock, fetchImpl } = fetchSpy();
    const result = await recordConversion(BASE, {}, fetchImpl);
    expect(result).toMatchObject({ ok: false, reason: "not_configured" });
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("validateConversion", () => {
  it("normalises a timestamp to ISO and trims evidence", () => {
    const result = validateConversion({ ...BASE, at: "2026-12-12T13:00:00+13:00", evidence: "  citation  " });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.conversion.at).toBe("2026-12-12T00:00:00.000Z");
    expect(result.conversion.evidence).toBe("citation");
  });
});

describe("summariseConversions / readConversionCounts", () => {
  it("counts rows and sums values per property and metric, ignoring unusable rows", () => {
    const counts = summariseConversions([
      { property: "paystage.xyz", metric: "installs", value: 2 },
      { property: "paystage.xyz", metric: "installs", value: 3 },
      { property: "vouchguard.app", metric: "passes_used", value: 1 },
      { property: "unknown.example", metric: "installs", value: 9 },
      { property: "paystage.xyz", metric: "clicks", value: 9 },
    ]);
    expect(counts).toEqual([
      { property: "paystage.xyz", metric: "installs", rows: 2, total: 5 },
      { property: "vouchguard.app", metric: "passes_used", rows: 1, total: 1 },
    ]);
  });

  it("reads a window and reports truncation rather than hiding it", async () => {
    const rows = [
      { property: "402board.com", metric: "external_citations", value: 1 },
      { property: "the402pump.fun", metric: "installs", value: 1 },
    ];
    const mock = vi.fn(async () => new Response(JSON.stringify(rows), { status: 200 }));
    const result = await readConversionCounts(
      { from: "2026-12-01T00:00:00Z", to: "2026-12-13T00:00:00Z" },
      ENV,
      mock as unknown as typeof fetch,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows).toBe(2);
    expect(result.truncated).toBe(false);
    expect(result.counts).toHaveLength(2);
  });

  it("names a missing property column instead of returning an empty count", async () => {
    const mock = vi.fn(
      async () =>
        new Response(`{"message":"Could not find the 'property' column of 'events' in the schema cache"}`, {
          status: 400,
        }),
    );
    const result = await readConversionCounts(
      { from: "2026-12-01T00:00:00Z", to: "2026-12-13T00:00:00Z" },
      ENV,
      mock as unknown as typeof fetch,
    );
    expect(result).toMatchObject({ ok: false, reason: "events_missing_column" });
  });
});

function post(body: unknown, token: string | null = TOKEN): Request {
  return new Request("https://paystage.xyz/api/property/conversion", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

describe("POST /api/property/conversion", () => {
  it("records once and answers 201", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post(BASE));

    expect(response.status).toBe(201);
    const body = (await response.json()) as { ok: boolean; recorded: { metric: string } };
    expect(body).toMatchObject({ ok: true, recorded: { metric: "installs" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns a disallowed metric with its named reason, never 200", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post({ ...BASE, metric: "pageviews" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      ok: false,
      error: "unknown_metric",
      detail: "metric must be one of: installs, external_citations, passes_used",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns an unknown property with its named reason, never a defaulted paystage.xyz", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post({ ...BASE, property: "example.com" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "unknown_property" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns missing evidence as a named 400", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post({ ...BASE, evidence: "" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "missing_evidence" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 events_missing_column when the table cannot take the row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(`{"message":"Could not find the 'property' column of 'events' in the schema cache"}`, {
            status: 400,
          }),
      ),
    );

    const response = await POST(post(BASE));

    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: string; detail: string };
    expect(body.error).toBe("events_missing_column");
    expect(body.detail).toContain("'property' column");
  });

  it("refuses an unauthenticated write before touching the store", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post(BASE, null));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ ok: false, error: "unauthorized" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses every write when the token is unset rather than falling open", async () => {
    delete process.env.PROPERTY_CONVERSION_TOKEN;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(post(BASE, null));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ok: false, error: "not_configured" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON without writing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await POST(
      new Request("https://paystage.xyz/api/property/conversion", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
        body: "{",
      }),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "invalid_json" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/property/conversion", () => {
  it("returns per-property counts for a window", async () => {
    const rows = [{ property: "vouchguard.app", metric: "passes_used", value: 2 }];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rows), { status: 200 })));

    const response = await GET(
      new Request(
        "https://paystage.xyz/api/property/conversion?from=2026-12-01T00:00:00Z&to=2026-12-13T00:00:00Z",
        { headers: { Authorization: `Bearer ${TOKEN}` } },
      ),
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { counts: unknown[]; rows: number };
    expect(body.rows).toBe(1);
    expect(body.counts).toEqual([{ property: "vouchguard.app", metric: "passes_used", rows: 1, total: 2 }]);
  });

  it("refuses a missing window", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(
      new Request("https://paystage.xyz/api/property/conversion", {
        headers: { Authorization: `Bearer ${TOKEN}` },
      }),
    );
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is gated by the same token", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await GET(
      new Request("https://paystage.xyz/api/property/conversion?from=2026-12-01T00:00:00Z&to=2026-12-13T00:00:00Z"),
    );
    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
