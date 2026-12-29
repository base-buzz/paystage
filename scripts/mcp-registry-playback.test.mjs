import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRpcBody } from "./mcp-registry-playback.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const keepaliveFixture = readFileSync(join(ROOT, "scripts/fixtures/mcp-playback-sse-keepalive.txt"), "utf8");

test("#2151: a body beginning with ': keepalive' then 'event: message' / 'data: {...}' parses", () => {
  const body = keepaliveFixture;
  assert.deepEqual(parseRpcBody(body), {
    result: {
      protocolVersion: "2025-06-18",
      capabilities: { tools: { listChanged: true } },
      serverInfo: { name: "paystage", version: "2026.11.14" },
    },
    jsonrpc: "2.0",
    id: 1,
  });
});

test("#2151: the committed keepalive fixture has a leading comment and passes", () => {
  assert.ok(keepaliveFixture.startsWith(": keepalive"));
  const parsed = parseRpcBody(keepaliveFixture);
  assert.equal(parsed.result.serverInfo.name, "paystage");
});

test("#2151: comment lines between events and CRLF line endings are ignored", () => {
  const body = ": ping\r\n\r\nevent: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"ok\":true}}\r\n\r\n: keepalive\r\n";
  assert.deepEqual(parseRpcBody(body), { jsonrpc: "2.0", id: 3, result: { ok: true } });
});

test("#2151: a leading comment-only event followed by a result event returns the result", () => {
  const body = ": keepalive\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}\n\nevent: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"tools\":[]}}\n\n";
  assert.deepEqual(parseRpcBody(body), { jsonrpc: "2.0", id: 2, result: { tools: [] } });
});

test("#2151: a plain JSON body still parses", () => {
  assert.deepEqual(parseRpcBody('{"jsonrpc":"2.0","id":1,"result":{"ok":true}}'), {
    jsonrpc: "2.0",
    id: 1,
    result: { ok: true },
  });
});

test("#2151: event: without any data: line fails clearly instead of returning undefined", () => {
  assert.throws(() => parseRpcBody("event: message\n\n"), /no data: line/);
});
