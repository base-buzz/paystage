import { describe, expect, it, vi } from "vitest";
import { validateDiscoveryExtension, validateDiscoveryExtensionSpec } from "@x402/extensions/bazaar";
import { createApp } from "../src/app.js";
import { OPENAPI_DOCUMENT } from "../src/routes/openapi.js";
import { buildRoutesConfig } from "../src/x402.js";
import { resetFreeTierBuckets } from "../src/free-tier.js";
import {
  decodePaymentRequiredHeader,
  paymentRequiredContractProblems,
} from "../src/payment-required-contract.js";

/**
 * The discovery metadata x402 indexers parse (#1365).
 *
 * CDP's validator and the x402scan audit (`@agentcash/discovery`) read two things that used
 * to disagree with the routes: the Bazaar extension in the 402 challenge (`info` plus a
 * `schema` that actually describes it) and the paid route's ability to answer 402 to a bare
 * unpaid probe. These tests pin both, plus the header-size ceiling the challenge must keep.
 */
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

const PAID_PROBES = [
  { path: "/v1/evaluate_mcp_payment", method: "POST" as const },
  { path: "/v1/paid/evaluate_mcp_payment", method: "POST" as const },
  { path: "/v1/evaluate_outstanding_auths", method: "POST" as const },
  { path: "/v1/gleif/entity", method: "GET" as const },
  { path: "/v1/intel402/seller", method: "POST" as const },
  { path: "/v1/intel402/category", method: "POST" as const },
  { path: "/v1/intel402/cost", method: "POST" as const },
  { path: "/v1/intel402/wallet", method: "POST" as const },
];

type Bazaar = {
  info?: { input?: Record<string, unknown>; output?: Record<string, unknown> };
  schema?: {
    properties?: {
      input?: { properties?: Record<string, Record<string, unknown>>; required?: string[] };
      output?: { properties?: Record<string, Record<string, unknown>> };
    };
  };
};

function bazaarOf(challenge: unknown): Bazaar {
  return ((challenge as { extensions?: { bazaar?: Bazaar } }).extensions?.bazaar ?? {}) as Bazaar;
}

describe("Bazaar discovery extension shape", () => {
  it("carries a schema the audit can read for every priced route", () => {
    const routes = buildRoutesConfig({
      price: "$0.002",
      network: "eip155:8453",
      payTo: FAKE_PAYTO,
      facilitatorUrl: "https://x402.org/facilitator",
    }) as Record<string, { extensions?: { bazaar?: Bazaar } }>;

    expect(Object.keys(routes).length).toBeGreaterThanOrEqual(8);
    for (const [key, route] of Object.entries(routes)) {
      const bazaar = route.extensions?.bazaar;
      expect(bazaar, `${key} has no bazaar extension`).toBeTruthy();
      expect(validateDiscoveryExtensionSpec(bazaar as never), `${key} spec`).toEqual({ valid: true });
      expect(validateDiscoveryExtension(bazaar as never), `${key} schema`).toEqual({ valid: true });

      const input = bazaar?.schema?.properties?.input?.properties ?? {};
      // @agentcash/discovery reads the body schema for POST and queryParams for GET.
      const inputSchema = input.body ?? input.queryParams;
      expect(inputSchema, `${key} has no input schema in schema.properties.input`).toBeTruthy();
      const outputSchema = bazaar?.schema?.properties?.output?.properties?.example;
      expect(outputSchema, `${key} has no output schema in schema.properties.output.properties.example`).toBeTruthy();
      // CDP validator's preflight advisory: info.output must carry an example (#1542).
      const outputExample = bazaar?.info?.output?.example;
      expect(outputExample, `${key} has no output example in info.output`).toBeTruthy();
      expect(
        outputExample !== null &&
          typeof outputExample === "object" &&
          !Array.isArray(outputExample) &&
          Object.keys(outputExample).length > 0,
        `${key} output example must be a non-empty object`,
      ).toBe(true);
    }
  });
});

