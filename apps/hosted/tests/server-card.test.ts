import { describe, it, expect } from "vitest";
import { createApp } from "../src/app.js";
import { MCP_SERVER_CARD_CACHE_CONTROL, MCP_SERVER_CARD_PATH } from "../src/routes/well-known-mcp.js";

/**
 * `/.well-known/mcp/server-card.json` (#932).
 *
 * Smithery's scanner reads this static card instead of probing `/mcp`, so the card must agree with
 * the endpoint it describes. This is the runtime half: the card names exactly the tools a live
 * `tools/list` returns, and its `serverInfo` is the one `initialize` reports. The live half is
 * `scripts/check-server-card-live.mjs`, which the monitor runs against the deployed hosts.
 */
const env = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:8453",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

const app = createApp(env as never, { protect: false });

/** Streamable HTTP answers as server-sent events; the JSON payload is the `data:` line. */
async function rpc(body: Record<string, unknown>): Promise<Record<string, any>> {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data: "));
  if (!line) throw new Error(`no data line in /mcp response (HTTP ${res.status})`);
  return JSON.parse(line.slice(6)) as Record<string, any>;
}

describe("MCP server card", () => {
  it("serves a valid server card with the same serverInfo and tools as the live endpoint", async () => {
    const res = await app.request(MCP_SERVER_CARD_PATH);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/application\/json/i);
    expect(res.headers.get("cache-control")).toBe(MCP_SERVER_CARD_CACHE_CONTROL);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const card = (await res.json()) as {
      serverInfo?: { name?: unknown; version?: unknown };
      tools?: Array<{ name?: unknown }>;
    };

    // Smithery requires `serverInfo`; both fields must be real strings, not placeholders.
    expect(typeof card.serverInfo?.name).toBe("string");
    expect(typeof card.serverInfo?.version).toBe("string");
    expect((card.serverInfo?.name as string).length).toBeGreaterThan(0);
    expect((card.serverInfo?.version as string).length).toBeGreaterThan(0);

    expect(Array.isArray(card.tools)).toBe(true);
    const cardNames = (card.tools ?? []).map((tool) => tool.name);
    expect(cardNames.every((name) => typeof name === "string" && name.length > 0)).toBe(true);
    expect(cardNames.length).toBeGreaterThan(0);
    // A duplicate name is a card bug even if the set comparison below would hide it.
    expect(new Set(cardNames).size).toBe(cardNames.length);

    // The endpoint's own answer, not a fixture and not a typed list.
    const init = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "card-test", version: "1" } },
    });
    expect(card.serverInfo?.name).toBe(init.result?.serverInfo?.name);
    expect(card.serverInfo?.version).toBe(init.result?.serverInfo?.version);

    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const liveNames = ((list.result?.tools ?? []) as Array<{ name: string }>).map((tool) => tool.name);

    // Set equality in both directions: a tool missing from the card understates the server, and a
    // name the endpoint does not serve sends a scanner to a tool that cannot be called.
    expect(new Set(cardNames)).toEqual(new Set(liveNames));
  });
});
