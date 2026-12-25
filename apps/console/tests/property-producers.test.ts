import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { syncExternalCitations, syncNpmInstalls } from "@/lib/property-producers";
import type { Citation } from "@/lib/citations";
import { CONVERSION_DECISION, CONVERSION_SOURCE } from "@/lib/property-conversions";
import { POST } from "@/app/api/property-sync/route";

/**
 * #1099 — the two conversion producers that write `installs` and `external_citations`.
 *
 * Each test drives the real producer against a mocked fetch that keeps the `events` table in memory: a GET returns
 * the conversion rows already written, and a POST appends the row the writer sent. That makes the two done-when
 * assertions checkable together: one changed producer call writes exactly one `events` row, and a second run with
 * no change writes none.
 */

const ENV = { url: "https://example.supabase.co", key: "test-service-key" };
const NPM_PREFIX = "https://api.npmjs.org/downloads/point/last-day/";

interface PostedRow {
  source: string;
  tool: string;
  decision: string;
  referrer: string;
  amount_usdc: number;
  ts: string;
  request_id: string;
}

function makeStore() {
  const rows: Array<Record<string, unknown>> = [];
  const posts: PostedRow[] = [];
  const npm = new Map<string, { downloads: number; end: string }>();

  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith(NPM_PREFIX)) {
      const pkg = decodeURIComponent(url.slice(NPM_PREFIX.length));
      const payload = npm.get(pkg);
      if (!payload) return new Response("not found", { status: 404 });
      return new Response(JSON.stringify({ package: pkg, downloads: payload.downloads, end: payload.end }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    if (url.includes("/rest/v1/events")) {
      const method = init?.method ?? "GET";
      if (method === "POST") {
        const row = JSON.parse(String(init?.body)) as PostedRow;
        posts.push(row);
        rows.unshift({
          referrer: row.referrer,
          amount_usdc: String(row.amount_usdc),
          tool: row.tool,
          request_id: row.request_id,
          ts: row.ts,
        });
        return new Response(null, { status: 201 });
      }
      const parsed = new URL(url);
      const toolParam = parsed.searchParams.get("tool") ?? "";
      const metric = toolParam.startsWith("eq.") ? toolParam.slice(3) : "";
      return new Response(JSON.stringify(rows.filter((row) => row.tool === metric)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    throw new Error(`unexpected fetch ${url}`);
  });

  return { fetchImpl, posts, rows, npm };
}

describe("the npm installs producer", () => {
  it("writes exactly one events row per property with a new day, with the run id as evidence", async () => {
    const store = makeStore();
    store.npm.set("@paystage/mcp", { downloads: 30, end: "2026-12-23" });
    store.npm.set("@paystage/preflight", { downloads: 12, end: "2026-12-23" });

    const result = await syncNpmInstalls({
      runId: "gha-1234-1",
      env: ENV,
      fetchImpl: store.fetchImpl,
      packages: [
        { package: "@paystage/mcp", property: "paystage.xyz" },
        { package: "@paystage/preflight", property: "paystage.xyz" },
      ],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.written).toEqual([
      { property: "paystage.xyz", metric: "installs", value: 42, evidence: "gha-1234-1" },
    ]);
    expect(store.posts).toHaveLength(1);
    expect(store.posts[0]).toMatchObject({
      source: CONVERSION_SOURCE,
      tool: "installs",
      decision: CONVERSION_DECISION,
      referrer: "paystage.xyz",
      amount_usdc: 42,
      ts: "2026-12-23T23:59:59.999Z",
      request_id: "gha-1234-1",
    });
  });

  it("writes nothing on a run with no change (the same day is already recorded)", async () => {
    const store = makeStore();
    store.npm.set("@paystage/mcp", { downloads: 30, end: "2026-12-23" });
    const packages = [{ package: "@paystage/mcp", property: "paystage.xyz" }];

    const first = await syncNpmInstalls({ runId: "gha-1234-1", env: ENV, fetchImpl: store.fetchImpl, packages });
    expect(first.ok).toBe(true);
    expect(store.posts).toHaveLength(1);

    const second = await syncNpmInstalls({ runId: "gha-1234-2", env: ENV, fetchImpl: store.fetchImpl, packages });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.written).toEqual([]);
    expect(second.skipped.join("\n")).toMatch(/already recorded/);
    expect(store.posts).toHaveLength(1);
  });

  it("a changed day writes one new row; an old day is not re-counted as new", async () => {
    const store = makeStore();
    const packages = [{ package: "@paystage/mcp", property: "paystage.xyz" }];
    store.npm.set("@paystage/mcp", { downloads: 30, end: "2026-12-23" });
    await syncNpmInstalls({ runId: "run-1", env: ENV, fetchImpl: store.fetchImpl, packages });

    store.npm.set("@paystage/mcp", { downloads: 31, end: "2026-12-24" });
    const next = await syncNpmInstalls({ runId: "run-2", env: ENV, fetchImpl: store.fetchImpl, packages });
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.written).toHaveLength(1);
    expect(store.posts).toHaveLength(2);
    expect(store.posts[1]).toMatchObject({ amount_usdc: 31, request_id: "run-2" });
  });

  it("refuses when npm cannot answer, and writes nothing", async () => {
    const store = makeStore(); // no npm fixture -> 404
    const result = await syncNpmInstalls({
      runId: "run-1",
      env: ENV,
      fetchImpl: store.fetchImpl,
      packages: [{ package: "@paystage/mcp", property: "paystage.xyz" }],
    });
    expect(result).toMatchObject({ ok: false, reason: "read_failed" });
    expect(store.posts).toHaveLength(0);
  });
});

const citation: Citation = {
  citingUrl: "https://example.org/x402-notes",
  dateRead: "2026-12-14",
  quote: "402board is the only public scoreboard that links every ranked seller to its settlement.",
  pointsAt: "/",
};

describe("the citations ledger producer", () => {
  it("writes exactly one events row per new citation, with the citing URL as evidence", async () => {
    const store = makeStore();

    const result = await syncExternalCitations({
      runId: "run-1",
      citations: [citation],
      today: "2026-12-24",
      env: ENV,
      fetchImpl: store.fetchImpl,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.written).toEqual([
      { property: "402board.com", metric: "external_citations", value: 1, evidence: citation.citingUrl },
    ]);
    expect(store.posts).toHaveLength(1);
    expect(store.posts[0]).toMatchObject({
      source: CONVERSION_SOURCE,
      tool: "external_citations",
      decision: CONVERSION_DECISION,
      referrer: "402board.com",
      amount_usdc: 1,
      ts: "2026-12-14T00:00:00.000Z",
      request_id: citation.citingUrl,
    });
  });

  it("writes nothing on a run with no new citation (same ledger re-read)", async () => {
    const store = makeStore();
    const options = { citations: [citation], today: "2026-12-24", env: ENV, fetchImpl: store.fetchImpl };

    await syncExternalCitations({ runId: "run-1", ...options });
    expect(store.posts).toHaveLength(1);

    const second = await syncExternalCitations({ runId: "run-2", ...options });
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.written).toEqual([]);
    expect(second.skipped.join("\n")).toMatch(/already recorded/);
    expect(store.posts).toHaveLength(1);
  });

  it("writes only the newly added citation when the ledger grows", async () => {
    const store = makeStore();
    const secondCitation: Citation = {
      citingUrl: "https://research.example.com/agent-payments",
      dateRead: "2026-12-13",
      quote: "The seller card on 402board shows the join gap without pretending it has been closed.",
      pointsAt: "/seller/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    };
    await syncExternalCitations({
      runId: "run-1",
      citations: [citation],
      today: "2026-12-24",
      env: ENV,
      fetchImpl: store.fetchImpl,
    });

    const result = await syncExternalCitations({
      runId: "run-2",
      citations: [citation, secondCitation],
      today: "2026-12-24",
      env: ENV,
      fetchImpl: store.fetchImpl,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.written).toEqual([
      { property: "402board.com", metric: "external_citations", value: 1, evidence: secondCitation.citingUrl },
    ]);
    expect(store.posts).toHaveLength(2);
    expect(store.posts[1].request_id).toBe(secondCitation.citingUrl);
  });

  it("refuses an invalid ledger whole and writes nothing", async () => {
    const store = makeStore();
    const result = await syncExternalCitations({
      runId: "run-1",
      citations: [{ ...citation, citingUrl: "https://402board.com/method" }],
      today: "2026-12-24",
      env: ENV,
      fetchImpl: store.fetchImpl,
    });
    expect(result).toMatchObject({ ok: false, reason: "invalid_ledger" });
    expect(store.posts).toHaveLength(0);
  });
});

describe("POST /api/property-sync", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("fails closed without a configured token, and refuses a wrong token before any read", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      vi.stubEnv("PROPERTY_CONVERSION_TOKEN", "");
      const unconfigured = await POST(
        new Request("https://paystage.xyz/api/property-sync", {
          method: "POST",
          headers: { authorization: "Bearer anything", "content-type": "application/json" },
          body: JSON.stringify({ action: "installs", runId: "run-1" }),
        }),
      );
      expect(unconfigured.status).toBe(503);
      expect(await unconfigured.text()).toContain("PROPERTY_CONVERSION_TOKEN");

      vi.stubEnv("PROPERTY_CONVERSION_TOKEN", "the-token");
      const wrong = await POST(
        new Request("https://paystage.xyz/api/property-sync", {
          method: "POST",
          headers: { authorization: "Bearer not-the-token", "content-type": "application/json" },
          body: JSON.stringify({ action: "installs", runId: "run-1" }),
        }),
      );
      expect(wrong.status).toBe(401);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("runs the named producer with the configured token", async () => {
    const store = makeStore();
    vi.stubGlobal("fetch", store.fetchImpl);
    vi.stubEnv("PROPERTY_CONVERSION_TOKEN", "the-token");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", ENV.url);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", ENV.key);
    try {
      const res = await POST(
        new Request("https://paystage.xyz/api/property-sync", {
          method: "POST",
          headers: { authorization: "Bearer the-token", "content-type": "application/json" },
          body: JSON.stringify({ action: "citations", runId: "run-route" }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; written: unknown[] };
      expect(body.ok).toBe(true);
      // The committed ledger is empty today, so the route proves the auth + dispatch path writes nothing rather
      // than inventing a citation; the producer tests above prove one citation writes one row.
      expect(body.written).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
