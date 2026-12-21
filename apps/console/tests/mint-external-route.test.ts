import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  configured: true,
  upsertRow: vi.fn(),
  selectRows: vi.fn(),
  selectRowsStrict: vi.fn(),
  updateRows: vi.fn(),
  deleteRows: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => supabase.configured,
  upsertRow: supabase.upsertRow,
  selectRows: supabase.selectRows,
  selectRowsStrict: supabase.selectRowsStrict,
  updateRows: supabase.updateRows,
  deleteRows: supabase.deleteRows,
}));

import { POST as registerPost } from "@/app/api/mint/register/route";
import { POST as importPost } from "@/app/api/mint/import/route";
import { GET as hostedGet } from "@/app/api/hosted/[slug]/route";

/**
 * #1296 — the registration and import routes, exercised through the real parser, probe and registry modules with
 * only the DNS/HTTP boundary and Supabase stubbed. The probe must be the only call to the seller's endpoint; the
 * hosted route must answer 404 for an external slug; and nothing about registration may say "verified".
 */

const PAY_TO = "0x1111111111111111111111111111111111111111";
const OTHER_PAY_TO = "0x2222222222222222222222222222222222222222";

const BODY = {
  serviceName: "Example Data API",
  endpointUrl: "https://api.example.com/v1/price/{symbol}",
  method: "GET",
  price: "0.01",
  networks: ["Base"],
  payTo: PAY_TO,
  description: "Spot prices for one symbol.",
  exampleUrl: "https://api.example.com/v1/price/BTC",
  tags: "finance, crypto",
  responseFormat: "application/json",
};

const MANIFEST = {
  name: "Example Data API",
  baseUrl: "https://api.example.com",
  routes: [
    {
      method: "GET",
      path: "/v1/price/{symbol}",
      exampleUrl: "/v1/price/BTC",
      tags: ["finance", "crypto"],
      accepts: [{ network: "Base", payTo: PAY_TO, amount: "10000" }],
    },
  ],
};

const sellerCalls: string[] = [];
const originalFetch = globalThis.fetch;

function sellerResponse(payTo: string = PAY_TO): Response {
  const payload = {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo,
        amount: "10000",
        maxTimeoutSeconds: 60,
      },
    ],
  };
  return new Response(JSON.stringify(payload), {
    status: 402,
    headers: {
      "content-type": "application/json",
      "payment-required": Buffer.from(JSON.stringify(payload)).toString("base64"),
    },
  });
}

