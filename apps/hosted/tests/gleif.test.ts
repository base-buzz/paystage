import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.js";
import { createGleifResolver, GLEIF_LICENCE_STATEMENT, normaliseLegalName } from "../src/gleif/client.js";

/**
 * The GLEIF resolver's four required outcomes — found, not found, ambiguous, upstream unavailable —
 * plus the cache and the reporting-exception case.
 *
 * **No test in this file touches api.gleif.org.** Every upstream byte comes from a fixture captured
 * from GLEIF's own responses on 2026-12-05 (search pages and one ultimate-parent record), trimmed to
 * the fields the route reads. The fake fetch below is the only transport, so a test that would have
 * gone to the network fails on an unexpected URL instead.
 */

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(fileURLToPath(new URL(`./fixtures/gleif/${name}`, import.meta.url)), "utf8"),
  ) as Record<string, unknown>;
}

const GITHUB_SEARCH = fixture("search-github.json");
const PARENT = fixture("parent-microsoft.json");
const APPLE_SEARCH = fixture("search-apple.json");
const NONE_SEARCH = fixture("search-none.json");
const MICROSOFT_EXCEPTION = fixture("search-microsoft-exception.json");

const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"ab".repeat(32)}`;
const PAYER = "0x00000000000000000000000000000000000000A1";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

function ok(body: unknown) {
  return { ok: true, status: 200, json: async () => body };
}

type Call = { url: string };

/**
 * A fixture transport. It answers the three search fixtures by the name in the query string and the
 * one parent record by path, and throws on anything else so no test can silently reach the network.
 */
function fakeGleifFetch(behaviour: "normal" | "throw" | "hang" = "normal") {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: { signal: AbortSignal }) => {
    calls.push({ url });
    if (behaviour === "throw") throw new Error("connect ECONNREFUSED 127.0.0.1:443");
    if (behaviour === "hang") {
      return await new Promise<never>((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/ultimate-parent")) return ok(PARENT);
    const name = parsed.searchParams.get("filter[entity.legalName]");
    if (name === "GitHub, Inc.") return ok(GITHUB_SEARCH);
    if (name === "Apple") return ok(APPLE_SEARCH);
    if (name === "No Such Entity Zzzq") return ok(NONE_SEARCH);
    if (name === "Microsoft Corporation") return ok(MICROSOFT_EXCEPTION);
    throw new Error(`unexpected GLEIF URL in test: ${url}`);
  });
  return { fetch: fn, calls };
}

function mockFacilitatorClient(paid: boolean) {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn().mockResolvedValue(paid ? { isValid: true, payer: PAYER } : { isValid: false }),
    settle: vi.fn().mockResolvedValue({
      success: true,
      transaction: TX_HASH,
      network: "eip155:84532",
      payer: PAYER,
    }),
  };
}

type App = ReturnType<typeof createApp>;

async function signedHeaderFor(app: App, path: string): Promise<string> {
  const challenge = await app.request(path, { method: "GET" });
  expect(challenge.status).toBe(402);
  const raw = challenge.headers.get("payment-required");
  expect(raw).toBeTruthy();
  const decoded = JSON.parse(Buffer.from(raw as string, "base64").toString("utf8")) as {
    accepts: unknown[];
  };
  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: decoded.accepts[0],
      payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
    }),
  ).toString("base64");
}

function appWith(transport: ReturnType<typeof fakeGleifFetch>, paid: boolean, env = {}) {
  return createApp(
    { ...baseEnv, ...env },
    {
      protect: true,
      facilitatorClient: mockFacilitatorClient(paid) as never,
      gleifFetch: transport.fetch as never,
    },
  );
}

describe("normaliseLegalName", () => {
  it("treats punctuation, case and whitespace as equal, and does not strip legal forms", () => {
    expect(normaliseLegalName("Apple Inc.")).toBe("APPLE INC");
    expect(normaliseLegalName("  APPLE   INC ")).toBe("APPLE INC");
    expect(normaliseLegalName("AT&T Inc.")).toBe("AT AND T INC");
    // `Ltd` → `Limited` would be a guess about the register, so it is deliberately not equal.
    expect(normaliseLegalName("Example Ltd")).not.toBe(normaliseLegalName("Example Limited"));
  });
});

describe("GET /v1/gleif/entity", () => {
  it("challenges at $0.05 and returns the resolved record when paid", async () => {
    const transport = fakeGleifFetch();
    const app = appWith(transport, true);
    const path = "/v1/gleif/entity?name=GitHub%2C%20Inc.";

    const challenge = await app.request(path, { method: "GET" });
    expect(challenge.status).toBe(402);
    const decoded = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: Array<{ amount: string; network: string; payTo: string }> };
    expect(decoded.accepts[0]?.amount).toBe("50000"); // 6-decimal USDC: exactly $0.05
    expect(decoded.accepts[0]?.network).toBe("eip155:84532");

    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "GET", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown> & {
      source: { licence: string; licenceStatement: string; readAt: string; fuzzyMatchingCaveat: { statement: string } };
      ultimateParent: { lei: string; legalName: string; jurisdiction: string } | null;
      access: { paid: boolean; price_atomic: string };
    };
    expect(body.lei).toBe("6354003LMZZAKOPXLX69");
    expect(body.legalName).toBe("GITHUB INC");
    expect(body.jurisdiction).toBe("US-DE"); // GLEIF reports the subdivision for US entities
    expect(body.registrationStatus).toBe("ISSUED");
    expect(body.ultimateParent).toEqual({
      lei: "INR2EJN1ERAN0W5ZP974",
      legalName: "MICROSOFT CORPORATION",
      jurisdiction: "US-WA",
    });
    expect(body.ultimateParentStatus).toBe("resolved");
    // The 402 probe above already warmed the cache; the paid call reads no upstream bytes.
    expect(body.cached).toBe(true);
    // The CC0 attribution is in the body, with the sentence and the read date — not a footer nobody serves.
    expect(body.source.licence).toBe("CC0 1.0");
    expect(body.source.licenceStatement).toBe(GLEIF_LICENCE_STATEMENT);
    expect(body.source.readAt).toBe("2026-12-05");
    expect(body.source.fuzzyMatchingCaveat.statement).toContain("does not guarantee");
    expect(body.access.paid).toBe(true);
    expect(body.access.price_atomic).toBe("50000");
    // Exactly two upstream reads: the name search and the ultimate-parent record.
    expect(transport.calls).toHaveLength(2);
  });

  it("carries a provenance block sourced from the resolution, never from the response clock", async () => {
    const transport = fakeGleifFetch();
    // A fixed read time: the resolver stamps `fetchedAt` from its own clock seam, so the assertion
    // below proves the block copies that value rather than reading the clock while building the body.
    const readAt = "2026-12-05T13:00:00.000Z";
    const app = createApp(
      { ...baseEnv },
      {
        protect: true,
        facilitatorClient: mockFacilitatorClient(true) as never,
        gleifFetch: transport.fetch as never,
        gleifNow: () => Date.parse(readAt),
      },
    );
    const path = "/v1/gleif/entity?name=GitHub%2C%20Inc.";
    const header = await signedHeaderFor(app, path);
    const before = Date.now();
    const res = await app.request(path, { method: "GET", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      provenance?: { source?: unknown; version?: unknown; readAt?: unknown };
    };
    const provenance = body.provenance;
    expect(provenance).toBeTruthy();
    expect(typeof provenance?.source).toBe("string");
    expect((provenance?.source as string).length).toBeGreaterThan(0);
    // The source is a URL, and the version is GLEIF's own Golden Copy publish date from the fixture.
    expect(provenance?.source).toMatch(/^https:\/\/api\.gleif\.org\//);
    expect(provenance?.version).toBe("2026-12-05T00:00:00Z");
    // The read date is the resolution's, not the response's.
    expect(provenance?.readAt).toBe(readAt);
    const parsed = Date.parse(provenance?.readAt as string);
    expect(Number.isNaN(parsed)).toBe(false);
    expect(parsed).toBeLessThanOrEqual(Date.now());
    expect(parsed).toBeLessThanOrEqual(before);
  });

  it("returns not_found with the query echoed, costs nothing and invents no LEI", async () => {
    const transport = fakeGleifFetch();
    const app = appWith(transport, false);
    const res = await app.request("/v1/gleif/entity?name=No%20Such%20Entity%20Zzzq", { method: "GET" });

    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown> & { query: string; source: unknown };
    expect(body.error).toBe("not_found");
    expect(body.query).toBe("No Such Entity Zzzq");
    expect(body.lei).toBeUndefined();
    expect(body.source).toBeTruthy();
    expect(body.is_retriable).toBe(false);
    // A refusal still carries the block; its version is null because no dataset record was read.
    const refused = body as unknown as { provenance?: { source?: unknown; version?: unknown; readAt?: unknown } };
    expect(refused.provenance?.source).toBe("https://api.gleif.org/api/v1/lei-records");
    expect(refused.provenance?.version).toBeNull();
    expect(refused.provenance?.readAt).toBe(body.fetchedAt);
    // Only the search ran; the route never asks for a parent when there is no record.
    expect(transport.calls).toHaveLength(1);
  });

  it("returns candidates on an ambiguous name and never picks one", async () => {
    const transport = fakeGleifFetch();
    const app = appWith(transport, false);
    const res = await app.request("/v1/gleif/entity?name=Apple", { method: "GET" });

    expect(res.status).toBe(409);
    const body = (await res.json()) as Record<string, unknown> & {
      query: string;
      candidates: Array<{ lei: string; legalName: string }>;
      candidate_count: number;
      more_candidates: boolean;
    };
    expect(body.error).toBe("ambiguous");
    expect(body.query).toBe("Apple");
    expect(body.lei).toBeUndefined(); // no silent pick
    expect(body.candidates.length).toBe(5);
    expect(body.candidates[0]?.lei).toBe("969500WVQ16LAMI5J506");
    expect(body.candidates[0]?.legalName).toBe("APPLE TREE");
    expect(body.candidate_count).toBe(382);
    expect(body.more_candidates).toBe(true);
    expect(transport.calls).toHaveLength(1);
  });

  it("returns upstream_unavailable when GLEIF is unreachable, with no LEI and no charge", async () => {
    const transport = fakeGleifFetch("throw");
    const app = appWith(transport, false);
    const res = await app.request("/v1/gleif/entity?name=GitHub%2C%20Inc.", { method: "GET" });

    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown> & { detail: string };
    expect(body.error).toBe("upstream_unavailable");
    expect(body.is_retriable).toBe(true);
    expect(body.retry_after_seconds).toBe(30);
    expect(body.lei).toBeUndefined();
    expect(body.detail).toContain("ECONNREFUSED");
  });

  it("times out instead of waiting on GLEIF, and says so", async () => {
    const transport = fakeGleifFetch("hang");
    const app = appWith(transport, false, { GLEIF_TIMEOUT_MS: "25" });
    const res = await app.request("/v1/gleif/entity?name=GitHub%2C%20Inc.", { method: "GET" });

    expect(res.status).toBe(503);
    const body = (await res.json()) as Record<string, unknown> & { detail: string };
    expect(body.error).toBe("upstream_unavailable");
    expect(body.detail).toContain("25 ms");
    expect(transport.calls.length).toBeGreaterThanOrEqual(1);
  });

  it("caches a resolved name: the second paid call reads no upstream bytes", async () => {
    const transport = fakeGleifFetch();
    const app = appWith(transport, true);
    const path = "/v1/gleif/entity?name=GitHub%2C%20Inc.";

    // Each unpaid probe is a resolution too, and it warms the cache before any money moves.
    const firstHeader = await signedHeaderFor(app, path);
    const first = await app.request(path, { method: "GET", headers: { "payment-signature": firstHeader } });
    expect(first.status).toBe(200);
    expect(((await first.json()) as { cached: boolean }).cached).toBe(true);
    expect(transport.calls).toHaveLength(2);

    const secondHeader = await signedHeaderFor(app, path);
    const second = await app.request(path, { method: "GET", headers: { "payment-signature": secondHeader } });
    expect(second.status).toBe(200);
    expect(((await second.json()) as { cached: boolean }).cached).toBe(true);
    expect(transport.calls).toHaveLength(2); // unchanged: no second search, no second parent read
  });

  it("reports a GLEIF reporting exception as a named reason, not as an invented parent", async () => {
    const transport = fakeGleifFetch();
    const app = appWith(transport, true);
    const path = "/v1/gleif/entity?name=Microsoft%20Corporation";

    const header = await signedHeaderFor(app, path);
    const res = await app.request(path, { method: "GET", headers: { "payment-signature": header } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown> & {
      ultimateParent: unknown;
      ultimateParentStatus: string;
      ultimateParentReportingException: { url: string } | null;
    };
    expect(body.lei).toBe("INR2EJN1ERAN0W5ZP974");
    expect(body.ultimateParent).toBeNull();
    expect(body.ultimateParentStatus).toBe("reporting_exception");
    expect(body.ultimateParentReportingException?.url).toContain("ultimate-parent-reporting-exception");
    // No parent call: a reporting exception is read from the relationship, not guessed.
    expect(transport.calls).toHaveLength(1);
  });
});


describe("GLEIF resolver cache", () => {
  it("serves a hit without upstream bytes and expires it after the positive TTL", async () => {
    let clock = Date.parse("2026-12-05T00:00:00.000Z");
    const transport = fakeGleifFetch();
    const resolver = createGleifResolver({
      fetch: transport.fetch as never,
      now: () => clock,
    });

    const miss = await resolver.resolve("GitHub, Inc.");
    expect(miss.kind).toBe("found");
    expect(miss.cached).toBe(false);
    expect(transport.calls).toHaveLength(2);

    const hit = await resolver.resolve("github, inc");
    expect(hit.kind).toBe("found");
    expect(hit.cached).toBe(true);
    expect(transport.calls).toHaveLength(2);

    clock += 24 * 60 * 60 * 1000 + 1;
    const expired = await resolver.resolve("GitHub, Inc.");
    expect(expired.kind).toBe("found");
    expect(expired.cached).toBe(false);
    expect(transport.calls).toHaveLength(4);
  });

  it("deduplicates concurrent identical lookups into one upstream search", async () => {
    const base = fakeGleifFetch();
    let calls = 0;
    const slow = vi.fn(async (url: string, init: { signal: AbortSignal }) => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return base.fetch(url, init);
    });
    const resolver = createGleifResolver({ fetch: slow as never });

    const [a, b] = await Promise.all([resolver.resolve("GitHub, Inc."), resolver.resolve("GitHub, Inc.")]);
    expect(a.kind).toBe("found");
    expect(b.kind).toBe("found");
    expect(calls).toBe(2); // one search + one parent read, shared by both callers
  });
});
