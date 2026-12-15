import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ExternalEndpointsView } from "@/app/operators/ExternalEndpoints";
import {
  EXTERNAL_ENDPOINT_LABEL,
  EXTERNAL_ENDPOINT_NOT_PROBED_LABEL,
  parseExternalRegistrationInput,
  probeSentence,
  type ExternalEndpoint,
} from "@/lib/mint/external";
import { importX402Json, parseX402Json, x402JsonCandidates } from "@/lib/mint/external-import";
import { probeExternalEndpoint } from "@/lib/mint/external-probe";

/**
 * #1296 — bring-your-own registration.
 *
 * A registered external endpoint appears with the seller's price, payTo, network, tags and example URL; its probe
 * records what the 402 named; an x402.json URL prefills the route; no data flows through /api/hosted; and the row
 * says "registered, probed — not hosted" (with a dated probe sentence, never "verified").
 */

const PAY_TO = "0x1111111111111111111111111111111111111111";
const OTHER_PAY_TO = "0x2222222222222222222222222222222222222222";

const VALID_INPUT = {
  serviceName: "Example Data API",
  endpointUrl: "https://api.example.com/v1/price/{symbol}",
  method: "get",
  price: "0.01",
  networks: ["Base"],
  payTo: PAY_TO,
  description: "Spot prices for one symbol.",
  exampleUrl: "https://api.example.com/v1/price/BTC",
  tags: "finance, crypto, finance",
  parameters: "symbol (string, required)",
  responseFormat: "application/json",
  responseExample: '{"symbol":"BTC","usd":65000}',
  rateLimit: "60 requests per minute",
  sourceUrl: "https://api.example.com/x402.json",
};

function headerPayload(overrides: Record<string, unknown> = {}) {
  return {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: PAY_TO,
        amount: "10000",
        maxTimeoutSeconds: 60,
        ...overrides,
      },
    ],
  };
}

function encodedHeader(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

function probeResponse(payload: unknown, status = 402): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", "payment-required": encodedHeader(payload) },
  });
}

describe("external registration validation", () => {
  it("accepts a seller's endpoint, price, networks, payTo and metadata and normalises them", () => {
    const parsed = parseExternalRegistrationInput(VALID_INPUT);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.row).toMatchObject({
      service_name: "Example Data API",
      endpoint_url: "https://api.example.com/v1/price/{symbol}",
      method: "GET",
      price_micro_usd: 10_000,
      pay_to: PAY_TO,
      networks: ["eip155:8453"],
      tags: ["finance", "crypto"],
      example_url: "https://api.example.com/v1/price/BTC",
      description: "Spot prices for one symbol.",
      parameters: "symbol (string, required)",
      response_format: "application/json",
      response_example: '{"symbol":"BTC","usd":65000}',
      rate_limit: "60 requests per minute",
      source_url: "https://api.example.com/x402.json",
    });
    expect(parsed.row.slug).toMatch(/^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/);
  });

  it("derives a readable slug when none is given and honours an explicit one", () => {
    const derived = parseExternalRegistrationInput(VALID_INPUT);
    expect(derived.ok).toBe(true);
    if (derived.ok) expect(derived.row.slug).toContain("api-example-com");
    const explicit = parseExternalRegistrationInput({ ...VALID_INPUT, slug: "my-price-api" });
    expect(explicit.ok).toBe(true);
    if (explicit.ok) expect(explicit.row.slug).toBe("my-price-api");
  });

  it("falls back to the endpoint URL when no example URL is supplied", () => {
    const parsed = parseExternalRegistrationInput({ ...VALID_INPUT, exampleUrl: "" });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.row.example_url).toBe(VALID_INPUT.endpointUrl);
  });

  it("accepts a Solana address when the selected networks are Solana", () => {
    const parsed = parseExternalRegistrationInput({
      ...VALID_INPUT,
      networks: ["Solana"],
      payTo: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.row.networks).toEqual(["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"]);
  });

  it("refuses invalid or unsafe input with every reason at once", () => {
    const parsed = parseExternalRegistrationInput({
      endpointUrl: "http://127.0.0.1/private",
      method: "TRACE",
      price: "0",
      networks: [],
      payTo: "not-an-address",
      tags: Array.from({ length: 21 }, (_, i) => `tag-${i}`),
      exampleUrl: "ftp://example.com/x",
      slug: "Bad Slug",
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.join(" | ")).toContain("endpoint URL:");
    expect(parsed.errors.join(" | ")).toContain("method must be one of");
    expect(parsed.errors.join(" | ")).toContain("price must be");
    expect(parsed.errors.join(" | ")).toContain("networks must name at least one network");
    expect(parsed.errors.join(" | ")).toContain("payTo must be");
    expect(parsed.errors.join(" | ")).toContain("at most 20 tags");
    expect(parsed.errors.join(" | ")).toContain("example URL:");
    expect(parsed.errors.join(" | ")).toContain("slug must be");
  });

  it("refuses a payTo that does not match the selected chain family", () => {
    const wrongFamily = parseExternalRegistrationInput({
      ...VALID_INPUT,
      networks: ["Base"],
      payTo: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
    });
    expect(wrongFamily.ok).toBe(false);
    if (!wrongFamily.ok) expect(wrongFamily.errors.join(" ")).toContain("EVM 0x-prefixed address");

    const mixed = parseExternalRegistrationInput({
      ...VALID_INPUT,
      networks: ["Base", "Solana"],
    });
    expect(mixed.ok).toBe(false);
    if (!mixed.ok) expect(mixed.errors.join(" ")).toContain("one payTo cannot cover both");
  });
});

