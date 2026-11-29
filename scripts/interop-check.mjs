#!/usr/bin/env node
/**
 * Two MCP servers, one client session, no SDK.
 *
 * The claim worth testing is not "our server works" — that is the canary's job. It is that our server
 * coexists with Base's own agent surface in the same session, which is what an integrating agent does. The
 * original plan named `base-mcp`; that package is deprecated ("[DEPRECATED] See docs.base.org/ai-agents") and
 * Base's current MCP server is the docs server at docs.base.org/mcp.
 *
 * Speaks the protocol directly rather than through a client library: @modelcontextprotocol/core v2 exports no
 * client, and a check that needs a dependency to run is a check that stops running.
 *
 *   node scripts/interop-check.mjs
 *
 * Exit 0 both answered and both answered a call · 10 one did not.
 *
 * What "interop" has to mean, from row #530: not just two tool lists side by side, but one call answered by each in the same
 * session. A list proves the handshake; a call proves the transport, the session id and the JSON-RPC plumbing that an
 * integrating agent actually uses. The transcript is printed on failure so the failing frame is in the output rather than in
 * somebody's reproduction.
 */
/**
 * The expected count is read from the source, never written here: a literal 9 said "PASS(unexpected)" for a day after the
 * tenth tool shipped, which is a check that has stopped checking while still printing PASS.
 */
const TOOL_SOURCE = new URL("../packages/mcp/src/tools.ts", import.meta.url);
const EXPECTED_TOOLS = (() => {
  const src = readFileSync(TOOL_SOURCE, "utf8");
  const block = src.slice(src.indexOf("export const TOOL_NAMES"), src.indexOf("] as const", src.indexOf("export const TOOL_NAMES")));
  return [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
})();

import { readFileSync } from "node:fs";

const SERVERS = [
  {
    name: "paystage",
    url: "https://api.paystage.xyz/mcp",
    // Read-only and argument-free: the check must not need a payment to prove a transport works.
    call: { name: "list_outstanding_auths", arguments: {} },
  },
  {
    name: "base-docs",
    url: "https://docs.base.org/mcp",
    call: { name: "search_base_documentation", arguments: { query: "x402 payments" } },
  },
];

const transcript = [];

async function handshake(url) {
  const init = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "x-paystage-source": "our-probe",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "paystage-interop", version: "1.0.0" },
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!init.ok) throw new Error(`initialize HTTP ${init.status}`);
  const sessionId = init.headers.get("mcp-session-id") ?? "";
  await init.text();

  const list = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(sessionId ? { "mcp-session-id": sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!list.ok) throw new Error(`tools/list HTTP ${list.status}`);
  const raw = await list.text();
  const payload = raw.includes("data: ") ? raw.slice(raw.indexOf("data: ") + 6) : raw;
  const parsed = JSON.parse(payload.split("\n")[0]);
  const tools = (parsed.result?.tools ?? []).map((t) => t.name);
  if (tools.length === 0) throw new Error("tools/list returned no tools");
  return { tools, sessionId };
}

/** One tool call over the same session. The response must be JSON-RPC with a result, not an error envelope. */
async function callTool(server, session) {
  const res = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(session.sessionId ? { "mcp-session-id": session.sessionId } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: server.call }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`tools/call HTTP ${res.status}`);
  const raw = await res.text();
  transcript.push(`${server.name} tools/call -> ${raw.slice(0, 400)}`);
  const payload = raw.includes("data: ") ? raw.slice(raw.indexOf("data: ") + 6) : raw;
  const parsed = JSON.parse(payload.split("\n")[0]);
  if (parsed.error) throw new Error(`tools/call returned JSON-RPC error: ${JSON.stringify(parsed.error).slice(0, 160)}`);
  const result = parsed.result;
  if (!result || !Array.isArray(result.content)) throw new Error("tools/call result has no content array");
  return result.content.length;
}

const results = [];
const problems = [];

await Promise.all(
  SERVERS.map(async (server) => {
    try {
      const session = await handshake(server.url);
      const contentParts = await callTool(server, session);
      results.push({ ...server, tools: session.tools, contentParts });
    } catch (error) {
      problems.push(`${server.name} (${server.url}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }),
);

for (const r of results.sort((a, b) => a.name.localeCompare(b.name))) {
  const shown = r.tools.slice(0, 3).join(", ") + (r.tools.length > 3 ? "…" : "");
  console.log(`  ${r.name.padEnd(10)} ${String(r.tools.length).padStart(2)} tools  ${shown}  · call -> ${r.contentParts} part(s)`);
}

if (problems.length > 0) {
  for (const p of problems) console.log(`  UNREACHABLE ${p}`);
  for (const line of transcript) console.log(`  transcript ${line}`);
  console.log("interop: FAIL");
  process.exit(10);
}

const ours = results.find((r) => r.name === "paystage");
const missing = EXPECTED_TOOLS.filter((t) => !(ours?.tools ?? []).includes(t));
if (missing.length > 0) {
  console.log(`  MISSING ${missing.join(", ")} — declared in packages/mcp/src/tools.ts but not advertised by the deployed server`);
  console.log("interop: FAIL — the endpoint is behind the source");
  process.exit(10);
}
console.log(
  `interop: PASS — one session, both servers; ${ours.tools.length} PayStage tools beside Base's docs server, one call answered by each`,
);
