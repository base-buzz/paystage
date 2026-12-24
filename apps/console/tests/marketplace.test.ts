import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MarketplaceListings } from "@/components/board-site/MarketplaceListings";
import fixtures from "../src/lib/marketplace.fixtures.json";
import {
  CUSTODY_STATEMENT,
  LISTING_MEANING,
  MARKETPLACE_FILES,
  MARKETPLACE_PREFERRED_NETWORK,
  USDC_BASE,
  ZERO_ADDRESS,
  atomicToUsdc,
  custodyFor,
  ensureDiscoveryFiles,
  formatListingPrice,
  gateChallenge,
  isResolvableListing,
  marketplacePayload,
  normalizeSubmitInput,
  parseAmount,
  parseChallenge,
  readDiscoveryFindings,
  resolvePayee,
  type MarketListing,
} from "../src/lib/marketplace";
import { inspectMarketSeller } from "../src/lib/marketplace-probe";

/**
 * The marketplace listing gate (#1172).
 *
 * The assertions read the encoded `PAYMENT-REQUIRED` header with the parser a client uses, so they
 * test what a seller actually sends. The refusal cases are the product: a malformed address, a
 * token contract posing as a payee, a 200 page and a 402 with no price must never reach the
 * directory.
 */
const PAYEE = "0x7a3f0c2d9b4e1a6f8c5d2e0b9a4c7f1d3e6b8a20";
const PAYEE_2 = "0x9b2d5f1a4c8e3b7d0a6f2c9e5b1d4f8a3c7e2b60";
const RESOURCE = "https://seller.example/paid";

function headerFor(doc: unknown): string {
  return Buffer.from(JSON.stringify(doc)).toString("base64");
}

function challengeResponse(accepts: unknown[], status = 402): Response {
  return new Response(JSON.stringify({ x402Version: 2, accepts }), {
    status,
    headers: { "content-type": "application/json", "payment-required": headerFor({ x402Version: 2, accepts }) },
  });
}

function stubFetch(routes: Record<string, () => Response>, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const handler = routes[url];
    if (!handler) return new Response("not found", { status: 404 });
    return handler();
  }) as typeof fetch;
}

