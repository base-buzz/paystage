import assert from "node:assert/strict";
import { test } from "node:test";

import { call, json, makeEnv } from "./helpers/env.mjs";

test("GET /health is 200 and reports the contract and the unimplemented surface", async () => {
  const env = makeEnv();
  const response = await call(env, "/health");
  assert.equal(response.status, 200);
  const body = await json(response);
  assert.equal(body.ok, true);
  assert.equal(body.service, "recordseal-api");
  assert.equal(body.contract.answer_schema, "recordseal.answer.v1");
  assert.equal(body.contract.receipt_schema, "recordseal.receipt.v1");
  assert.equal(body.contract.trial_credits, 50);
  assert.equal(body.contract.query_cost_credits, 1);
  assert.equal(body.contract.conclusion, null);
  assert.equal(body.receipt.alg, "EdDSA");
  assert.equal(body.receipt.configured, true);
  assert.equal(body.receipt.kid, "recordseal-test-v1");
  assert.equal(body.receipt.jwks, "/.well-known/recordseal-receipt-key.json");
  assert.equal(body.storage.configured, true);
  assert.equal(body.storage.licences, false);
  assert.equal(body.stripe.configured, false);
  assert.equal(body.stripe.mode, null);
  assert.equal(body.stripe.webhook_configured, false);
  assert.equal(body.stripe.price_per_credit_cents, 1);
  // The health body must never carry the private signing key value.
  assert.ok(!JSON.stringify(body).includes(env.RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8));
  // The unimplemented surface is named, not hidden; Stripe billing is implemented now.
  const notImplemented = body.not_implemented.join(" | ");
  assert.match(notImplemented, /data ingestion/);
  assert.doesNotMatch(notImplemented, /Stripe/);
  assert.match(notImplemented, /\/v1\/synthesize/);
});

test("GET /health reports Stripe test mode and webhook configuration as booleans", async () => {
  const env = makeEnv({
    RECORDSEAL_STRIPE_SECRET_KEY: "sk_test_recordseal_unit_fixture",
    RECORDSEAL_STRIPE_WEBHOOK_SECRET: "whsec_recordseal_unit_fixture",
  });
  const response = await call(env, "/health");
  assert.equal(response.status, 200);
  const body = await json(response);
  assert.equal(body.stripe.configured, true);
  assert.equal(body.stripe.mode, "test");
  assert.equal(body.stripe.webhook_configured, true);
  // Neither Stripe secret is exposed by /health.
  const text = JSON.stringify(body);
  assert.ok(!text.includes(env.RECORDSEAL_STRIPE_SECRET_KEY));
  assert.ok(!text.includes(env.RECORDSEAL_STRIPE_WEBHOOK_SECRET));
});

test("GET /health reports an unconfigured signing key and storage as booleans", async () => {
  const response = await call({}, "/health");
  assert.equal(response.status, 200);
  const body = await json(response);
  assert.equal(body.receipt.configured, false);
  assert.equal(body.receipt.alg, "EdDSA");
  assert.equal(body.storage.configured, false);
});

test("unknown routes and wrong methods are JSON errors", async () => {
  const env = makeEnv();
  const missing = await call(env, "/v1/nope");
  assert.equal(missing.status, 404);
  assert.equal((await json(missing)).error.code, "not_found");

  const wrong = await call(env, "/v1/query/entity", { method: "GET" });
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get("allow"), "POST");
  assert.equal((await json(wrong)).error.code, "method_not_allowed");

  const wrongJwks = await call(env, "/.well-known/recordseal-receipt-key.json", { method: "POST" });
  assert.equal(wrongJwks.status, 405);
  assert.equal((await json(wrongJwks)).error.code, "method_not_allowed");
});

test("POST /v1/keys/trial issues a 50-credit key, returns it once, and stores only its hash", async () => {
  const env = makeEnv();
  const response = await call(env, "/v1/keys/trial", {
    method: "POST",
    body: { email: "agent@example.com", use_case: "commercial real estate underwriting" },
  });
  assert.equal(response.status, 201);
  const body = await json(response);
  assert.match(body.api_key, /^rsk_[0-9a-f]{48}$/);
  assert.equal(body.credits, 50);
  assert.equal(body.credits_granted, 50);
  assert.equal(body.trial, true);
  assert.equal(body.key_prefix, body.api_key.slice(0, 12));

  // The store holds the hash and the balance, never the plaintext key.
  const stored = [...env.RECORDSEAL_KEYS.map.entries()];
  assert.equal(stored.length, 1);
  const [storeKey, storeValue] = stored[0];
  assert.match(storeKey, /^key:[0-9a-f]{64}$/);
  assert.ok(!storeValue.includes(body.api_key), "the plaintext key must not be stored");
  const record = JSON.parse(storeValue);
  assert.equal(record.credits_remaining, 50);
  assert.equal(record.use_case, "commercial real estate underwriting");
  assert.equal(record.revoked_at, null);
});

test("POST /v1/keys/trial rejects a malformed email and a non-object body", async () => {
  const env = makeEnv();
  const badEmail = await call(env, "/v1/keys/trial", { method: "POST", body: { email: "not-an-email" } });
  assert.equal(badEmail.status, 400);
  assert.equal((await json(badEmail)).error.code, "invalid_request");

  const arrayBody = await call(env, "/v1/keys/trial", { method: "POST", rawBody: "[]" });
  assert.equal(arrayBody.status, 400);
  assert.equal((await json(arrayBody)).error.code, "invalid_request");

  const badJson = await call(env, "/v1/keys/trial", { method: "POST", rawBody: "{not json" });
  assert.equal(badJson.status, 400);
  assert.equal((await json(badJson)).error.code, "invalid_json");
});

