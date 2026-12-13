import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Both producer modules and the writer are server-only; the unit tests import them directly, with the client guard
// dissolved — the same seam `tests/property-conversions.test.ts` uses.
vi.mock("server-only", () => ({}));

import { syncExternalCitations, syncNpmInstalls, fetchInstallReads } from "@/lib/property-producers";
import { readCitationLedger } from "@/lib/citations";

const ENV = { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-key" };
const DAY_END = "2026-12-12T23:59:59.999Z";

type Post = { url: string; body: Record<string, unknown> };

/** A fetch that routes npm reads, PostgREST reads and event writes, and records every write. */
function fakeFetch(options: {
  npm?: Record<string, { downloads: number; end: string }>;
  history?: unknown[];
  postStatus?: number;
}): { fetchImpl: typeof fetch; posts: Post[] } {
  const posts: Post[] = [];
  const fetchImpl = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.startsWith("https://api.npmjs.org/")) {
      const pkg = decodeURIComponent(url.split("/").pop() ?? "");
      const row = options.npm?.[pkg];
      if (row === undefined) return new Response("not found", { status: 404 });
      return Response.json({ downloads: row.downloads, start: row.end, end: row.end, package: pkg });
    }

    if (url.includes("/rest/v1/events")) {
      if (method === "POST") {
        posts.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(null, { status: options.postStatus ?? 201 });
      }
      return Response.json(options.history ?? []);
    }

    return new Response("unexpected request", { status: 500 });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, posts };
}