function goodRoutes(accepts: unknown[] = [{ scheme: "exact", network: "eip155:8453", asset: USDC_BASE, amount: "2500", payTo: PAYEE }]) {
  return {
    [RESOURCE]: () => challengeResponse(accepts),
    "https://seller.example/openapi.json": () =>
      new Response(
        JSON.stringify({
          openapi: "3.1.0",
          info: { title: "Seller data" },
          "x-price": "0.0025",
          "x-pay-to": PAYEE,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    "https://seller.example/.well-known/x402": () =>
      new Response(
        JSON.stringify({
          x402Version: 2,
          resources: [{ accepts: [{ payTo: PAYEE, amount: "2500", network: "eip155:8453", asset: USDC_BASE }] }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    "https://seller.example/llms.txt": () =>
      new Response("# Seller notes\nPrice: $0.0025 per call. Paid to 0x7a3f0c2d9b4e1a6f8c5d2e0b9a4c7f1d3e6b8a20.\n", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
  };
}

describe("a payee resolves only when it is a real seller address", () => {
  it("lower-cases a valid 20-byte address", () => {
    const resolved = resolvePayee(PAYEE.toUpperCase().replace("0X", "0x"));
    expect(resolved.ok).toBe(true);
    expect(resolved.address).toBe(PAYEE);
  });

  it("refuses a malformed address", () => {
    const refused = resolvePayee("0xabc");
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/resolvable/i);
  });

  it("refuses the zero address", () => {
    expect(resolvePayee(ZERO_ADDRESS).ok).toBe(false);
    expect(resolvePayee(ZERO_ADDRESS).reason).toMatch(/zero/i);
  });

  it("refuses a token contract posing as a payee", () => {
    const refused = resolvePayee(USDC_BASE);
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/token contract/i);
  });
});

describe("amounts are read as atomic USDC without float rounding", () => {
  it("converts atomic strings to exact decimal strings", () => {
    expect(parseAmount("2000")).toEqual({ atomic: "2000", usdc: "0.002" });
    expect(parseAmount("10000")).toEqual({ atomic: "10000", usdc: "0.01" });
    expect(parseAmount("1")).toEqual({ atomic: "1", usdc: "0.000001" });
    expect(atomicToUsdc(1_000_000n)).toBe("1");
  });

  it("accepts a decimal string as dollars, not as atomic dust", () => {
    expect(parseAmount("0.0025")).toEqual({ atomic: "2500", usdc: "0.0025" });
  });

  it("refuses zero, negative, non-finite and over-precise amounts", () => {
    for (const raw of ["0", 0, "-5", -1, "abc", "", null, undefined, Number.NaN, "0.0000001"]) {
      expect(parseAmount(raw), JSON.stringify(raw)).toBeNull();
    }
  });
});

describe("the listing is gated on a live 402 with a resolvable payee", () => {
  it("accepts a readable 402, preferring Base mainnet when several accepts entries exist", () => {
    const body = JSON.stringify({
      x402Version: 2,
      accepts: [
        { scheme: "exact", network: "eip155:84532", asset: USDC_BASE, amount: "1000", payTo: PAYEE_2 },
        { scheme: "exact", network: MARKETPLACE_PREFERRED_NETWORK, asset: USDC_BASE, amount: "2500", payTo: PAYEE },
      ],
    });
    const parsed = parseChallenge(402, null, body);
    const gate = gateChallenge(parsed, 402);
    expect(gate.ok).toBe(true);
    expect(gate.candidate?.network).toBe(MARKETPLACE_PREFERRED_NETWORK);
    expect(gate.candidate?.payee.address).toBe(PAYEE);
    expect(gate.candidate?.priceUsdc).toBe("0.0025");
  });

  it("refuses a 200 even when its body looks like a challenge", () => {
    const body = JSON.stringify({ accepts: [{ payTo: PAYEE, amount: "2500", network: "eip155:8453" }] });
    const parsed = parseChallenge(200, null, body);
    const gate = gateChallenge(parsed, 200);
    expect(gate.ok).toBe(false);
    expect(gate.reason).toMatch(/HTTP 200/);
  });

  it("refuses a 402 with no readable challenge", () => {
    const parsed = parseChallenge(402, null, "<html>pay me</html>");
    const gate = gateChallenge(parsed, 402);
    expect(gate.ok).toBe(false);
    expect(gate.reason).toMatch(/readable x402 challenge/i);
  });

  it("refuses a challenge with no payee, a malformed payee or a token contract payee", () => {
    for (const [accept, pattern] of [
      [{ scheme: "exact", network: "eip155:8453", amount: "2500" }, /no payee/i],
      [{ scheme: "exact", network: "eip155:8453", amount: "2500", payTo: "0xabc" }, /resolvable/i],
      [{ scheme: "exact", network: "eip155:8453", amount: "2500", payTo: USDC_BASE }, /token contract/i],
    ] as const) {
      const parsed = parseChallenge(402, headerFor({ accepts: [accept] }), JSON.stringify({ accepts: [accept] }));
      const gate = gateChallenge(parsed, 402);
      expect(gate.ok, JSON.stringify(accept)).toBe(false);
      expect(gate.reason, JSON.stringify(accept)).toMatch(pattern);
    }
  });

  it("refuses a challenge with a zero or missing price or no network", () => {
    for (const [accept, pattern] of [
      [{ scheme: "exact", network: "eip155:8453", amount: "0", payTo: PAYEE }, /positive price/i],
      [{ scheme: "exact", network: "eip155:8453", payTo: PAYEE }, /positive price/i],
      [{ scheme: "exact", network: "", amount: "2500", payTo: PAYEE }, /network/i],
    ] as const) {
      const parsed = parseChallenge(402, headerFor({ accepts: [accept] }), JSON.stringify({ accepts: [accept] }));
      const gate = gateChallenge(parsed, 402);
      expect(gate.ok, JSON.stringify(accept)).toBe(false);
      expect(gate.reason, JSON.stringify(accept)).toMatch(pattern);
    }
  });

  it("builds a listing with its price, discovery files and who takes the money", async () => {
    const calls: string[] = [];
    const probe = await inspectMarketSeller(RESOURCE, stubFetch(goodRoutes(), calls));
    expect(probe.outcome).toBe("challenged");
    expect(probe.gate.ok).toBe(true);
    expect(probe.listing).not.toBeNull();
    const listing = probe.listing as MarketListing;
    expect(listing.payee).toBe(PAYEE);
    expect(listing.priceAtomic).toBe("2500");
    expect(listing.priceUsd).toBe("0.0025");
    expect(listing.network).toBe("eip155:8453");
    expect(listing.custody.takesCustody).toBe(false);
    expect(listing.custody.whoTakesTheMoney).toBe("the seller's own payee");
    expect(listing.custody.recipient).toBe(PAYEE);
    expect(listing.custody.statement).toBe(CUSTODY_STATEMENT);
    expect(listing.discovery.map((file) => file.label)).toEqual(MARKETPLACE_FILES.map((file) => file.label));
    expect(listing.discovery.every((file) => file.published)).toBe(true);
    expect(listing.discovery.find((file) => file.id === "openapi")?.statesPrice).toBe(true);
    expect(listing.discovery.find((file) => file.id === "openapi")?.statesPayee).toBe(PAYEE);
    expect(isResolvableListing(listing)).toBe(true);
    // One resource read + three discovery reads, no payment and no second resource fetch.
    expect(calls.filter((url) => url === RESOURCE)).toHaveLength(1);
    expect(calls).toHaveLength(4);
  });

  it("does not touch discovery files when the gate refuses", async () => {
    const calls: string[] = [];
    const routes = {
      [RESOURCE]: () => new Response("ok", { status: 200 }),
    };
    const probe = await inspectMarketSeller(RESOURCE, stubFetch(routes, calls));
    expect(probe.outcome).toBe("no-challenge");
    expect(probe.gate.ok).toBe(false);
    expect(probe.listing).toBeNull();
    expect(probe.discovery).toEqual([]);
    expect(calls).toEqual([RESOURCE]);
  });

  it("refuses an unreachable host honestly, without a listing", async () => {
    const probe = await inspectMarketSeller(
      RESOURCE,
      (async () => {
        throw new Error("ENOTFOUND");
      }) as typeof fetch,
    );
    expect(probe.outcome).toBe("unreachable");
    expect(probe.gate.ok).toBe(false);
    expect(probe.gate.reason).toMatch(/did not answer/i);
    expect(probe.listing).toBeNull();
  });
});

describe("discovery files report price and payee, never counting a token contract as a payee", () => {
  it("reads a price and a real payee from an OpenAPI document", () => {
    const findings = readDiscoveryFindings(
      JSON.stringify({ openapi: "3.1.0", "x-price": "0.01", servers: [{ url: "https://s.example" }], "x-pay-to": PAYEE }),
      "application/json",
    );
    expect(findings.statesPrice).toBe(true);
    expect(findings.statesPayee).toBe(PAYEE);
  });

  it("does not count USDC as a payee", () => {
    const findings = readDiscoveryFindings(
      JSON.stringify({ accepts: [{ asset: USDC_BASE, amount: "2500", payTo: USDC_BASE }] }),
      "application/json",
    );
    expect(findings.statesPrice).toBe(true);
    expect(findings.statesPayee).toBeNull();
  });

  it("reads prose prices and payees from llms.txt, and refuses HTML", () => {
    const prose = readDiscoveryFindings("Price: $0.02 per call. Pay 0x9b2d5f1a4c8e3b7d0a6f2c9e5b1d4f8a3c7e2b60.", "text/plain");
    expect(prose.statesPrice).toBe(true);
    expect(prose.statesPayee).toBe(PAYEE_2);
    const brokenJson = readDiscoveryFindings('<html>not json</html>', "application/json");
    expect(brokenJson.statesPrice).toBe(false);
    expect(brokenJson.statesPayee).toBeNull();
  });

  it("records a missing file as not published, with its status and all three paths present", () => {
    const files = ensureDiscoveryFiles("https://seller.example", [
      { id: "openapi", published: false, status: 404 },
    ]);
    expect(files).toHaveLength(3);
    expect(files.find((file) => file.id === "openapi")?.published).toBe(false);
    expect(files.find((file) => file.id === "openapi")?.status).toBe(404);
    expect(files.find((file) => file.id === "llms")?.label).toBe("/llms.txt");
  });
});

describe("submission input accepts a host or a URL and rejects unsafe shapes", () => {
  it("normalises a bare host to https", () => {
    const input = normalizeSubmitInput({ host: "api.example.com" });
    expect(input).toEqual({ ok: true, url: "https://api.example.com/", host: "api.example.com" });
  });

  it("accepts a full paid resource URL", () => {
    const input = normalizeSubmitInput({ url: "https://api.example.com/paid" });
    expect(input).toEqual({ ok: true, url: "https://api.example.com/paid", host: "api.example.com" });
  });

  it("refuses http, localhost, private addresses and missing input", () => {
    for (const body of [
      { url: "http://api.example.com/paid" },
      { host: "localhost" },
      { host: "192.168.1.5" },
      { url: "https://user:pass@api.example.com/paid" },
      {},
      null,
    ]) {
      expect(normalizeSubmitInput(body).ok, JSON.stringify(body)).toBe(false);
    }
  });
});

describe("the directory view and JSON state who takes the money and show the discovery files", () => {
  const listings = fixtures as unknown as MarketListing[];

  it("every fixture is a resolvable listing", () => {
    expect(listings).toHaveLength(2);
    for (const listing of listings) expect(isResolvableListing(listing)).toBe(true);
  });

  it("renders price, payee, custody line and each discovery file's state", () => {
    const html = renderToStaticMarkup(createElement(MarketplaceListings, { listings }));
    expect(html).toContain("data.example.test");
    expect(html).toContain(formatListingPrice("0.0025"));
    expect(html).toContain(PAYEE);
    expect(html).toContain("Who takes the money");
    expect(html).toContain("402board takes no custody");
    for (const file of listings[0]!.discovery) {
      expect(html).toContain(file.label);
    }
    expect(html).toContain("not published (HTTP 404)");
    expect(html).toContain("states a price");
    expect(html).toContain("names no payee");
  });

  it("renders an honest empty state instead of a blank area", () => {
    const html = renderToStaticMarkup(createElement(MarketplaceListings, { listings: [] }));
    expect(html).toContain("No resources are listed yet");
    expect(html).toContain("live x402 402 with a resolvable payee");
  });

  it("publishes the listing meaning, custody statement and how-to-call beside the rows", () => {
    const payload = marketplacePayload(listings, "2026-12-15T00:00:00.000Z");
    expect(payload.schema).toBe("402board-marketplace/v1");
    expect(payload.meaning).toBe(LISTING_MEANING);
    expect(payload.custody.takesCustody).toBe(false);
    expect(payload.custody.whoTakesTheMoney).toBe("the seller's own payee");
    expect(payload.custody.statement).toBe(CUSTODY_STATEMENT);
    expect(payload.howToCall).toMatch(/seller's own payee/i);
    expect(payload.count).toBe(2);
    expect(payload.listings.map((listing) => listing.host)).toEqual(["data.example.test", "meters.example.test"]);
    for (const listing of payload.listings) {
      expect(listing.custody.recipient).toBe(listing.payee);
      expect(custodyFor(listing.payee).takesCustody).toBe(false);
      expect(listing.discovery).toHaveLength(3);
    }
  });
});