test("POST /v1/keys/trial without storage is 503, not a key that cannot be used", async () => {
  const response = await call({}, "/v1/keys/trial", { method: "POST", body: {} });
  assert.equal(response.status, 503);
  assert.equal((await json(response)).error.code, "storage_unavailable");
});

test("POST /v1/query/entity without a key is 401 with WWW-Authenticate", async () => {
  const env = makeEnv();
  const response = await call(env, "/v1/query/entity", { method: "POST", body: { entity: "parcel", id: "3924181007" } });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("www-authenticate"), "Bearer");
  assert.equal((await json(response)).error.code, "unauthorized");
});

test("POST /v1/query/entity with an unknown or malformed key is 401", async () => {
  const env = makeEnv();
  const unknown = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer rsk_${"0".repeat(48)}` },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(unknown.status, 401);

  const malformed = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: "Bearer rsk_short" },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(malformed.status, 401);

  const otherScheme = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: "Bearer psk_" + "a".repeat(48) },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(otherScheme.status, 401);
});

test("POST /v1/query/entity validates the request body before spending a credit", async () => {
  const env = makeEnv();
  const trial = await call(env, "/v1/keys/trial", { method: "POST", body: {} });
  const { api_key: key } = await json(trial);
  const headers = { authorization: `Bearer ${key}` };

  const badEntity = await call(env, "/v1/query/entity", { method: "POST", headers, body: { entity: "spaceship", id: "x" } });
  assert.equal(badEntity.status, 400);
  assert.equal((await json(badEntity)).error.code, "invalid_request");

  const noId = await call(env, "/v1/query/entity", { method: "POST", headers, body: { entity: "parcel", id: "" } });
  assert.equal(noId.status, 400);

  // The balance is untouched by the rejected requests.
  const health = await json(await call(env, "/health"));
  assert.equal(health.ok, true);
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 50);
});

test("POST /v1/keys/trial verifies Turnstile when a secret is configured", async () => {
  let verifyCall = null;
  const env = makeEnv({
    RECORDSEAL_TURNSTILE_SECRET: "turnstile-secret-fixture",
    RECORDSEAL_TURNSTILE_FETCH: async (url, init) => {
      verifyCall = { url, init };
      return new Response(JSON.stringify({ success: true }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });

  const missing = await call(env, "/v1/keys/trial", { method: "POST", body: { email: "agent@example.com" } });
  assert.equal(missing.status, 403);
  assert.equal((await json(missing)).error.code, "turnstile_required");
  assert.equal(env.RECORDSEAL_KEYS.map.size, 0);

  const ok = await call(env, "/v1/keys/trial", {
    method: "POST",
    headers: { "cf-connecting-ip": "203.0.113.9" },
    body: { email: "agent@example.com", turnstile_token: "token-fixture" },
  });
  assert.equal(ok.status, 201);
  assert.match((await json(ok)).api_key, /^rsk_[0-9a-f]{48}$/);
  assert.equal(verifyCall.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(verifyCall.init.method, "POST");
  assert.match(verifyCall.init.headers["content-type"], /application\/x-www-form-urlencoded/);
  const params = new URLSearchParams(verifyCall.init.body);
  assert.equal(params.get("secret"), "turnstile-secret-fixture");
  assert.equal(params.get("response"), "token-fixture");
  assert.equal(params.get("remoteip"), "203.0.113.9");
});

test("POST /v1/keys/trial refuses a failed or unavailable Turnstile check", async () => {
  for (const [label, fetchImpl, expected] of [
    ["failed", async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }), { status: 200 }), "turnstile_failed"],
    ["unavailable", async () => { throw new Error("network down"); }, "turnstile_unavailable"],
  ]) {
    const env = makeEnv({
      RECORDSEAL_TURNSTILE_SECRET: "turnstile-secret-fixture",
      RECORDSEAL_TURNSTILE_FETCH: fetchImpl,
    });
    const response = await call(env, "/v1/keys/trial", { method: "POST", body: { turnstile_token: "bad-token" } });
    assert.equal(response.status, 403, label);
    assert.equal((await json(response)).error.code, expected, label);
    assert.equal(env.RECORDSEAL_KEYS.map.size, 0, label);
  }
});

test("POST /v1/keys/trial never logs the issued key", async () => {
  const env = makeEnv({
    RECORDSEAL_TURNSTILE_SECRET: "turnstile-secret-fixture",
    RECORDSEAL_TURNSTILE_FETCH: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  });
  const logged = [];
  const original = {};
  for (const method of ["log", "info", "debug", "warn", "error"]) {
    original[method] = console[method];
    console[method] = (...args) => { logged.push(args.map(String).join(" ")); };
  }
  try {
    const response = await call(env, "/v1/keys/trial", {
      method: "POST",
      body: { email: "agent@example.com", turnstile_token: "token-fixture" },
    });
    assert.equal(response.status, 201);
    const body = await json(response);
    assert.match(body.api_key, /^rsk_[0-9a-f]{48}$/);
    assert.ok(!logged.some((line) => line.includes(body.api_key)), "the issued key must never be logged");
    // The stored record carries only the hash, never the plaintext key.
    assert.ok(![...env.RECORDSEAL_KEYS.map.values()].some((value) => value.includes(body.api_key)));
  } finally {
    for (const method of Object.keys(original)) console[method] = original[method];
  }
});
