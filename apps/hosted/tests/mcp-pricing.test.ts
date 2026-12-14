import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

/**
 * #983 on the hosted surface. The stdio test in `packages/mcp` proves the shared registration
 * attaches the pricing record; this one proves the Worker's `/mcp` serves it and states the
 * provenance in `initialize`, because the hosted surface builds its own `McpServer`.
 */

const env = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:8453",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

type Tool = {
  name: string;
  _meta?: Record<string, unknown>;
};

function parseSse<T>(text: string): T {
  const line = text
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith("data: "));
  return JSON.parse(line ? line.slice("data: ".length) : text) as T;
}

async function call<T>(method: string, id: number): Promise<T> {
  const app = createApp(env as never, { protect: false });
  const res = await app.request(
    "/mcp",
    {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }),
    },
    env as never,
  );
  expect(res.status).toBe(200);
  return parseSse<T>(await res.text());
}

describe("/mcp pricing metadata", () => {
  it("states the pricing provenance in initialize instructions", async () => {
    const app = createApp(env as never, { protect: false });
    const res = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
          },
        }),
      },
      env as never,
    );
    const body = parseSse<{ result?: { instructions?: string } }>(await res.text());
    expect(body.result?.instructions).toContain("USDC on Base per call");
    expect(body.result?.instructions).toContain("demo value, not a live store record");
    expect(body.result?.instructions).toContain("scope.per_payment");
    expect(body.result?.instructions).toContain("$20.00 per 24h");
  });

  it("attaches the price and cap to every tool in tools/list", async () => {
    const body = await call<{ result?: { tools?: Tool[] } }>("tools/list", 2);
    const tools = body.result?.tools ?? [];
    expect(tools.length).toBe(10);
    for (const tool of tools) {
      expect(tool._meta, `${tool.name} _meta`).toBeDefined();
      expect(tool._meta!["paystage.pricing"], `${tool.name} pricing`).toBeDefined();
    }
    const gate = tools.find((tool) => tool.name === "evaluate_mcp_payment")!;
    expect(gate._meta!["paystage.pricing"]).toMatchObject({
      priceUsd: 0.002,
      priceUsdText: "0.002",
      priceUnit: "per call",
      currency: "USDC",
      chain: "Base",
      capUsd: 20,
      capWindow: "24h",
      perPaymentCapUsd: 2,
    });
    const freeTool = tools.find((tool) => tool.name === "decode_payment_required")!;
    expect(freeTool._meta!["paystage.pricing"]).toEqual({ free: true });
  });
});