function stubNetwork(options: { payTo?: string; manifest?: boolean } = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        const type = new URL(url).searchParams.get("type");
        return new Response(JSON.stringify({ Answer: type === "A" ? [{ type: 1, data: "93.184.216.34" }] : [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      sellerCalls.push(url);
      if (options.manifest) {
        return new Response(JSON.stringify(MANIFEST), { status: 200, headers: { "content-type": "application/json" } });
      }
      return sellerResponse(options.payTo ?? PAY_TO);
    }),
  );
}

beforeEach(() => {
  sellerCalls.length = 0;
  supabase.configured = true;
  supabase.upsertRow.mockReset();
  supabase.selectRows.mockReset();
  supabase.selectRows.mockResolvedValue([]);
  supabase.selectRowsStrict.mockReset();
  supabase.selectRowsStrict.mockResolvedValue({ ok: true, rows: [] });
  supabase.updateRows.mockReset();
  supabase.deleteRows.mockReset();
  supabase.upsertRow.mockImplementation(async (_table: string, row: Record<string, unknown>) => ({ ...row }));
  stubNetwork();
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
});

describe("POST /api/mint/register", () => {
  it("saves the seller's row, probes its 402 once and never proxies it", async () => {
    const response = await registerPost(
      new Request("https://mint402.xyz/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as {
      ok: boolean;
      label: string;
      proxied: boolean;
      listingUrl: string;
      probe: { sentence: string; matchedPayTo: boolean; payTo: string };
      endpoint: { slug: string; price_micro_usd: number; pay_to: string; networks: string[]; tags: string[]; example_url: string };
    };
    expect(payload.ok).toBe(true);
    expect(payload.proxied).toBe(false);
    expect(payload.label).toBe("registered, probed — not hosted");
    expect(payload.listingUrl).toMatch(/^\/operators#endpoint-/);
    expect(payload.probe.matchedPayTo).toBe(true);
    expect(payload.probe.payTo).toBe(PAY_TO);
    expect(payload.probe.sentence).toMatch(/^probed: answered 402 on \d{4}-\d{2}-\d{2} · challenge names payTo 0x1111/);
    expect(payload.endpoint).toMatchObject({
      price_micro_usd: 10_000,
      pay_to: PAY_TO,
      networks: ["eip155:8453"],
      tags: ["finance", "crypto"],
      example_url: "https://api.example.com/v1/price/BTC",
    });

    // One call to the seller (the probe), and it went to the example URL on the seller's server.
    expect(sellerCalls).toEqual(["https://api.example.com/v1/price/BTC"]);
    // Saved in the external table, never in hosted_endpoints (so /api/hosted can never serve it).
    expect(supabase.upsertRow).toHaveBeenCalledTimes(1);
    expect(supabase.upsertRow.mock.calls[0]?.[0]).toBe("registered_endpoints");
    expect(supabase.upsertRow.mock.calls[0]?.[1]).toMatchObject({
      slug: payload.endpoint.slug,
      endpoint_url: "https://api.example.com/v1/price/{symbol}",
      example_url: "https://api.example.com/v1/price/BTC",
      probe_status: 402,
      probe_matched: true,
      probe_pay_to: PAY_TO,
    });
    expect(JSON.stringify(payload)).not.toMatch(/\bverified\b/i);
  });

  it("records a probe that named a different payTo without calling it a pass", async () => {
    stubNetwork({ payTo: OTHER_PAY_TO });
    const response = await registerPost(
      new Request("https://mint402.xyz/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      }),
    );
    expect(response.status).toBe(201);
    const payload = (await response.json()) as { probe: { matchedPayTo: boolean; sentence: string } };
    expect(payload.probe.matchedPayTo).toBe(false);
    expect(payload.probe.sentence).toContain(`challenge names ${OTHER_PAY_TO}, not the registered payTo`);
  });

  it("refuses invalid input with 400 before any probe or write", async () => {
    const response = await registerPost(
      new Request("https://mint402.xyz/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...BODY, price: "0", payTo: "bad" }),
      }),
    );
    expect(response.status).toBe(400);
    const payload = (await response.json()) as { ok: boolean; errors: string[] };
    expect(payload.ok).toBe(false);
    expect(payload.errors.length).toBeGreaterThanOrEqual(2);
    expect(sellerCalls).toEqual([]);
    expect(supabase.upsertRow).not.toHaveBeenCalled();
  });

  it("fails closed with 503 when the store is not configured", async () => {
    supabase.configured = false;
    const response = await registerPost(
      new Request("https://mint402.xyz/api/mint/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(BODY),
      }),
    );
    expect(response.status).toBe(503);
    expect(sellerCalls).toEqual([]);
    expect(supabase.upsertRow).not.toHaveBeenCalled();
  });
});

describe("POST /api/mint/import", () => {
  it("returns prefilled route drafts from an x402.json URL", async () => {
    stubNetwork({ manifest: true });
    const response = await importPost(
      new Request("https://mint402.xyz/api/mint/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://api.example.com/x402.json" }),
      }),
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      ok: boolean;
      sourceUrl: string;
      route: { endpointUrl: string; price: string; payTo: string; networks: string[]; tags: string[]; exampleUrl: string };
      routes: unknown[];
    };
    expect(payload.ok).toBe(true);
    expect(payload.sourceUrl).toBe("https://api.example.com/x402.json");
    expect(payload.routes).toHaveLength(1);
    expect(payload.route).toMatchObject({
      endpointUrl: "https://api.example.com/v1/price/{symbol}",
      price: "0.01",
      payTo: PAY_TO,
      networks: ["eip155:8453"],
      tags: ["finance", "crypto"],
      exampleUrl: "https://api.example.com/v1/price/BTC",
    });
  });

  it("refuses a malformed import body and a private URL without fetching", async () => {
    const bad = await importPost(
      new Request("https://mint402.xyz/api/mint/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );
    expect(bad.status).toBe(400);

    const privateUrl = await importPost(
      new Request("https://mint402.xyz/api/mint/import", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "http://127.0.0.1/x402.json" }),
      }),
    );
    expect(privateUrl.status).toBe(400);
    expect(sellerCalls).toEqual([]);
  });
});

describe("external rows are not served by the proxy", () => {
  it("answers 404 unknown_slug on /api/hosted/<slug> for a slug that only exists externally", async () => {
    const response = await hostedGet(
      new Request("https://mint402.xyz/api/hosted/example-data-api"),
      { params: Promise.resolve({ slug: "example-data-api" }) },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ ok: false, error: "unknown_slug" });
    expect(sellerCalls).toEqual([]);
  });
});
