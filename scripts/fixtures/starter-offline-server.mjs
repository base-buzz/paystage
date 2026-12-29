#!/usr/bin/env node
/**
 * A deterministic, offline stand-in for the two endpoints `starter/check.mjs` calls.
 *
 * It listens on 127.0.0.1 and answers the MCP `initialize` / `tools/list` handshake with the ten
 * published tool names, and `POST /v1/evaluate_mcp_payment` with the `do_not_pay` verdict the
 * starter asserts for a 12.5 USDC ask against a 0.05 cap. The starter's URLs are overridable
 * (`PAYSTAGE_STARTER_MCP_URL`, `PAYSTAGE_STARTER_API_URL`), so CI can prove the starter script's
 * parsing and assertions without touching the live hosts.
 *
 *   node scripts/fixtures/starter-offline-server.mjs            # prints the two URLs, serves until killed
 */
import { createServer } from "node:http";

export const STARTER_TOOLS = [
  "evaluate_mcp_payment",
  "list_outstanding_auths",
  "evaluate_outstanding_auths",
  "evaluate_hip3_trade",
  "evaluate_velocity",
  "verify_receipt",
  "decode_payment_required",
  "validate_policy",
  "evaluate_batch",
  "request_testnet_funds",
];

export const STARTER_VERDICT = {
  decision: "do_not_pay",
  reasons: ["amount 12.5 USDC exceeds max_amount 0.05 USDC"],
  summary: "Decision: do_not_pay. No acceptable payment option.",
};

export function createStarterFixtureServer() {
  return createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", () => {
      if (req.url === "/mcp" && req.method === "POST") {
        let msg = null;
        try { msg = JSON.parse(body); } catch { /* malformed body: answer an error below */ }
        if (msg?.method === "initialize") {
          res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "offline-fixture-session" });
          res.end(JSON.stringify({
            jsonrpc: "2.0", id: msg.id,
            result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "paystage", version: "offline-fixture" } },
          }));
          return;
        }
        if (msg?.method === "tools/list") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            jsonrpc: "2.0", id: msg.id,
            result: { tools: STARTER_TOOLS.map((name) => ({ name })) },
          }));
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "offline fixture: unknown method" } }));
        return;
      }
      if (req.url === "/v1/evaluate_mcp_payment" && req.method === "POST") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(STARTER_VERDICT));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "offline fixture: not found" }));
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = createStarterFixtureServer();
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    console.log(`PAYSTAGE_STARTER_MCP_URL=http://127.0.0.1:${port}/mcp`);
    console.log(`PAYSTAGE_STARTER_API_URL=http://127.0.0.1:${port}`);
  });
}