describe("all eight paid routes answer an unpaid probe with 402", () => {
  for (const freeMode of [false, true]) {
    it(`holds with INTEL402_FREE_MODE ${freeMode ? "on" : "off"}`, async () => {
      resetFreeTierBuckets();
      const app = createApp(
        { ...baseEnv, ...(freeMode ? { INTEL402_FREE_MODE: "1" } : {}) },
        { facilitatorClient: mockFacilitatorClient(false) as never },
      );

      for (const probe of PAID_PROBES) {
        const res = await app.request(probe.path, {
          method: probe.method,
          ...(probe.method === "POST" ? { headers: { "content-type": "application/json" }, body: "{}" } : {}),
        });
        expect(res.status, `${probe.method} ${probe.path}`).toBe(402);
        const header = res.headers.get("payment-required");
        expect(header, `${probe.path} has no challenge header`).toBeTruthy();
        expect(Buffer.byteLength(header as string, "utf8"), `${probe.path} header too large`).toBeLessThan(3072);

        const challenge = JSON.parse(Buffer.from(header as string, "base64").toString("utf8")) as {
          x402Version?: unknown;
          resource?: unknown;
          accepts?: Array<Record<string, unknown>>;
          extensions?: { bazaar?: Bazaar };
        };

        // #1579: the x402 v2 envelope and its accepts[] live in the payment-required header, on
        // every one of the eight paid routes. The body carries only the error string.
        expect(challenge.x402Version, `${probe.path} header x402Version`).toBe(2);
        expect(challenge.resource, `${probe.path} header resource`).toBeTruthy();
        expect(Array.isArray(challenge.accepts), `${probe.path} header accepts[]`).toBe(true);
        expect(challenge.accepts?.length ?? 0, `${probe.path} header accepts[] length`).toBeGreaterThan(0);
        const terms = challenge.accepts?.[0];
        expect(terms?.scheme, `${probe.path} accepts[0].scheme`).toBe("exact");
        expect(terms?.network, `${probe.path} accepts[0].network`).toBe("eip155:84532");
        expect(terms?.asset, `${probe.path} accepts[0].asset`).toBeTruthy();
        expect(String(terms?.amount ?? ""), `${probe.path} accepts[0].amount`).toMatch(/^\d+$/);
        expect(String(terms?.payTo ?? "").toLowerCase(), `${probe.path} accepts[0].payTo`).toBe(
          FAKE_PAYTO.toLowerCase(),
        );
        expect(challenge.extensions, `${probe.path} header extensions`).toBeTruthy();

        const body: unknown = await res.json();
        expect(body, `${probe.path} 402 body`).toEqual({ error: "Payment required" });
        expect(body, `${probe.path} body has no accepts`).not.toHaveProperty("accepts");
        expect(body, `${probe.path} body has no price`).not.toHaveProperty("price");
        expect(body, `${probe.path} body has no payTo`).not.toHaveProperty("payTo");
        expect(
          paymentRequiredContractProblems(decodePaymentRequiredHeader(header), body),
          `${probe.method} ${probe.path} 402 header/body contract`,
        ).toEqual([]);

        const bazaar = bazaarOf(challenge);
        expect(bazaar.info?.input, `${probe.path} bazaar info.input`).toBeTruthy();
        expect(
          bazaar.schema?.properties?.input?.properties?.body ??
            bazaar.schema?.properties?.input?.properties?.queryParams,
          `${probe.path} bazaar input schema`,
        ).toBeTruthy();
        expect(
          bazaar.schema?.properties?.output?.properties?.example,
          `${probe.path} bazaar output schema`,
        ).toBeTruthy();
        expect(
          bazaar.info?.output?.example,
          `${probe.path} bazaar info.output.example`,
        ).toBeTruthy();
        const outputSchemaUrl = (bazaar.info?.output as { outputSchemaUrl?: string } | undefined)?.outputSchemaUrl;
        expect(outputSchemaUrl, `${probe.path} outputSchemaUrl`).toBeTruthy();
        const schemaRes = await app.request(new URL(outputSchemaUrl as string).pathname);
        expect(schemaRes.status, `${probe.path} output schema document`).toBe(200);
      }
    });
  }
});

