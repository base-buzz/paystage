/**
 * `/.well-known/x402` must describe what the hosts actually serve (#1015).
 *
 * The failure this file exists for: the document listed `/mcp` as a paid resource and said it
 * "exposes nine read-only tools", while `POST /mcp` answered 200 with no challenge and the package
 * registered ten tools, one of them a writer. A shape assertion passed on both because the JSON was
 * valid; these assertions probe the document and the app.
 *
 * The paid half builds the same Hono app the Worker runs and demands a 402 plus a `payment-required`
 * header from every advertised resource — an indexer treats a listed resource as payable, so every
 * listed resource has to answer like one. The free half proves the inverse for `FREE_RESOURCES`: 200
 * and no challenge header. Both hosts serve the same builder
 * (`apps/console/src/app/x402/discovery/route.ts` re-exports it), so these facts cover both.
 */
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { OPENAPI_DOCUMENT } from "../src/routes/openapi.js";
import * as discovery from "../src/x402-discovery.js";
import generatedFacts from "../src/generated/x402-tool-facts.generated.json";
import { TOOL_NAMES, registerAllTools } from "@paystage/mcp/tools";

const MCP_URL = "https://api.paystage.xyz/mcp";

const PAID_ENV = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  // These assertions are about the challenge, so the free tier must not answer first.
  FREE_TIER_ENABLED: "false",
};

function mockFacilitatorClient() {
  return {
    getSupported: vi.fn().mockResolvedValue({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
    }),
    verify: vi.fn(),
    settle: vi.fn(),
  };
}

function localApp() {
  return createApp(PAID_ENV as never, {
    protect: true,
    facilitatorClient: mockFacilitatorClient() as never,
  });
}

const INITIALIZE_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "discovery-test", version: "1.0.0" },
  },
});

/**
 * The HTTP method a paid resource is actually served under, read from the OpenAPI document.
 *
 * The paid list is the OpenAPI paid operations (#1149), so the probe cannot guess a method that
 * would get a 405 and call it "not payable". A resource with no paid operation fails loudly.
 */
function paidMethodFor(resource: string): "GET" | "POST" {
  const path = new URL(resource).pathname;
  const item = (OPENAPI_DOCUMENT.paths as unknown as Record<string, Record<string, unknown>>)[path];
  for (const method of ["get", "post"] as const) {
    const operation = item?.[method] as { "x-payment-info"?: unknown } | undefined;
    if (operation && typeof operation === "object" && "x-payment-info" in operation) {
      return method === "get" ? "GET" : "POST";
    }
  }
  throw new Error(`${resource} has no x-payment-info operation in /openapi.json`);
}

/**
 * The registrations, captured the way the Worker registers them.
 *
 * This is deliberately not a list typed in the test: `registerAllTools` is the function the server
 * calls, and the recorder sees each tool's own `annotations.readOnlyHint`. The writer is whichever
 * tool says `false`.
 */
function registrationsFromTools(): Map<string, { readOnlyHint?: boolean }> {
  const registrations = new Map<string, { readOnlyHint?: boolean }>();
  registerAllTools(
    {
      registerTool(name: string, config: { annotations?: { readOnlyHint?: boolean } }) {
        registrations.set(name, config.annotations ?? {});
      },
    } as never,
    {
      resolvePolicy: async () => {
        throw new Error("registration only records annotations; no handler is called");
      },
      version: "0.0.0-test",
    },
  );
  return registrations;
}

describe("x402 discovery document", () => {
  it("does not advertise /mcp as a paid resource", () => {
    const document = discovery.buildX402Discovery();
    expect(discovery.X402_RESOURCES).not.toContain(MCP_URL);
    expect(document.resources).not.toContain(MCP_URL);
  });

  it("lists /mcp as free, with no x402 challenge and the R71 reason", () => {
    const document = discovery.buildX402Discovery();
    const entry = discovery.FREE_RESOURCES.find((resource) => resource.resource === MCP_URL);

    expect(entry, "FREE_RESOURCES must name /mcp").toBeDefined();
    expect(entry?.method).toBe("POST");
    expect(entry?.free).toBe(true);
    expect(entry?.x402Challenge).toBe(false);
    expect(entry?.reason).toMatch(/break every current client/);
    expect(entry?.reason).toMatch(/R71/);
    expect(document.freeResources).toEqual(discovery.FREE_RESOURCES);
  });

  it("answers 402 with a payment-required header on every advertised paid resource", async () => {
    const app = localApp();
    expect(discovery.X402_RESOURCES.length).toBeGreaterThan(0);

    for (const resource of discovery.X402_RESOURCES) {
      const method = paidMethodFor(resource);
      const path = new URL(resource).pathname;
      const res = await app.request(path, {
        method,
        ...(method === "POST"
          ? { headers: { "content-type": "application/json" }, body: "{}" }
          : {}),
      });
      expect(res.status, `${method} ${resource} must be payable`).toBe(402);
      expect(res.headers.get("payment-required"), `${resource} must carry a challenge`).not.toBeNull();
    }
  });

  it("answers 200 with no payment-required header on every free resource", async () => {
    const app = localApp();

    for (const entry of discovery.FREE_RESOURCES) {
      const path = new URL(entry.resource).pathname;
      const res = await app.request(path, {
        method: entry.method,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: INITIALIZE_BODY,
      });
      expect(res.status, `${entry.resource} must be free`).toBe(200);
      expect(res.headers.get("payment-required"), `${entry.resource} must not challenge`).toBeNull();
    }
  });

  it("derives the tool sentence from TOOL_NAMES and the registration annotations", () => {
    const registrations = registrationsFromTools();

    for (const name of TOOL_NAMES) {
      expect(registrations.has(name), `${name} must be registered`).toBe(true);
    }
    const writers = TOOL_NAMES.filter((name) => registrations.get(name)?.readOnlyHint === false);

    // The generated facts the document reads are these registrations, not a typed sentence.
    expect(generatedFacts.toolCount).toBe(TOOL_NAMES.length);
    expect(generatedFacts.writerTools).toEqual(writers);

    const sentence = discovery.derivedToolSentence();
    expect(sentence).toContain(`exposes ${TOOL_NAMES.length} tools`);
    for (const writer of writers) {
      expect(sentence).toContain(writer);
    }
    expect(writers).toEqual(["request_testnet_funds"]);
    expect(sentence).toContain("readOnlyHint: false");
    expect(sentence).toContain(`the other ${TOOL_NAMES.length - writers.length} are read-only`);

    const document = discovery.buildX402Discovery();
    expect(document.instructions).toContain(sentence);
    expect(document.instructions).not.toMatch(/\bnine\b/);
  });
});