beforeEach(() => {
  process.env.PROPERTY_CONVERSION_TOKEN = "producer-test-token";
  process.env.NEXT_PUBLIC_SUPABASE_URL = ENV.NEXT_PUBLIC_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = ENV.SUPABASE_SERVICE_ROLE_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.PROPERTY_CONVERSION_TOKEN;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

const PACKAGES = [
  { package: "@paystage/mcp", property: "paystage.xyz" },
  { package: "@paystage/preflight", property: "paystage.xyz" },
] as const;

const NPM = {
  "@paystage/mcp": { downloads: 4, end: "2026-12-12" },
  "@paystage/preflight": { downloads: 6, end: "2026-12-12" },
};

describe("the installs producer", () => {
  it("writes exactly one events row for one changed property, with the run id as evidence", async () => {
    const { fetchImpl, posts } = fakeFetch({ npm: NPM });

    const result = await syncNpmInstalls({ runId: "run-1099", env: ENV, fetchImpl, packages: PACKAGES });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.written).toHaveLength(1);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe("https://example.supabase.co/rest/v1/events");
    expect(posts[0]!.body).toMatchObject({
      source: "our-probe",
      tool: "conversion",
      decision: "conversion",
      property: "paystage.xyz",
      metric: "installs",
      value: 10,
      evidence: "run-1099",
      ts: DAY_END,
    });
    expect(result.written[0]).toEqual({ property: "paystage.xyz", metric: "installs", value: 10, evidence: "run-1099" });
  });

  it("writes nothing when the day's total equals the last recorded value", async () => {
    const history = [
      { property: "paystage.xyz", metric: "installs", value: 10, evidence: "run-prev", ts: DAY_END },
    ];
    const { fetchImpl, posts } = fakeFetch({ npm: NPM, history });

    const result = await syncNpmInstalls({ runId: "run-1099", env: ENV, fetchImpl, packages: PACKAGES });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(posts).toHaveLength(0);
    expect(result.written).toHaveLength(0);
    expect(result.skipped.join(" ")).toContain("unchanged since the last recorded value (10)");
  });

  it("writes nothing when the registry reports no installs, because zero is not a conversion", async () => {
    const { fetchImpl, posts } = fakeFetch({
      npm: { "@paystage/mcp": { downloads: 0, end: "2026-12-12" }, "@paystage/preflight": { downloads: 0, end: "2026-12-12" } },
    });

    const result = await syncNpmInstalls({ runId: "run-1099", env: ENV, fetchImpl, packages: PACKAGES });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(posts).toHaveLength(0);
    expect(result.skipped.join(" ")).toContain("no installs for the day");
  });

  it("refuses to invent a count when the registry does not answer for a package", async () => {
    const { fetchImpl, posts } = fakeFetch({ npm: { "@paystage/mcp": { downloads: 4, end: "2026-12-12" } } });

    const result = await syncNpmInstalls({ runId: "run-1099", env: ENV, fetchImpl, packages: PACKAGES });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("read_failed");
    expect(result.detail).toContain("@paystage/preflight");
    expect(posts).toHaveLength(0);
  });

  it("reads each package separately and refuses a payload without an integer count", async () => {
    const { fetchImpl } = fakeFetch({ npm: { "@paystage/mcp": { downloads: 4, end: "2026-12-12" } } });
    const payload = { downloads: "4", end: "2026-12-12" };
    const bad = (async () => Response.json(payload)) as unknown as typeof fetch;
    const reads = await fetchInstallReads(bad, [{ package: "@paystage/mcp", property: "paystage.xyz" }]);
    expect(reads.ok).toBe(false);

    const good = await fetchInstallReads(fetchImpl, [{ package: "@paystage/mcp", property: "paystage.xyz" }]);
    expect(good.ok).toBe(true);
    if (!good.ok) return;
    expect(good.reads[0]).toEqual({
      package: "@paystage/mcp",
      property: "paystage.xyz",
      downloads: 4,
      at: DAY_END,
    });
  });
});

const ONE_CITATION = {
  citations: [
    {
      property: "402board.com",
      url: "https://example.com/x402-board",
      readAt: "2026-12-12",
      quote: "402board is the only index that states its join gap.",
    },
  ],
};

describe("the citations ledger", () => {
  it("ships a readable ledger, and an empty one is a fact rather than an error", () => {
    const ledger = readCitationLedger();
    expect(ledger.problems).toEqual([]);
    expect(ledger.citations).toEqual([]);
  });
});

describe("the external-citations producer", () => {
  it("writes exactly one events row for one new citation, with the citing URL as evidence", async () => {
    const { fetchImpl, posts } = fakeFetch({ history: [] });

    const result = await syncExternalCitations({ runId: "run-1099", ledger: ONE_CITATION, env: ENV, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.written).toHaveLength(1);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.body).toMatchObject({
      property: "402board.com",
      metric: "external_citations",
      value: 1,
      evidence: "https://example.com/x402-board",
      ts: "2026-12-12T00:00:00.000Z",
    });
    expect(result.written[0]).toEqual({
      property: "402board.com",
      metric: "external_citations",
      value: 1,
      evidence: "https://example.com/x402-board",
    });
  });

  it("writes nothing on a re-run whose citing URLs are already recorded", async () => {
    const history = [
      {
        property: "402board.com",
        metric: "external_citations",
        value: 1,
        evidence: "https://example.com/x402-board",
        ts: DAY_END,
      },
    ];
    const { fetchImpl, posts } = fakeFetch({ history });

    const result = await syncExternalCitations({ runId: "run-1099", ledger: ONE_CITATION, env: ENV, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(posts).toHaveLength(0);
    expect(result.skipped.join(" ")).toContain("already recorded");
  });

  it("writes one row per new citation and nothing for a malformed entry", async () => {
    const ledger = {
      citations: [
        ...ONE_CITATION.citations,
        { property: "paystage.xyz", url: "https://other.example/review", readAt: "2026-12-11", quote: "a real sentence" },
        { property: "paystage.xyz", url: "http://insecure.example/", readAt: "2026-12-11", quote: "not https" },
      ],
    };
    const { fetchImpl, posts } = fakeFetch({ history: [] });

    const result = await syncExternalCitations({ runId: "run-1099", ledger, env: ENV, fetchImpl });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(posts).toHaveLength(2);
    expect(posts.map((post) => post.body.evidence)).toEqual([
      "https://example.com/x402-board",
      "https://other.example/review",
    ]);
    expect(result.errors.join(" ")).toContain("url must be an https URL");
  });

  it("does not write when the events read refuses: an empty history must not read as no citations", async () => {
    const { fetchImpl, posts } = fakeFetch({ history: [] });
    const refusal = new Response(JSON.stringify({ message: "Could not find the 'evidence' column" }), { status: 400 });
    const fetchImplWithBadRead = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/rest/v1/events") && (init?.method ?? "GET") === "GET") return refusal;
      return (fetchImpl as unknown as (input: unknown, init?: RequestInit) => Promise<Response>)(input, init);
    }) as unknown as typeof fetch;

    const result = await syncExternalCitations({ runId: "run-1099", ledger: ONE_CITATION, env: ENV, fetchImpl: fetchImplWithBadRead });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe("events_missing_column");
    expect(posts).toHaveLength(0);
  });
});
