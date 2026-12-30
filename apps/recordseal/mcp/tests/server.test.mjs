import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createMcpHandler } from "@modelcontextprotocol/server";
import { createServer, SERVER_NAME, SERVER_VERSION } from "../src/server.js";

const SAMPLE_ANSWER = {
  schema: "recordseal.answer.v1",
  answer: {
    status: "incomplete-coverage",
    facts: [],
    conclusion: null,
    coverage: {
      checked_sources: [],
      unchecked_sources: ["property", "court", "traffic", "sanctions", "registry"],
      limitations: ["No data source is ingested yet."],
    },
  },
  credits_used: 1,
  credits_remaining: 49,
  _provenance: {
    schema: "recordseal.receipt.v1",
    rid: "rsr_" + "a".repeat(24),
    iss: "recordseal.app",
    iat: "2026-12-30T00:00:00.000Z",
    exp: "2026-12-31T00:00:00.000Z",
    subject: { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" },
    answer_sha256: "b".repeat(64),
    sources: [],
    coverage: { checked_sources: [], unchecked_sources: ["property"], limitations: ["No data source is ingested yet."] },
    licence_check: { status: "no-sources-checked", sources: [] },
    signature: { alg: "EdDSA", kid: "recordseal-receipt-v1", value: "c".repeat(86) },
    jws: "eyJhbGciOiJFZERTQSIsImtpZCI6InJlY29yZHNlYWwtcmVjZWlwdC12MSJ9.eyJzY2hlbWEiOiJyZWNvcmRzZWFsLnJlY2VpcHQudjEifQ." + "c".repeat(86),
  },
};

/**
 * Call an MCP method through the SDK's HTTP handler and return the JSON-RPC result.
 * Mirrors packages/mcp/tests/tools.test.ts: the handler streams over SSE, so the frame
 * is read from the `data:` line.
 */
async function rpc(fetchImpl, method, params, options = {}) {
  const handler = createMcpHandler(() => createServer({ apiUrl: "http://127.0.0.1:8787", fetch: fetchImpl, ...options }));
  const res = await handler.fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
  const text = await res.text();
  const frame = text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("data: "));
  if (!frame) throw new Error(`no SSE frame: ${text.slice(0, 300)}`);
  return JSON.parse(frame.slice(6));
}

function fakeFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    return handler(url, init);
  };
  return { calls, fetchImpl };
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A writable temp dir: os.tmpdir() when allowed, else beside the test file. */
function tempDir() {
  try {
    return mkdtempSync(join(tmpdir(), "recordseal-key-"));
  } catch {
    return mkdtempSync(join(import.meta.dirname, "tmp-recordseal-key-"));
  }
}

test("tools/list advertises the RecordSeal tools with honest annotations", async () => {
  const { fetchImpl } = fakeFetch(() => jsonResponse(200, {}));
  const response = await rpc(fetchImpl, "tools/list", {});
  const names = response.result.tools.map((tool) => tool.name);
  assert.deepEqual(names.sort(), ["get_trial_key", "recordseal_query_entity", "recordseal_trial_key"].sort());
  for (const tool of response.result.tools) {
    assert.equal(tool.annotations.readOnlyHint, false, `${tool.name} spends or creates state, so it is not read-only`);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.openWorldHint, true);
    assert.ok(tool.description.length > 50);
  }
});

