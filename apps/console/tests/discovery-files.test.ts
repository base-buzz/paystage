import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { GET as manifest } from "@/app/agent-manifest.json/route";
import { GET as x402 } from "@/app/x402/discovery/route";
import { GET as agentRegistration } from "@/app/agent-registration.json/route";
import mcpCard from "../public/.well-known/mcp.json";

/**
 * The apex host's four discovery files (#951).
 *
 * The middleware rewrites map `/.well-known/*` onto these handlers, so a change to any handler's status, content type
 * or body shape is caught here without a server. `scripts/check-agent-discovery.mjs` asserts the rewrite and the live
 * bytes; this is the in-process shape half.
 */
const REQUIRED = [
  {
    name: "/.well-known/paystage.json",
    get: () => manifest(),
    shape: (json: Record<string, unknown>) =>
      typeof json.name === "string" &&
      Array.isArray(json.tools) &&
      (json.tools as Array<{ name?: unknown }>).every((tool) => typeof tool.name === "string"),
  },
  {
    name: "/.well-known/x402",
    get: () => x402(),
    shape: (json: Record<string, unknown>) =>
      typeof json.version === "number" && Array.isArray(json.resources) && json.resources.length > 0,
  },
  {
    name: "/.well-known/agent-registration.json",
    get: () => agentRegistration(),
    shape: (json: Record<string, unknown>) =>
      typeof json.schema === "string" && typeof json.name === "string" && typeof json.url === "string",
  },
];

describe("apex discovery files", () => {
  for (const file of REQUIRED) {
    it(`serves ${file.name} as JSON with the documented shape`, async () => {
      const response = await file.get();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type") ?? "").toMatch(/application\/json/i);
      const json = (await response.json()) as Record<string, unknown>;
      expect(file.shape(json)).toBe(true);
    });
  }

  it("serves the mcp server card with transports", () => {
    expect(typeof mcpCard.name).toBe("string");
    expect(Array.isArray(mcpCard.transports)).toBe(true);
    expect(mcpCard.transports.length).toBeGreaterThan(0);
  });

  it("states the tool count the MCP package actually exports", () => {
    // The card's prose said "Nine MCP tools" while TOOL_NAMES held ten (#932). The numeral is generated
    // from that array; this reads the same source so the apex copy cannot outlive a tool being added.
    const source = readFileSync(new URL("../../../packages/mcp/src/tools.ts", import.meta.url), "utf8");
    const block = /export const TOOL_NAMES = \[([\s\S]*?)\];/.exec(source)?.[1] ?? "";
    const count = [...block.matchAll(/"([a-z0-9_]+)"/g)].length;
    expect(count).toBeGreaterThan(0);
    expect(mcpCard.description).toContain(`${count} MCP tools`);
  });
});
