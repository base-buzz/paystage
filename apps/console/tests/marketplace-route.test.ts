import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import MarketPage from "@/app/board-site/market/page";
import { GET as marketJson } from "@/app/board-site/market.json/route";
import { POST as legacySubmit } from "@/app/api/board/submit/route";
import { POST as marketList } from "@/app/api/market/list/route";
import { USDC_BASE, CUSTODY_STATEMENT, WHO_TAKES_THE_MONEY, type MarketListing } from "@/lib/marketplace";

/**
 * The HTTP edge of the marketplace (#1172): a seller submits a host, the gate decides, and only a
 * passing resource is written to the marketplace table and served by /market and /market.json.
 *
 * The database writes are mocked at the `@/lib/supabase` boundary; the probe fetch is a stub that
 * answers the resource and the three discovery files, so the route's validation, gate verdict,
 * status code and stored row are all exercised without Supabase or the network.
 */
const { upsertRowMock, selectRowsStrictMock } = vi.hoisted(() => ({
  upsertRowMock: vi.fn(),
  selectRowsStrictMock: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  upsertRow: upsertRowMock,
  selectRowsStrict: selectRowsStrictMock,
}));

const PAYEE = "0x7a3f0c2d9b4e1a6f8c5d2e0b9a4c7f1d3e6b8a20";
const RESOURCE = "https://seller.example/paid";

function headerFor(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc)).toString("base64");
}

const challengeDoc = {
  x402Version: 2,
  accepts: [{ scheme: "exact", network: "eip155:8453", asset: USDC_BASE, amount: "2500", payTo: PAYEE }],
};

function installFetch(options: { resourceStatus?: number; challenge?: boolean } = {}) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url === RESOURCE || url === "https://seller.example/") {
      if (options.resourceStatus !== undefined && options.resourceStatus !== 402) {
        return new Response("ok", { status: options.resourceStatus });
      }
      if (options.challenge === false) {
        return new Response("<html>pay me</html>", { status: 402 });
      }
      return new Response(JSON.stringify(challengeDoc), {
        status: 402,
        headers: { "content-type": "application/json", "payment-required": headerFor(challengeDoc) },
      });
    }
    if (url === "https://seller.example/openapi.json") {
      return new Response(JSON.stringify({ openapi: "3.1.0", "x-price": "0.0025", "x-pay-to": PAYEE }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://seller.example/.well-known/x402") {
      return new Response(JSON.stringify({ x402Version: 2, resources: [{ accepts: challengeDoc.accepts }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === "https://seller.example/llms.txt") {
      return new Response("Price: $0.0025 per call.\n", { status: 200, headers: { "content-type": "text/plain" } });
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return {
    calls,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

afterEach(() => {
  upsertRowMock.mockReset();
  selectRowsStrictMock.mockReset();
  vi.unstubAllEnvs();
});

describe("POST /api/market/list — a seller submits a host and only a passing resource is listed", () => {
  it("includes a passing submitted resource in the directory row and answers 201", async () => {
    upsertRowMock.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ host: row.host }));
    const fetchStub = installFetch();
    try {
      const res = await marketList(
        new Request("https://402board.com/api/market/list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ host: "seller.example" }),
        }),
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as {
        listed: boolean;
        host: string;
        listing: MarketListing;
        discovery: unknown[];
        gate: { ok: boolean };
      };
      expect(body.listed).toBe(true);
      expect(body.host).toBe("seller.example");
      expect(body.gate.ok).toBe(true);
      expect(body.listing.payee).toBe(PAYEE);
      expect(body.listing.priceUsd).toBe("0.0025");
      expect(body.listing.custody.takesCustody).toBe(false);
      expect(body.listing.custody.whoTakesTheMoney).toBe(WHO_TAKES_THE_MONEY);
      expect(body.discovery).toHaveLength(3);

      const listingWrites = upsertRowMock.mock.calls.filter(([table]) => table === "marketplace_listings");
      expect(listingWrites).toHaveLength(1);
      expect(listingWrites[0]![1]).toMatchObject({
        host: "seller.example",
        listed: true,
        payee: PAYEE,
        price_atomic: "2500",
        price_usd: "0.0025",
        network: "eip155:8453",
      });
      expect((listingWrites[0]![1] as { discovery: unknown[] }).discovery).toHaveLength(3);
      // The probe ran once for the submitted host root and once per discovery file.
      expect(fetchStub.calls.filter((url) => url === "https://seller.example/")).toHaveLength(1);
    } finally {
      fetchStub.restore();
    }
  });

  it("refuses a 200 and writes no listing — and unlists a previously listed host", async () => {
    upsertRowMock.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ host: row.host }));
    const fetchStub = installFetch({ resourceStatus: 200 });
    try {
      const res = await marketList(
        new Request("https://402board.com/api/market/list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: RESOURCE }),
        }),
      );
      expect(res.status).toBe(422);
      const body = (await res.json()) as { listed: boolean; reason: string; gate: { ok: boolean } };
      expect(body.listed).toBe(false);
      expect(body.gate.ok).toBe(false);
      expect(body.reason).toMatch(/HTTP 200/);

      const listingWrites = upsertRowMock.mock.calls.filter(([table]) => table === "marketplace_listings");
      expect(listingWrites).toHaveLength(1);
      expect((listingWrites[0]![1] as { listed: boolean }).listed).toBe(false);
      expect((listingWrites[0]![1] as { reason: string }).reason).toMatch(/HTTP 200/);
    } finally {
      fetchStub.restore();
    }
  });

  it("refuses a 402 whose payee is a token contract", async () => {
    upsertRowMock.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ host: row.host }));
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url !== RESOURCE) return new Response("not found", { status: 404 });
      const bad = { ...challengeDoc, accepts: [{ ...challengeDoc.accepts[0], payTo: USDC_BASE }] };
      return new Response(JSON.stringify(bad), {
        status: 402,
        headers: { "content-type": "application/json", "payment-required": headerFor(bad) },
      });
    }) as typeof fetch;
    try {
      const res = await marketList(
        new Request("https://402board.com/api/market/list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: RESOURCE }),
        }),
      );
      expect(res.status).toBe(422);
      const body = (await res.json()) as { listed: boolean; reason: string };
      expect(body.listed).toBe(false);
      expect(body.reason).toMatch(/token contract/i);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("refuses an unsafe or missing host before fetching anything", async () => {
    const fetchStub = installFetch();
    try {
      for (const payload of [{}, { host: "http://seller.example" }, { host: "localhost" }, { host: "192.168.1.5" }]) {
        const res = await marketList(
          new Request("https://402board.com/api/market/list", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          }),
        );
        expect(res.status).toBe(400);
        const body = (await res.json()) as { ok: boolean; listed: boolean; reason: string };
        expect(body.ok).toBe(false);
        expect(body.listed).toBe(false);
      }
      expect(fetchStub.calls).toEqual([]);
      expect(upsertRowMock).not.toHaveBeenCalled();
    } finally {
      fetchStub.restore();
    }
  });

  it("does not claim a listing when the directory write fails", async () => {
    upsertRowMock.mockImplementation(async (table: string, row: Record<string, unknown>) =>
      table === "marketplace_listings" ? null : { host: row.host },
    );
    const fetchStub = installFetch();
    try {
      const res = await marketList(
        new Request("https://402board.com/api/market/list", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: RESOURCE }),
        }),
      );
      expect(res.status).toBe(503);
      const body = (await res.json()) as { listed: boolean; gate: { ok: boolean }; reason: string };
      expect(body.listed).toBe(false);
      expect(body.gate.ok).toBe(true);
      expect(body.reason).toMatch(/could not store/i);
    } finally {
      fetchStub.restore();
    }
  });
});