test("recordseal_trial_key keeps the published name and returns the key without writing a file", async () => {
  const key = `rsk_${"f".repeat(48)}`;
  const { calls, fetchImpl } = fakeFetch((url) => {
    assert.equal(url, "http://127.0.0.1:8787/v1/keys/trial");
    return jsonResponse(201, { api_key: key, credits: 50, trial: true });
  });
  const dir = tempDir();
  const keyFile = join(dir, "api_key");
  try {
    const response = await rpc(fetchImpl, "tools/call", { name: "recordseal_trial_key", arguments: {} }, { keyFile });
    assert.equal(response.result.isError, undefined);
    const payload = JSON.parse(response.result.content[0].text);
    assert.equal(payload.api_key, key);
    assert.equal(payload.credits, 50);
    assert.equal(calls.length, 1);
    assert.throws(() => statSync(keyFile), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("get_trial_key posts to the trial endpoint, returns the key once and writes it to a 0600 file", async () => {
  const key = `rsk_${"d".repeat(48)}`;
  const { calls, fetchImpl } = fakeFetch((url) => {
    assert.equal(url, "http://127.0.0.1:8787/v1/keys/trial");
    return jsonResponse(201, { api_key: key, credits: 50, trial: true });
  });
  const dir = tempDir();
  const keyFile = join(dir, "nested", "api_key");
  try {
    const response = await rpc(
      fetchImpl,
      "tools/call",
      { name: "get_trial_key", arguments: { email: "agent@example.com", use_case: "test" } },
      { keyFile },
    );
    assert.equal(response.result.isError, undefined);
    const payload = JSON.parse(response.result.content[0].text);
    assert.equal(payload.credits, 50);
    assert.match(payload.api_key, /^rsk_[0-9a-f]{48}$/);
    assert.equal(payload.saved_to, keyFile);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].init.headers.authorization, undefined);
    assert.deepEqual(calls[0].body, { email: "agent@example.com", use_case: "test" });

    // The key is written locally as plain text and the file is readable only by its owner.
    assert.equal(readFileSync(keyFile, "utf8"), `${key}\n`);
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
    assert.equal(statSync(join(dir, "nested")).mode & 0o777, 0o700);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("get_trial_key tightens the mode of an existing key file to 0600", async () => {
  const key = `rsk_${"c".repeat(48)}`;
  const { fetchImpl } = fakeFetch(() => jsonResponse(201, { api_key: key, credits: 50, trial: true }));
  const dir = tempDir();
  const keyFile = join(dir, "api_key");
  try {
    writeFileSync(keyFile, "old", { mode: 0o644 });
    chmodSync(keyFile, 0o644);
    const response = await rpc(fetchImpl, "tools/call", { name: "get_trial_key", arguments: {} }, { keyFile });
    assert.equal(response.result.isError, undefined);
    assert.equal(readFileSync(keyFile, "utf8"), `${key}\n`);
    assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("get_trial_key does not write a file when the trial endpoint fails", async () => {
  const { fetchImpl } = fakeFetch(() =>
    jsonResponse(503, { error: { code: "storage_unavailable", message: "Key storage is not configured." } }),
  );
  const dir = tempDir();
  const keyFile = join(dir, "api_key");
  try {
    const response = await rpc(fetchImpl, "tools/call", { name: "get_trial_key", arguments: {} }, { keyFile });
    assert.equal(response.result.isError, true);
    const payload = JSON.parse(response.result.content[0].text);
    assert.equal(payload.error.status, 503);
    assert.throws(() => statSync(keyFile), /ENOENT/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("recordseal_query_entity forwards the key and returns the answer with its receipt", async () => {
  const key = `rsk_${"e".repeat(48)}`;
  const { calls, fetchImpl } = fakeFetch((url, init) => {
    assert.equal(url, "http://127.0.0.1:8787/v1/query/entity");
    assert.equal(init.headers.authorization, `Bearer ${key}`);
    return jsonResponse(200, SAMPLE_ANSWER);
  });
  const response = await rpc(fetchImpl, "tools/call", {
    name: "recordseal_query_entity",
    arguments: { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer", api_key: key },
  });
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.schema, "recordseal.answer.v1");
  assert.equal(payload.answer.status, "incomplete-coverage");
  assert.equal(payload.answer.conclusion, null);
  assert.equal(payload._provenance.signature.alg, "EdDSA");
  assert.deepEqual(calls[0].body, { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" });
});

test("a missing API key is a tool error with a code, not a crash", async () => {
  const { calls, fetchImpl } = fakeFetch(() => jsonResponse(200, SAMPLE_ANSWER));
  const previous = process.env.RECORDSEAL_API_KEY;
  delete process.env.RECORDSEAL_API_KEY;
  try {
    const response = await rpc(fetchImpl, "tools/call", {
      name: "recordseal_query_entity",
      arguments: { entity: "parcel", id: "3924181007" },
    });
    assert.equal(response.result.isError, true);
    const payload = JSON.parse(response.result.content[0].text);
    assert.equal(payload.error.code, "missing_api_key");
    assert.equal(calls.length, 0, "no network call is made without a key");
  } finally {
    if (previous !== undefined) process.env.RECORDSEAL_API_KEY = previous;
  }
});

test("an API 402 is surfaced as an error with the API's code", async () => {
  const { fetchImpl } = fakeFetch(() =>
    jsonResponse(402, { error: { code: "insufficient_credits", message: "The trial balance is exhausted." } }),
  );
  const response = await rpc(fetchImpl, "tools/call", {
    name: "recordseal_query_entity",
    arguments: { entity: "parcel", id: "3924181007", api_key: `rsk_${"f".repeat(48)}` },
  });
  assert.equal(response.result.isError, true);
  const payload = JSON.parse(response.result.content[0].text);
  assert.equal(payload.error.status, 402);
  assert.equal(payload.error.code, "insufficient_credits");
  assert.match(payload.error.message, /HTTP 402/);
});

test("server identity is the package name and version", () => {
  assert.equal(SERVER_NAME, "recordseal");
  assert.equal(SERVER_VERSION, JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version);
});
