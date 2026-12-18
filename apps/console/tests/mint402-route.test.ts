import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  MINT402_CHALLENGE_SCHEMA_ID,
  MINT402_ENVELOPE_KEYS,
  MINT402_ENVELOPE_SCHEMA_ID,
  MINT402_ERROR_KEYS,
  MINT402_ERROR_SCHEMA_ID,
} from "@/lib/mint/contract";

/**
 * #1242 at the route boundary: two registered endpoints over a JSON API and a CSV file answer a paid call with the
 * same `mint402.envelope.v1` shape, the discovery route publishes schema id + uptime in one response, and every
 * non-402 error body has the same keys. The fixture file is the registry and health source; the facilitator is
 * stubbed only for settlement, and the upstream fetch is stubbed with the fixture's raw seller responses.
 */

const FIXTURE_PATH = resolve(import.meta.dirname, "fixtures/mint402-contract.json");
const FIXTURE = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
  responses: Record<string, { status: number; contentType: string; body: string }>;
};

// Route tests run in Node, where the `server-only` marker throws by design; the route handlers themselves are server
// modules, so the marker is satisfied here the same way a server component does.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/hosted-challenge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/hosted-challenge")>();
  return {
    ...actual,
    hostedFacilitatorUrl: () => "https://facilitator.invalid",
    verifyAndSettleHostedPayment: async () => ({
      ok: true as const,
      transaction: `0x${"ab".repeat(32)}`,
      payer: "0x3333333333333333333333333333333333333333",
      responseHeader: "test-payment-response",
    }),
  };
});

type Handler = (request: Request, context: { params: Promise<{ slug: string }> }) => Promise<Response>;
type DiscoveryHandler = (request: Request) => Promise<Response>;

let hostedGET: Handler;
let endpointContractGET: Handler;
let contractGET: DiscoveryHandler;
let wellKnownGET: DiscoveryHandler;

beforeAll(async () => {
  process.env.HOSTED_ENDPOINTS_FILE = FIXTURE_PATH;
  process.env.MINT_TAKEDOWNS_FILE = FIXTURE_PATH;
  ({ GET: hostedGET } = (await import("@/app/api/hosted/[slug]/route")) as { GET: Handler });
  ({ GET: endpointContractGET } = (await import("@/app/api/hosted/[slug]/contract/route")) as { GET: Handler });
  ({ GET: contractGET } = (await import("@/app/api/mint/contract/route")) as { GET: DiscoveryHandler });
  ({ GET: wellKnownGET } = (await import("@/app/.well-known/mint402.json/route")) as { GET: DiscoveryHandler });

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof URL ? input.href : typeof input === "string" ? input : input.url;
      const response = FIXTURE.responses[url];
      if (!response) throw new Error(`unexpected fetch: ${url}`);
      return new Response(response.body, {
        status: response.status,
        headers: { "content-type": response.contentType },
      });
    }),
  );
});

afterAll(() => {
  delete process.env.HOSTED_ENDPOINTS_FILE;
  delete process.env.MINT_TAKEDOWNS_FILE;
  vi.unstubAllGlobals();
});

function paidRequest(slug: string): Request {
  return new Request(`https://mint402.xyz/api/hosted/${slug}`, {
    method: "GET",
    headers: { "payment-signature": "test-payment-signature" },
  });
}

describe("minted endpoints over different sources", () => {
  it("return the same envelope shape and schema id", async () => {
    const jsonResponse = await hostedGET(paidRequest("mint-json-gdp"), {
      params: Promise.resolve({ slug: "mint-json-gdp" }),
    });
    const csvResponse = await hostedGET(paidRequest("mint-csv-roll"), {
      params: Promise.resolve({ slug: "mint-csv-roll" }),
    });
    expect(jsonResponse.status).toBe(200);
    expect(csvResponse.status).toBe(200);
    expect(jsonResponse.headers.get("x-mint402-schema")).toBe(MINT402_ENVELOPE_SCHEMA_ID);

    const json = (await jsonResponse.json()) as Record<string, unknown>;
    const csv = (await csvResponse.json()) as Record<string, unknown>;
    expect(Object.keys(json)).toEqual([...MINT402_ENVELOPE_KEYS]);
    expect(Object.keys(csv)).toEqual([...MINT402_ENVELOPE_KEYS]);
    expect(Object.keys(json)).toEqual(Object.keys(csv));
    expect(json.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(csv.schema_id).toBe(json.schema_id);
    expect(Object.keys(json.source as object)).toEqual(Object.keys(csv.source as object));
    expect(Object.keys(json.data as object)).toEqual(Object.keys(csv.data as object));
    expect((json.data as { kind: string; record_count: number }).kind).toBe("records");
    expect((csv.data as { kind: string; record_count: number }).kind).toBe("records");
    expect((json.data as { record_count: number }).record_count).toBe(2);
    expect((csv.data as { record_count: number }).record_count).toBe(2);
    expect((json.source as { kind: string }).kind).toBe("json");
    expect((csv.source as { kind: string }).kind).toBe("csv");

    // Not the raw seller response passed through.
    expect(json).not.toHaveProperty("results");
    expect(json).not.toHaveProperty("body");
    expect(csv).not.toHaveProperty("body");
    expect((csv.data as { records: unknown[] }).records).toHaveLength(2);
  });

  it("answer the same 402 handshake shape with the contract pointers", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    for (const slug of ["mint-json-gdp", "mint-csv-roll"]) {
      const response = await hostedGET(new Request(`https://mint402.xyz/api/hosted/${slug}`), {
        params: Promise.resolve({ slug }),
      });
      expect(response.status).toBe(402);
      expect(response.headers.get("payment-required")).toBeTruthy();
      expect(response.headers.get("x-mint402-schema")).toBe(MINT402_CHALLENGE_SCHEMA_ID);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body.schema_id).toBe(MINT402_CHALLENGE_SCHEMA_ID);
      expect(body.envelope_schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
      expect(body.contract).toBe(`https://mint402.xyz/api/hosted/${slug}/contract`);
      expect(body.error).toBeNull();
      expect(body.detail).toBeNull();
      bodies.push(body);
    }
    expect(Object.keys(bodies[0]!).sort()).toEqual(Object.keys(bodies[1]!).sort());
    expect((bodies[0]!.accepts as Array<{ amount: string }>)[0]!.amount).toBe("3000");
    expect((bodies[1]!.accepts as Array<{ amount: string }>)[0]!.amount).toBe("5000");
  });
});

