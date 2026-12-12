#!/usr/bin/env node
/**
 * Does the deployed server card name the tools the deployed `/mcp` actually serves?
 *
 * Smithery's scanner reads `/.well-known/mcp/server-card.json` instead of probing the endpoint, so a
 * card that lags the server is a listing that advertises tools an agent cannot call — and a missing
 * card sends the scanner back to a probe that may not complete. This check reads both live and states
 * the difference by name, in either direction.
 *
 *   node scripts/check-server-card-live.mjs
 *
 * Exit 0 card and endpoint agree · 10 they disagree or the card is invalid · 11 a host could not be read.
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
try {
  const res = await fetch(CARD_URL, {
    headers: { accept: "application/json", ...(await provenanceHeaders("own-probe")) },
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  if (!/application\/json/i.test(res.headers.get("content-type") ?? "")) {
    throw new Error(`content-type is ${res.headers.get("content-type") ?? "absent"}`);
  }
  card = await res.json();
} catch (error) {
  console.error(`server-card: could not read ${CARD_URL} — ${String(error).slice(0, 90)}`);
  process.exit(11);
}

const cardNames = Array.isArray(card?.tools)
  ? card.tools.map((tool) => tool?.name).filter((name) => typeof name === "string" && name.length > 0)
  : [];
const serverInfo = card?.serverInfo;
const problems = [];
if (typeof serverInfo?.name !== "string" || serverInfo.name.length === 0) problems.push("serverInfo.name is missing");
if (typeof serverInfo?.version !== "string" || serverInfo.version.length === 0) problems.push("serverInfo.version is missing");
if (cardNames.length === 0) problems.push("tools is empty or has no named entries");
if (cardNames.length > 0 && new Set(cardNames).size !== cardNames.length) problems.push("tools repeats a name");

let init;
let served;
try {
  init = await rpc({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "check-server-card", version: "1" } },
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