describe("external endpoint probe", () => {
  it("reads a 402 and records that its accepts[] names the registered payTo", async () => {
    const calls: string[] = [];
    const result = await probeExternalEndpoint(
      { url: "https://api.example.com/v1/price/BTC", method: "GET", payTo: PAY_TO },
      {
        fetch: (async (input: RequestInfo | URL) => {
          calls.push(String(input));
          return probeResponse(headerPayload());
        }) as typeof fetch,
        resolve: async () => ["93.184.216.34"],
      },
    );
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({
      probed: true,
      status: 402,
      challenged: true,
      payTo: PAY_TO,
      network: "eip155:8453",
      amountAtomic: "10000",
      matchedPayTo: true,
    });
    expect(
      probeSentence({
        probe_status: 402,
        probe_at: result.at,
        probe_challenged: true,
        probe_pay_to: result.payTo,
        probe_matched: true,
        probe_detail: result.detail,
      }),
    ).toBe(`probed: answered 402 on ${result.at.slice(0, 10)} · challenge names payTo ${PAY_TO}`);
  });

  it("records a mismatched payTo instead of smoothing it into a pass", async () => {
    const result = await probeExternalEndpoint(
      { url: "https://api.example.com/v1/price/BTC", payTo: PAY_TO },
      {
        fetch: (async () => probeResponse(headerPayload({ payTo: OTHER_PAY_TO }))) as typeof fetch,
        resolve: async () => ["93.184.216.34"],
      },
    );
    expect(result.probed).toBe(true);
    expect(result.matchedPayTo).toBe(false);
    expect(result.payTo).toBe(OTHER_PAY_TO);
    expect(
      probeSentence({
        probe_status: 402,
        probe_at: result.at,
        probe_challenged: true,
        probe_pay_to: result.payTo,
        probe_matched: false,
        probe_detail: result.detail,
      }),
    ).toContain(`challenge names ${OTHER_PAY_TO}, not the registered payTo`);
  });

  it("records a non-402 answer as an HTTP observation, not a challenge", async () => {
    const result = await probeExternalEndpoint(
      { url: "https://api.example.com/v1/price/BTC", payTo: PAY_TO },
      {
        fetch: (async () => new Response("ok", { status: 200 })) as typeof fetch,
        resolve: async () => ["93.184.216.34"],
      },
    );
    expect(result).toMatchObject({ probed: true, status: 200, challenged: false, matchedPayTo: false });
    expect(result.detail).toContain("not 402");
  });

  it("does not fetch a private target and records the endpoint as not probed", async () => {
    let fetched = 0;
    const result = await probeExternalEndpoint(
      { url: "https://internal.example.com/private", payTo: PAY_TO },
      {
        fetch: (async () => {
          fetched += 1;
          return new Response("should not happen");
        }) as typeof fetch,
        resolve: async () => ["10.0.0.5"],
      },
    );
    expect(fetched).toBe(0);
    expect(result.probed).toBe(false);
    expect(result.status).toBeNull();
    expect(result.detail).toContain("refused");
  });

  it("records an unreachable endpoint as not probed with a reason, never a fake pass", async () => {
    const result = await probeExternalEndpoint(
      { url: "https://api.example.com/v1/price/BTC", payTo: PAY_TO },
      {
        fetch: (async () => {
          throw new Error("ECONNREFUSED");
        }) as typeof fetch,
        resolve: async () => ["93.184.216.34"],
      },
    );
    expect(result.probed).toBe(false);
    expect(result.status).toBeNull();
    expect(
      probeSentence({
        probe_status: null,
        probe_at: result.at,
        probe_challenged: false,
        probe_pay_to: null,
        probe_matched: false,
        probe_detail: result.detail,
      }),
    ).toMatch(/^not probed:/);
  });
});