describe("intel402 free preview does not swallow probes or paid calls", () => {
  it("serves a valid unpaid preview as free, still answering a bare probe with 402", async () => {
    resetFreeTierBuckets();
    const app = createApp(
      { ...baseEnv, INTEL402_FREE_MODE: "1" },
      { facilitatorClient: mockFacilitatorClient(false) as never },
    );
    const headers = { "cf-connecting-ip": "203.0.113.201" };

    const bare = await app.request("/v1/intel402/seller", { method: "POST", headers });
    expect(bare.status).toBe(402);

    const preview = await app.request("/v1/intel402/seller?host=api.arkm.com", { method: "POST", headers });
    expect(preview.status).toBe(200);
    expect(preview.headers.get("x-intel402-mode")).toBe("free");
    const body = (await preview.json()) as { free_preview?: { mode?: string } };
    expect(body.free_preview?.mode).toBe("free");
  });

  it("lets a paid call settle while the free preview is on", async () => {
    resetFreeTierBuckets();
    const client = mockFacilitatorClient(true);
    const app = createApp(
      { ...baseEnv, INTEL402_FREE_MODE: "1" },
      { facilitatorClient: client as never },
    );
    // The preview treats an unpaid well-formed query as a free call, so the challenge comes from
    // the bare route; the paid retry carries the same terms plus the required query parameter.
    const bare = "/v1/intel402/seller";
    const path = "/v1/intel402/seller?host=api.arkm.com";
    const challenge = await app.request(bare, { method: "POST" });
    expect(challenge.status).toBe(402);
    const decoded = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: Array<{ amount: string }> };
    expect(decoded.accepts[0]?.amount).toBe("20000");
    const header = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: decoded.accepts[0],
        payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
      }),
    ).toString("base64");

    const paid = await app.request(path, {
      method: "POST",
      headers: { "payment-signature": header, "cf-connecting-ip": "203.0.113.202" },
    });
    expect(paid.status).toBe(200);
    expect(client.settle).toHaveBeenCalledTimes(1);
    const body = (await paid.json()) as { receipt?: { tx?: string }; free_preview?: unknown };
    expect(body.receipt?.tx).toBe(TX_HASH);
    expect(body.free_preview).toBeUndefined();
  });
});

describe("GLEIF and OpenAPI examples", () => {
  it("answers a paid malformed request with 400 and never settles it", async () => {
    const client = mockFacilitatorClient(true);
    const app = createApp(baseEnv, { facilitatorClient: client as never, protect: true });

    const challenge = await app.request("/v1/gleif/entity", { method: "GET" });
    expect(challenge.status).toBe(402);
    const decoded = JSON.parse(
      Buffer.from(challenge.headers.get("payment-required") as string, "base64").toString("utf8"),
    ) as { accepts: unknown[] };
    const header = Buffer.from(
      JSON.stringify({
        x402Version: 2,
        accepted: decoded.accepts[0],
        payload: { authorization: { from: PAYER }, signature: `0x${"11".repeat(65)}` },
      }),
    ).toString("base64");

    const res = await app.request("/v1/gleif/entity", {
      method: "GET",
      headers: { "payment-signature": header },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toBe("gleif_name_required");
    expect(client.settle).not.toHaveBeenCalled();
  });

  it("advertises the GLEIF example and the canonical x-payment-info protocol object", () => {
    const op = (OPENAPI_DOCUMENT.paths as unknown as Record<string, Record<string, { "x-payment-info"?: { protocols?: unknown[] }; parameters?: Array<{ name?: string; schema?: { example?: unknown } }> }>>)["/v1/gleif/entity"]?.get;
    expect(op?.["x-payment-info"]?.protocols).toEqual([{ x402: {} }]);
    expect(op?.parameters?.find((parameter) => parameter.name === "name")?.schema?.example).toBe("Microsoft Corporation");
  });
});