describe("the legacy /api/board/submit still probes and now reports the listing verdict", () => {
  it("answers 200 with the probe label and listed=true for a passing resource", async () => {
    upsertRowMock.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ host: row.host }));
    const fetchStub = installFetch();
    try {
      const res = await legacySubmit(
        new Request("https://402board.com/api/board/submit", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url: RESOURCE }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; listed: boolean; outcome: string; payTo: string };
      expect(body.ok).toBe(true);
      expect(body.listed).toBe(true);
      expect(body.outcome).toBe("challenged");
      expect(body.payTo).toBe(PAYEE);
    } finally {
      fetchStub.restore();
    }
  });
});

describe("/market and /market.json serve the directory with fixtures enabled", () => {
  it("the page carries the listing meaning, custody statement and each fixture listing", async () => {
    vi.stubEnv("MARKETPLACE_FIXTURES", "1");
    const element = await MarketPage();
    const html = renderToStaticMarkup(element).replace(/&#x27;/g, "'");
    expect(html).toContain("Marketplace directory");
    expect(html).toContain(CUSTODY_STATEMENT);
    expect(html).toContain("Who takes the money");
    expect(html).toContain("data.example.test");
    expect(html).toContain("$0.0025 USDC / request");
    expect(html).toContain("fixture mode");
    expect(html).toContain("/market.json");
  });

  it("the JSON endpoint serves the same listings with the custody statement and how-to-call", async () => {
    vi.stubEnv("MARKETPLACE_FIXTURES", "1");
    const res = await marketJson();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      schema: string;
      count: number;
      custody: { takesCustody: boolean; whoTakesTheMoney: string; statement: string };
      howToCall: string;
      listings: MarketListing[];
    };
    expect(body.schema).toBe("402board-marketplace/v1");
    expect(body.count).toBe(2);
    expect(body.custody.takesCustody).toBe(false);
    expect(body.custody.whoTakesTheMoney).toBe(WHO_TAKES_THE_MONEY);
    expect(body.custody.statement).toBe(CUSTODY_STATEMENT);
    expect(body.howToCall).toMatch(/seller's own payee/i);
    expect(body.listings.map((listing) => listing.host)).toEqual(["data.example.test", "meters.example.test"]);
  });

  it("the JSON endpoint answers 503 rather than an empty directory when the store is unreadable", async () => {
    vi.unstubAllEnvs();
    selectRowsStrictMock.mockResolvedValue({ ok: false, reason: "not_configured" });
    const res = await marketJson();
    expect(res.status).toBe(503);
    const body = (await res.json()) as { ok: boolean; error: string; reason: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("marketplace_unavailable");
    expect(body.reason).toBe("not_configured");
  });
});