describe("x402.json import", () => {
  const MANIFEST = {
    name: "Example Data API",
    baseUrl: "https://api.example.com",
    description: "Prices and batch lookups.",
    tags: ["prices"],
    routes: [
      {
        method: "GET",
        path: "/v1/price/{symbol}",
        description: "Spot price for one symbol.",
        exampleUrl: "/v1/price/BTC",
        tags: ["finance", "crypto"],
        accepts: [
          {
            scheme: "exact",
            network: "Base",
            payTo: PAY_TO,
            amount: "10000",
            asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          },
        ],
        responseFormat: "application/json",
        rateLimit: "60/min",
      },
      {
        method: "POST",
        path: "/v1/batch",
        price: "0.05",
        network: "arbitrum",
        payTo: OTHER_PAY_TO,
        exampleUrl: "https://api.example.com/v1/batch",
        tags: "batch",
      },
    ],
  };

  it("parses a manifest into prefilled route drafts without inventing values", () => {
    const parsed = parseX402Json(MANIFEST, "https://api.example.com/x402.json");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.routes).toHaveLength(2);
    expect(parsed.routes[0]).toMatchObject({
      serviceName: "Example Data API",
      endpointUrl: "https://api.example.com/v1/price/{symbol}",
      method: "GET",
      description: "Spot price for one symbol.",
      price: "0.01",
      payTo: PAY_TO,
      networks: ["eip155:8453"],
      tags: ["finance", "crypto"],
      exampleUrl: "https://api.example.com/v1/price/BTC",
      responseFormat: "application/json",
      rateLimit: "60/min",
    });
    expect(parsed.routes[1]).toMatchObject({
      endpointUrl: "https://api.example.com/v1/batch",
      method: "POST",
      price: "0.05",
      payTo: OTHER_PAY_TO,
      networks: ["eip155:42161"],
      tags: ["batch"],
    });
  });

  it("builds candidate URLs for a bare domain and keeps an explicit x402.json URL exact", () => {
    const domain = x402JsonCandidates("api.example.com");
    expect(domain).toEqual({
      ok: true,
      urls: ["https://api.example.com/.well-known/x402.json", "https://api.example.com/x402.json"],
    });
    const explicit = x402JsonCandidates("https://api.example.com/x402.json");
    expect(explicit).toEqual({ ok: true, urls: ["https://api.example.com/x402.json"] });
    expect(x402JsonCandidates("http://127.0.0.1/x402.json").ok).toBe(false);
  });

  it("fetches a domain's well-known manifest after the first candidate 404s", async () => {
    const calls: string[] = [];
    const outcome = await importX402Json("api.example.com", {
      resolve: async () => ["93.184.216.34"],
      fetch: (async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.endsWith("/.well-known/x402.json")) return new Response("not found", { status: 404 });
        return new Response(JSON.stringify(MANIFEST), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    expect(calls).toEqual([
      "https://api.example.com/.well-known/x402.json",
      "https://api.example.com/x402.json",
    ]);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.sourceUrl).toBe("https://api.example.com/x402.json");
    expect(outcome.routes[0]?.endpointUrl).toBe("https://api.example.com/v1/price/{symbol}");
  });

  it("refuses a private manifest host before fetching it", async () => {
    let fetched = 0;
    const outcome = await importX402Json("https://internal.example.com/x402.json", {
      resolve: async () => ["192.168.1.10"],
      fetch: (async () => {
        fetched += 1;
        return new Response("{}");
      }) as typeof fetch,
    });
    expect(fetched).toBe(0);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe("private_target");
  });
});

describe("external endpoint listing row", () => {
  function row(overrides: Partial<ExternalEndpoint> = {}): ExternalEndpoint {
    return {
      slug: "example-price-api",
      service_name: "Example Data API",
      endpoint_url: "https://api.example.com/v1/price/{symbol}",
      method: "GET",
      price_micro_usd: 10_000,
      pay_to: PAY_TO,
      networks: ["eip155:8453", "eip155:42161"],
      tags: ["finance", "crypto"],
      example_url: "https://api.example.com/v1/price/BTC",
      description: "Spot prices for one symbol.",
      parameters: "symbol (string, required)",
      response_format: "application/json",
      response_example: null,
      rate_limit: "60/min",
      source_url: null,
      created_at: "2026-12-15T00:00:00.000Z",
      probe_status: 402,
      probe_at: "2026-12-15T04:00:00.000Z",
      probe_challenged: true,
      probe_pay_to: PAY_TO,
      probe_network: "eip155:8453",
      probe_amount_atomic: "10000",
      probe_matched: true,
      probe_detail: null,
      ...overrides,
    };
  }

  it("shows the seller's price, payTo, networks, tags and example URL and the honest badge", () => {
    const html = renderToStaticMarkup(createElement(ExternalEndpointsView, { rows: [row()] }));
    expect(html).toContain(EXTERNAL_ENDPOINT_LABEL);
    expect(html).toContain("$0.01");
    expect(html).toContain(PAY_TO);
    expect(html).toContain("Base (eip155:8453)");
    expect(html).toContain("Arbitrum One (eip155:42161)");
    expect(html).toContain("finance");
    expect(html).toContain("crypto");
    expect(html).toContain("https://api.example.com/v1/price/BTC");
    expect(html).toContain("probed: answered 402 on 2026-12-15");
    expect(html).toContain(`challenge names payTo ${PAY_TO}`);
    expect(html).not.toContain("hosted by 402board");
    // No proxy: the listing links to the seller's server, never to our hosted route.
    expect(html).not.toContain("/api/hosted");
    expect(html).not.toContain(">verified<");
  });

  it("says not probed when the probe got no HTTP answer", () => {
    const html = renderToStaticMarkup(
      createElement(ExternalEndpointsView, {
        rows: [
          row({
            probe_status: null,
            probe_at: "2026-12-15T04:00:00.000Z",
            probe_challenged: false,
            probe_pay_to: null,
            probe_matched: false,
            probe_detail: "the endpoint did not answer",
          }),
        ],
      }),
    );
    expect(html).toContain(EXTERNAL_ENDPOINT_NOT_PROBED_LABEL);
    expect(html).toContain("not probed: the endpoint did not answer");
    expect(html).not.toContain("probed: answered 402");
  });

  it("says an empty list in a sentence with the registration link", () => {
    const html = renderToStaticMarkup(createElement(ExternalEndpointsView, { rows: [] }));
    expect(html).toContain("No external endpoints are registered yet");
    expect(html).toContain("/mint/register");
    expect(html).not.toContain("<li");
  });
});