describe("the discovery routes", () => {
  it("publishes the schema id and each endpoint's uptime without a second call", async () => {
    const response = await contractGET(new Request("https://mint402.xyz/api/mint/contract"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-mint402-schema")).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    const body = (await response.json()) as {
      schema_id: string;
      endpoints: Array<{ slug: string; uptime_pct: number | null; last_success_at: string | null }>;
    };
    expect(body.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(body.endpoints.map((entry) => entry.slug)).toEqual(["mint-json-gdp", "mint-csv-roll"]);
    expect(body.endpoints[0]).toMatchObject({
      uptime_pct: 90,
      last_success_at: "2026-12-14T04:59:00.000Z",
    });
    expect(body.endpoints[1]).toMatchObject({
      uptime_pct: 100,
      last_success_at: "2026-12-14T05:01:00.000Z",
    });

    const wellKnown = await wellKnownGET(new Request("https://paystage.xyz/.well-known/mint402.json"));
    expect(wellKnown.status).toBe(200);
    expect(((await wellKnown.json()) as { schema_id: string }).schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
  });

  it("serves every minted endpoint the same per-slug discovery document", async () => {
    const first = await endpointContractGET(new Request("https://mint402.xyz/api/hosted/mint-json-gdp/contract"), {
      params: Promise.resolve({ slug: "mint-json-gdp" }),
    });
    const second = await endpointContractGET(new Request("https://mint402.xyz/api/hosted/mint-csv-roll/contract"), {
      params: Promise.resolve({ slug: "mint-csv-roll" }),
    });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const a = (await first.json()) as Record<string, unknown>;
    const b = (await second.json()) as Record<string, unknown>;
    expect(Object.keys(a)).toEqual(Object.keys(b));
    expect(a.schema_id).toBe(MINT402_ENVELOPE_SCHEMA_ID);
    expect(a.endpoint).toMatchObject({ slug: "mint-json-gdp", uptime_pct: 90, last_success_at: "2026-12-14T04:59:00.000Z" });
    expect(b.endpoint).toMatchObject({ slug: "mint-csv-roll", uptime_pct: 100 });
  });
});

describe("error bodies", () => {
  it("use the same shape for unknown slugs, oversized bodies and per-endpoint discovery", async () => {
    const unknown = await hostedGET(new Request("https://mint402.xyz/api/hosted/missing"), {
      params: Promise.resolve({ slug: "missing" }),
    });
    const tooLarge = await hostedGET(
      new Request("https://mint402.xyz/api/hosted/mint-json-gdp", { method: "POST", body: "x".repeat(70_000) }),
      { params: Promise.resolve({ slug: "mint-json-gdp" }) },
    );
    const unknownContract = await endpointContractGET(
      new Request("https://mint402.xyz/api/hosted/missing/contract"),
      { params: Promise.resolve({ slug: "missing" }) },
    );

    expect(unknown.status).toBe(404);
    expect(tooLarge.status).toBe(413);
    expect(unknownContract.status).toBe(404);
    const bodies: Array<Record<string, unknown>> = [];
    for (const response of [unknown, tooLarge, unknownContract]) {
      expect(response.headers.get("x-mint402-schema")).toBe(MINT402_ERROR_SCHEMA_ID);
      const body = (await response.json()) as Record<string, unknown>;
      expect(Object.keys(body)).toEqual([...MINT402_ERROR_KEYS]);
      expect(body.schema_id).toBe(MINT402_ERROR_SCHEMA_ID);
      expect(body.ok).toBe(false);
      expect(body.discovery).toBe("https://mint402.xyz/api/mint/contract");
      bodies.push(body);
    }
    expect(bodies[0]!.error).toBe("unknown_slug");
    expect(bodies[1]!.error).toBe("body_too_large");
  });
});
