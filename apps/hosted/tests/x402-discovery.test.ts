import { describe, expect, it, vi } from "vitest";
import { TOOL_NAMES } from "@paystage/mcp/tools";
import { createApp } from "../src/app.js";
import { OPENAPI_DOCUMENT } from "../src/routes/openapi.js";
import {
  FREE_RESOURCES,
  X402_BASE,
  X402_RESOURCES,
  buildX402Discovery,
} from "../src/x402-discovery.js";

/**
 * `/.well-known/x402` must not advertise a resource that behaves differently from the route (#1015).
 *
 * The API host listed `/mcp` as an x402 resource while `/mcp` answered initialize with HTTP 200 and
 * no challenge, and its instructions called the surface "nine read-only tools" while it registered
 * ten, one of which writes a testnet transaction. These tests pin the two halves together: the
 * document says what the routes do, and every listed entry is actually probed on the local app.
 */
const baseEnv = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:84532",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

const mockFacilitatorClient = () => ({
  getSupported: vi.fn().mockResolvedValue({
    kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:84532" }],
  }),
  verify: vi.fn(),
  settle: vi.fn(),
});

/** The paid method for a resource, from the OpenAPI document that parity keeps equal to the routes. */
function paidMethodFor(path: string): string {
  const paths = OPENAPI_DOCUMENT.paths as unknown as Record<string, Record<string, unknown>>;
  const methods = Object.entries(paths[path] ?? {})
    .filter(
      ([, operation]) =>
        operation !== null && typeof operation === "object" && "x-payment-info" in operation,
    )
    .map(([method]) => method.toUpperCase());
  if (methods.length === 0) {
    throw new Error(`X402_RESOURCES entry ${path} has no paid operation in /openapi.json`);
  }
  return methods[0] as string;
}

const MCP_INITIALIZE_BODY = JSON.stringify({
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
 * One probe per free resource. An entry with no probe fails the test rather than being skipped:
 * a new free resource has to state how its 200 is checked.
 */
async function freeProbe(app: ReturnType<typeof createApp>, url: string): Promise<Response> {
  const path = new URL(url).pathname;
  if (path === "/mcp") {
    return app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: MCP_INITIALIZE_BODY,
    });
  }
  throw new Error(`FREE_RESOURCES entry ${path} has no probe — add one so its free claim is tested`);
}

function parseSse<T>(text: string): T {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("data: "));
  return JSON.parse(line ? line.slice("data: ".length) : text) as T;
}

describe("FREE_RESOURCES", () => {
  it("names /mcp as free, says why, and keeps it out of the paid list", () => {
    const mcp = `${X402_BASE}/mcp`;
    expect(X402_RESOURCES).not.toContain(mcp);

    const entry = FREE_RESOURCES.find((resource) => resource.url === mcp);
    expect(entry, "FREE_RESOURCES has no entry for /mcp").toBeDefined();
    expect(entry?.why).toMatch(/free/i);
    expect(entry?.why).toMatch(/no x402 challenge/i);
    expect(entry?.why).toMatch(/break every current client/i);
    expect(entry?.why).toMatch(/R71/);

    const document = buildX402Discovery();
    expect(document.resources).toEqual(X402_RESOURCES);
    expect(document.freeResources).toEqual(FREE_RESOURCES);
  });
});

describe("the instructions describe the surface /mcp actually registers", () => {
  it("states ten tools and names the writing tool, matching tools/list annotations", async () => {
    const document = buildX402Discovery();
    expect(document.instructions).toContain("ten tools");
    expect(document.instructions).toMatch(/nine read-only and one that writes \(request_testnet_funds\)/);

    const app = createApp(baseEnv, { protect: false, facilitatorClient: mockFacilitatorClient() as never });
    const response = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(200);
    const payload = parseSse<{
      result?: {
        tools?: Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>;
      };
    }>(await response.text());
    const tools = payload.result?.tools ?? [];
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());

    const writers = tools
      .filter((tool) => tool.annotations?.readOnlyHint === false)
      .map((tool) => tool.name);
    const readOnly = tools.filter((tool) => tool.annotations?.readOnlyHint === true);
    expect(readOnly.length).toBe(TOOL_NAMES.length - writers.length);
    expect(writers).toContain("request_testnet_funds");
    for (const writer of writers) {
      expect(document.instructions, `instructions must name the writing tool ${writer}`).toContain(writer);
    }
  });

  it("the API host serves the builder's document, including freeResources and the derived sentence", async () => {
    const app = createApp(baseEnv, { protect: false, facilitatorClient: mockFacilitatorClient() as never });
    const response = await app.request("/.well-known/x402");
    expect(response.status).toBe(200);
    const body = (await response.json()) as ReturnType<typeof buildX402Discovery>;
    expect(body).toEqual(buildX402Discovery());
    expect(body.freeResources).toEqual(FREE_RESOURCES);
    expect(body.resources).not.toContain(`${X402_BASE}/mcp`);
  });
});

describe("the document's resources match what the local app does", () => {
  it("answers every X402_RESOURCES entry with 402 and a challenge, and every FREE_RESOURCES entry with 200 and none", async () => {
    const app = createApp(baseEnv, { facilitatorClient: mockFacilitatorClient() as never });

    for (const url of X402_RESOURCES) {
      const path = new URL(url).pathname;
      const method = paidMethodFor(path);
      const response = await app.request(path, {
        method,
        ...(method === "POST"
          ? { headers: { "content-type": "application/json" }, body: "{}" }
          : {}),
      });
      expect(response.status, `${method} ${path}`).toBe(402);
      expect(
        response.headers.get("payment-required"),
        `${method} ${path} answered 402 without a payment-required challenge`,
      ).toBeTruthy();
    }

    for (const resource of FREE_RESOURCES) {
      const response = await freeProbe(app, resource.url);
      expect(response.status, `${resource.url} must be free`).toBe(200);
      expect(
        response.headers.get("payment-required"),
        `${resource.url} is listed free but sent a payment-required header`,
      ).toBeNull();
    }
  });
});
