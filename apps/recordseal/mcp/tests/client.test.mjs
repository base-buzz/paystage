import assert from "node:assert/strict";
import { test } from "node:test";

import { apiBaseUrl, issueTrialKey, queryEntity, RecordSealApiError } from "../src/client.js";

function responder(status, body) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

test("issueTrialKey posts to /v1/keys/trial with no API key and returns the body", async () => {
  const { calls, fetchImpl } = responder(201, { api_key: "rsk_x", credits: 50 });
  const result = await issueTrialKey({ email: "agent@example.com", use_case: "underwriting" }, { apiUrl: "http://127.0.0.1:8787/", fetch: fetchImpl });
  assert.equal(result.credits, 50);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8787/v1/keys/trial");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.authorization, undefined);
  assert.deepEqual(JSON.parse(calls[0].init.body), { email: "agent@example.com", use_case: "underwriting" });
});

test("queryEntity sends the API key as a bearer token and only the allowed fields", async () => {
  const { calls, fetchImpl } = responder(200, { schema: "recordseal.answer.v1" });
  await queryEntity(
    { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer", api_key: "rsk_" + "a".repeat(48) },
    { apiUrl: "http://127.0.0.1:8787", fetch: fetchImpl },
  );
  assert.equal(calls[0].url, "http://127.0.0.1:8787/v1/query/entity");
  assert.equal(calls[0].init.headers.authorization, `Bearer rsk_${"a".repeat(48)}`);
  assert.deepEqual(JSON.parse(calls[0].init.body), { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" });
});

test("no API key is refused before any network call", async () => {
  let called = false;
  const fetchImpl = async () => {
    called = true;
    return new Response("{}");
  };
  await assert.rejects(
    () => queryEntity({ entity: "parcel", id: "1" }, { apiUrl: "http://127.0.0.1:8787", fetch: fetchImpl, apiKey: undefined }),
    (error) => error instanceof RecordSealApiError && error.code === "missing_api_key",
  );
  assert.equal(called, false);
});

test("a non-2xx response becomes a RecordSealApiError carrying status, code and body", async () => {
  const { fetchImpl } = responder(402, { error: { code: "insufficient_credits", message: "The trial balance is exhausted." } });
  await assert.rejects(
    () => queryEntity({ entity: "parcel", id: "1" }, { apiUrl: "http://127.0.0.1:8787", apiKey: "rsk_" + "a".repeat(48), fetch: fetchImpl }),
    (error) => {
      assert.ok(error instanceof RecordSealApiError);
      assert.equal(error.status, 402);
      assert.equal(error.code, "insufficient_credits");
      assert.match(error.message, /HTTP 402/);
      return true;
    },
  );
});

test("a network failure names the URL and does not leak the key", async () => {
  const apiKey = `rsk_${"b".repeat(48)}`;
  const fetchImpl = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(
    () => queryEntity({ entity: "parcel", id: "1" }, { apiUrl: "http://127.0.0.1:9999", apiKey, fetch: fetchImpl }),
    (error) => {
      assert.ok(error instanceof RecordSealApiError);
      assert.equal(error.code, "network_error");
      assert.match(error.message, /http:\/\/127\.0\.0\.1:9999/);
      assert.ok(!error.message.includes(apiKey), "the key must never be echoed");
      return true;
    },
  );
});

test("apiBaseUrl strips trailing slashes and falls back to the documented origin", () => {
  assert.equal(apiBaseUrl("http://127.0.0.1:8787///"), "http://127.0.0.1:8787");
  const previous = process.env.RECORDSEAL_API_URL;
  delete process.env.RECORDSEAL_API_URL;
  try {
    assert.equal(apiBaseUrl(undefined), "https://api.recordseal.app");
  } finally {
    if (previous !== undefined) process.env.RECORDSEAL_API_URL = previous;
  }
});
