#!/usr/bin/env node
/**
 * Does the deployed server card match the deployed `/mcp` — identity, protocol version and tools?
 *
 * A registry scanner reads `/.well-known/mcp/server-card.json` instead of probing the endpoint, so a
 * card that lags the server is a listing that advertises tools an agent cannot call. The path and
 * field set are SEP-1649 (https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1649),
 * fetched 2026-12-14; `apps/hosted/tests/server-card.test.ts` checks the same contract on a local
 * listener, and this script checks the public host. The difference is stated by name, in either direction.
 *
 *   node scripts/check-server-card-live.mjs
 *
 * Exit 0 card and endpoint agree · 10 they disagree or the card is invalid · 11 a host could not be read.
 * This is a live network read, so it belongs in pipeline-status, not CI.
 */
import { provenanceHeaders } from "../packages/loadgen/src/provenance.mjs";

const CARD_URL = "https://api.paystage.xyz/.well-known/mcp/server-card.json";
const MCP_URL = "https://api.paystage.xyz/mcp";

/** Streamable HTTP answers as server-sent events; one `data:` line per message. */
const rpc = async (payload) => {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(await provenanceHeaders("own-probe")),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  const line = text.split("\n").find((entry) => entry.startsWith("data: "));
  if (!line) throw new Error(`no data line (HTTP ${res.status})`);
  return JSON.parse(line.slice(6));
};

let card;
let cardText;
try {
  const res = await fetch(CARD_URL, {
    headers: { accept: "application/json", ...(await provenanceHeaders("own-probe")) },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (!/^application\/json/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error(`content-type is ${res.headers.get("content-type") ?? "absent"}`);
  }
  if (res.headers.get("access-control-allow-origin") !== "*") {
    throw new Error("CORS: access-control-allow-origin is not *");
  }
  cardText = await res.text();
  card = JSON.parse(cardText);
} catch (error) {
  console.error(`server-card: could not read ${CARD_URL} — ${String(error).slice(0, 90)}`);
  process.exit(11);
}

const cardNames = Array.isArray(card?.tools)
  ? card.tools.map((tool) => tool?.name).filter((name) => typeof name === "string" && name.length > 0)
  : [];
const serverInfo = card?.serverInfo;
const problems = [];
// SEP-1649 (fetched 2026-12-14): $schema, version and protocolVersion are required strings.
if (typeof card?.$schema !== "string" || card.$schema.length === 0) problems.push("$schema is missing");
if (typeof card?.version !== "string" || card.version.length === 0) problems.push("version is missing");
if (typeof card?.protocolVersion !== "string" || card.protocolVersion.length === 0) problems.push("protocolVersion is missing");
if (typeof serverInfo?.name !== "string" || serverInfo.name.length === 0) problems.push("serverInfo.name is missing");
if (typeof serverInfo?.version !== "string" || serverInfo.version.length === 0) problems.push("serverInfo.version is missing");
if (card?.transport?.type !== "streamable-http") problems.push("transport.type is not streamable-http");
if (card?.transport?.endpoint !== "/mcp") problems.push(`transport.endpoint is ${String(card?.transport?.endpoint)}`);
if (typeof card?.authentication?.required !== "boolean") problems.push("authentication.required is not a boolean");
if (cardNames.length === 0) problems.push("tools is empty or has no named entries");
if (cardNames.length > 0 && new Set(cardNames).size !== cardNames.length) problems.push("tools repeats a name");

// The card is public. A key, a token or an internal host reaching it is a leak, not a style issue.
const FORBIDDEN = [
  /sk_(?:live|test)_/i,
  /service_role/i,
  /SUPABASE/i,
  /CDP_API/i,
  /PRIVATE KEY/i,
  /Bearer\s+[A-Za-z0-9._-]+/,
  /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)\b/,
  /\.internal\b|\.local\b/i,
];
for (const pattern of FORBIDDEN) {
  if (pattern.test(cardText)) problems.push(`card leaks a value matching ${pattern}`);
}

let init;
let served;
try {
  /**
   * Ask for the protocol version the card advertises, not a hard-coded older one. MCP negotiates the
   * requested version when the server supports it, so initializing with `2024-11-05` made the
   * endpoint answer `2024-11-05` and the card look stale even though it advertised `2025-06-18`.
   * Requesting the card's own version proves the endpoint actually negotiates what it publishes:
   * an unsupported value makes the server answer a different version, which the comparison below
   * reports as drift.
   */
  const cardProtocolVersion =
    typeof card?.protocolVersion === "string" && card.protocolVersion.length > 0 ? card.protocolVersion : "2025-06-18";
  init = await rpc({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: cardProtocolVersion,
      capabilities: {},
      clientInfo: { name: "check-server-card", version: "1" },
    },
  });
  if (!init?.result?.serverInfo) throw new Error("initialize returned no serverInfo");
  const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  served = (list?.result?.tools ?? []).map((tool) => tool.name).filter((name) => typeof name === "string");
} catch (error) {
  console.error(`server-card: could not read ${MCP_URL} — ${String(error).slice(0, 90)}`);
  process.exit(11);
}

// The card restates the session's identity, so a version that differs is the same drift as a tool.
if (serverInfo?.name !== init.result.serverInfo.name) {
  problems.push(`serverInfo.name is ${serverInfo?.name ?? "absent"}, endpoint says ${init.result.serverInfo.name}`);
}
if (serverInfo?.version !== init.result.serverInfo.version) {
  problems.push(`serverInfo.version is ${serverInfo?.version ?? "absent"}, endpoint says ${init.result.serverInfo.version}`);
}
if (card?.protocolVersion !== init.result.protocolVersion) {
  problems.push(`protocolVersion is ${card?.protocolVersion ?? "absent"}, endpoint negotiates ${init.result.protocolVersion}`);
}

const missing = served.filter((name) => !cardNames.includes(name));
const extra = cardNames.filter((name) => !served.includes(name));
if (missing.length) problems.push(`card is missing: ${missing.join(", ")}`);
if (extra.length) problems.push(`card names tools the endpoint does not serve: ${extra.join(", ")}`);

if (problems.length) {
  console.error(`server-card: ${problems.join("; ")}`);
  process.exit(10);
}

console.log(
  `server-card: ${init.result.serverInfo.name} v${init.result.serverInfo.version} card names all ${served.length} tool(s), matching the live tools/list`,
);
