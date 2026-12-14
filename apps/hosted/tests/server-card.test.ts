import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { serve, type ServerType } from "@hono/node-server";
import { TOOL_NAMES } from "@paystage/mcp/tools";
import { createApp } from "../src/app.js";
import {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_CARD_CACHE_CONTROL,
  MCP_SERVER_CARD_PATH,
  MCP_SERVER_CARD_SCHEMA_PATH,
  MCP_SERVER_CARD_SCHEMA_URL,
  MCP_SERVER_CARD_VERSION,
} from "../src/routes/well-known-mcp.js";

/**
 * `/.well-known/mcp/server-card.json` (#932).
 *
 * This is the conformance test the backlog row asks for: it starts a real HTTP listener and fetches
 * the deployed path over the socket, rather than calling the Hono app in memory. A registry scanner
 * sees `status`, `content-type`, CORS and cache headers — so this test checks them on the wire, not
 * in a handler's return value.
 *
 * The card's job is to describe the server without connecting. If it disagrees with `/mcp`, the card
 * is wrong, not the endpoint: `serverInfo`, `protocolVersion` and every tool name are compared against
 * the endpoint's own `initialize` and `tools/list` answers, in both directions.
 */
const env = {
  PAYSTAGE_PAYTO: "0x000000000000000000000000000000000000dEaD",
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: "eip155:8453",
  FACILITATOR_URL: "https://x402.org/facilitator",
  FREE_TIER_ENABLED: "false",
};

let server: ServerType | undefined;
let base = "";

beforeAll(async () => {
  const app = createApp(env as never, { protect: false });
  const port = await new Promise<number>((resolve, reject) => {
    const listener = serve({ fetch: (request) => app.fetch(request), port: 0 }, (info) => resolve(info.port));
    listener.on("error", reject);
    server = listener;
  });
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    if (!server) return resolve();
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

type RpcAnswer = { json: Record<string, any>; sessionId: string | null };

/** Streamable HTTP answers as server-sent events; the JSON payload is the `data:` line. */
async function rpc(body: Record<string, unknown>, sessionId?: string | null): Promise<RpcAnswer> {
  const res = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify(body),
  });
  const nextSession = res.headers.get("mcp-session-id") ?? sessionId ?? null;
  const text = await res.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data: "));
  if (!line) throw new Error(`no data line in /mcp response (HTTP ${res.status})`);
  return { json: JSON.parse(line.slice(6)) as Record<string, any>, sessionId: nextSession };
}

describe("MCP server card conformance", () => {
  it("serves the registry path on a running instance with the SEP-1649 fields", async () => {
    const res = await fetch(`${base}${MCP_SERVER_CARD_PATH}`, { headers: { accept: "application/json" } });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/^application\/json/i);
    expect(res.headers.get("cache-control")).toBe(MCP_SERVER_CARD_CACHE_CONTROL);
    // SEP-1649 requires CORS so browser-based clients can read the card.
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toBe("GET");
    expect(res.headers.get("access-control-allow-headers")).toBe("Content-Type");

    const card = (await res.json()) as Record<string, any>;

    expect(card.$schema).toBe(MCP_SERVER_CARD_SCHEMA_URL);
    expect(card.version).toBe(MCP_SERVER_CARD_VERSION);
    expect(card.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(typeof card.serverInfo?.name).toBe("string");
    expect(card.serverInfo.name.length).toBeGreaterThan(0);
    expect(typeof card.serverInfo?.version).toBe("string");
    expect(card.serverInfo.version.length).toBeGreaterThan(0);
    expect(card.transport?.type).toBe("streamable-http");
    expect(card.transport?.endpoint).toBe("/mcp");
    expect(typeof card.description).toBe("string");
    expect(card.authentication).toEqual({ required: false, schemes: [] });

    expect(Array.isArray(card.tools)).toBe(true);
    const cardNames = (card.tools as Array<{ name?: unknown }>).map((tool) => tool.name);
    expect(cardNames.every((name) => typeof name === "string" && name.length > 0)).toBe(true);
    // A duplicate name is a card bug even if a set comparison below would hide it.
    expect(new Set(cardNames).size).toBe(cardNames.length);
    // The manifest is the single source of truth, so the card must name exactly its tools.
    expect(new Set(cardNames)).toEqual(new Set(TOOL_NAMES));
    expect(cardNames.length).toBe(TOOL_NAMES.length);
  });

  it("publishes the schema its $schema points at, and the card satisfies its required fields", async () => {
    const res = await fetch(`${base}${MCP_SERVER_CARD_SCHEMA_PATH}`);

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type") ?? "").toMatch(/^application\/json/i);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");

    const schema = (await res.json()) as { required?: string[]; properties?: Record<string, unknown> };
    expect(Array.isArray(schema.required)).toBe(true);
    expect(schema.required?.length).toBeGreaterThan(0);

    const cardRes = await fetch(`${base}${MCP_SERVER_CARD_PATH}`);
    const card = (await cardRes.json()) as Record<string, unknown>;
    for (const field of schema.required ?? []) {
      expect(card, `card is missing required field ${field}`).toHaveProperty(field);
      expect(schema.properties, `schema does not describe ${field}`).toHaveProperty(field);
    }
  });

  it("agrees with the endpoint's own serverInfo, protocol version and tools/list", async () => {
    const cardRes = await fetch(`${base}${MCP_SERVER_CARD_PATH}`);
    const card = (await cardRes.json()) as Record<string, any>;

    const init = await rpc({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "card-conformance", version: "1" },
      },
    });

    expect(card.serverInfo?.name).toBe(init.json.result?.serverInfo?.name);
    expect(card.serverInfo?.version).toBe(init.json.result?.serverInfo?.version);
    expect(card.protocolVersion).toBe(init.json.result?.protocolVersion);

    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, init.sessionId);
    const liveNames = ((list.json.result?.tools ?? []) as Array<{ name: string }>).map((tool) => tool.name);
    const cardNames = (card.tools as Array<{ name: string }>).map((tool) => tool.name);

    // Set equality in both directions: a tool missing from the card understates the server, and a
    // name the endpoint does not serve sends a scanner to a tool that cannot be called.
    expect(new Set(cardNames)).toEqual(new Set(liveNames));
    expect(cardNames.length).toBe(liveNames.length);
  });

  it("returns static bytes and no secrets", async () => {
    const first = await fetch(`${base}${MCP_SERVER_CARD_PATH}`);
    const second = await fetch(`${base}${MCP_SERVER_CARD_PATH}`);
    const firstBody = await first.text();
    const secondBody = await second.text();

    // Generated at build time, not a per-request fan-out: two reads are byte-identical.
    expect(secondBody).toBe(firstBody);

    // A discovery file is public. Nothing the Worker holds may reach it: no key material, no
    // service-role token, no internal host, and not even the configured payTo address.
    const forbidden: ReadonlyArray<[string, RegExp]> = [
      ["a live/test secret key", /sk_(?:live|test)_/i],
      ["a service-role key", /service_role/i],
      ["Supabase credentials", /SUPABASE/i],
      ["CDP credentials", /CDP_API/i],
      ["a private key", /PRIVATE KEY/i],
      ["a bearer token", /Bearer\s+[A-Za-z0-9._-]+/],
      ["an internal hostname", /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/],
      ["an internal-only name", /\.internal\b|\.local\b/i],
      ["the configured payTo address", new RegExp(env.PAYSTAGE_PAYTO, "i")],
    ];
    for (const [what, pattern] of forbidden) {
      expect(firstBody, `card leaks ${what}`).not.toMatch(pattern);
    }
  });
});
