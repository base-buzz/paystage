import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../src/app.js";

/**
 * The four discovery files, served by the API host (#951).
 *
 * This asserts the runtime half in-process — status, content type and body shape — so a route that stops answering,
 * or answers a different shape, fails here without a network. The same four paths are asserted against the live hosts
 * by `scripts/check-agent-discovery.mjs --live`, and the source declarations by its default mode.
 */
const FAKE_PAYTO = "0x000000000000000000000000000000000000dEaD";

const baseEnv = {
  PAYSTAGE_PAYTO: FAKE_PAYTO,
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

const app = createApp(baseEnv, { protect: false, facilitatorClient: mockFacilitatorClient() });

const DISCOVERY = [
  {
    path: "/.well-known/paystage.json",
    shape: (json: Record<string, unknown>) =>
      typeof json.name === "string" &&
      Array.isArray(json.tools) &&
      json.tools.length > 0 &&
      (json.tools as Array<{ name?: unknown }>).every((tool) => typeof tool.name === "string"),
  },
  {
    path: "/.well-known/x402",
    shape: (json: Record<string, unknown>) =>
      typeof json.version === "number" &&
      Array.isArray(json.resources) &&
      json.resources.length > 0,
  },
  {
    path: "/.well-known/mcp.json",
    shape: (json: Record<string, unknown>) =>
      typeof json.name === "string" && Array.isArray(json.transports) && json.transports.length > 0,
  },
  {
    path: "/.well-known/agent-registration.json",
    shape: (json: Record<string, unknown>) =>
      typeof json.schema === "string" && typeof json.name === "string" && typeof json.url === "string",
  },
];

describe("api host discovery files", () => {
  for (const file of DISCOVERY) {
    it(`serves ${file.path} as 200 application/json with the documented shape`, async () => {
      let res = await app.request(file.path);
      /**
       * `/.well-known/mcp.json` is a permanent redirect to the versioned card (#951): the unversioned URL is what every existing
       * listing points at, and the version is what makes the body immutable. The test follows it rather than demanding a 200 at a
       * URL whose contract is now a 308.
       */
      if (file.path === "/.well-known/mcp.json" && res.status === 308) {
        const location = res.headers.get("location") ?? "";
        expect(location).toMatch(/^\/\.well-known\/mcp\/v[\d.]+\.json$/);
        res = await app.request(location);
      }
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/i);
      const json = (await res.json()) as Record<string, unknown>;
      expect(file.shape(json)).toBe(true);
    });
  }

  it("publishes the same tool names the server registers", async () => {
    const source = readFileSync(join(import.meta.dirname, "../../../packages/mcp/src/tools.ts"), "utf8");
    const block = /export const TOOL_NAMES = \[([\s\S]*?)\] as const/.exec(source)?.[1] ?? "";
    const registered = [...block.matchAll(/"([a-z0-9_]+)"/g)].map((match) => match[1]);

    const res = await app.request("/.well-known/paystage.json");
    const json = (await res.json()) as { tools: Array<{ name: string }> };
    expect(json.tools.map((tool) => tool.name)).toEqual(registered);
  });
});
