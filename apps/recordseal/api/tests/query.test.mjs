import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { call, json, makeEnv, MemoryKV, TEST_JWKS, TEST_KID } from "./helpers/env.mjs";
import { validate } from "./helpers/schema-validator.mjs";
import { validateAnswer } from "../src/schema.js";
import { verifyReceipt } from "../src/receipt.js";
import { canonicalize } from "../src/canonical.js";

const SCHEMA = JSON.parse(readFileSync(new URL("../schema/answer.v1.schema.json", import.meta.url), "utf8"));

const GOOD_LICENCE = {
  source_class: "property",
  licence_id: "lic-1",
  version: "v1",
  terms_sha256: "a".repeat(64),
  checked_at: "2026-12-30T00:00:00.000Z",
  permits: { commercial_use: true, redistribution: true, derivative: true },
  attribution_required: false,
  attribution_text: null,
  expiry_ok: true,
};

const GOOD_ROW = {
  licence_id: "lic-1",
  source_id: "property_test",
  source_class: "property",
  version: "v1",
  terms_sha256: "a".repeat(64),
  status: "approved",
  permits: { commercial_use: true, redistribution: true, derivative: true },
  attribution_required: false,
  attribution_text: null,
  checked_at: "2026-12-30T00:00:00.000Z",
  review_at: "2027-12-30T00:00:00.000Z",
  expiry_at: "2027-12-30T00:00:00.000Z",
  decided_by: "panel",
  decided_at: "2026-12-30T00:00:00.000Z",
};

function contributingSource(licence = GOOD_LICENCE) {
  return {
    source_class: "property",
    native_id: "parcel-3924181007",
    retrieved_at: "2026-12-30T00:00:00.000Z",
    raw_sha256: "b".repeat(64),
    match_confidence: 0.99,
    coverage_limitation: null,
    licence_check: licence,
    facts: [
      {
        name: "parcel_id",
        value: "3924181007",
        source_class: "property",
        retrieved_at: "2026-12-30T00:00:00.000Z",
        match_confidence: 0.99,
      },
    ],
  };
}

function licenceEnv(row = GOOD_ROW) {
  const licences = new MemoryKV();
  if (row) licences.put("licence:lic-1", JSON.stringify(row));
  return { RECORDSEAL_LICENCES: licences, RECORDSEAL_SOURCE_PROVIDER: () => [contributingSource()] };
}

async function issueKey(env) {
  const response = await call(env, "/v1/keys/trial", { method: "POST", body: {} });
  return (await json(response)).api_key;
}

async function query(env, key, body = { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" }) {
  const response = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body,
  });
  return { response, body: await json(response) };
}

test("a query returns a schema-matched answer with an Ed25519 JWS receipt and spends one credit", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const { response, body } = await query(env, key);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");

  // The committed JSON Schema accepts the response and the code validator agrees.
  assert.deepEqual(validate(SCHEMA, body), []);
  assert.deepEqual(validateAnswer(body), []);

  assert.equal(body.schema, "recordseal.answer.v1");
  assert.equal(body.answer.status, "incomplete-coverage");
  assert.deepEqual(body.answer.facts, []);
  assert.equal(body.answer.conclusion, null, "no verdict is ever computed");
  assert.deepEqual(body.answer.coverage.checked_sources, []);
  assert.deepEqual(body.answer.coverage.unchecked_sources, ["property", "court", "traffic", "sanctions", "registry"]);
  assert.ok(body.answer.coverage.limitations.some((line) => /No data source is ingested yet/.test(line)));
  assert.equal(body.credits_used, 1);
  assert.equal(body.credits_remaining, 49);

  // The receipt names its subject, issuer, digest and Ed25519 JWS signature.
  const receipt = body._provenance;
  assert.equal(receipt.schema, "recordseal.receipt.v1");
  assert.equal(receipt.iss, "recordseal.app");
  assert.match(receipt.rid, /^rsr_[0-9a-f]{24}$/);
  assert.deepEqual(receipt.subject, { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" });
  assert.equal(receipt.licence_check.status, "no-sources-checked");
  assert.deepEqual(receipt.licence_check.licence_row_ids, []);
  assert.deepEqual(receipt.licence_check.sources, []);
  assert.equal(receipt.signature.alg, "EdDSA");
  assert.equal(receipt.signature.kid, TEST_KID);
  assert.match(receipt.signature.value, /^[A-Za-z0-9_-]{86}$/);
  assert.equal(receipt.jws.split(".").length, 3);
  assert.equal(receipt.jws.split(".")[2], receipt.signature.value);
  assert.ok(Date.parse(receipt.exp) > Date.parse(receipt.iat));
});

test("the receipt verifies with Ed25519 against the published JWKS and fails for tampering", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const { body } = await query(env, key);
  const receipt = body._provenance;

  const jwksResponse = await call(env, "/.well-known/recordseal-receipt-key.json");
  assert.equal(jwksResponse.status, 200);
  const jwks = await json(jwksResponse);
  assert.equal(jwks.alg, "EdDSA");
  assert.equal(jwks.configured, true);
  assert.equal(jwks.keys.length, 1);
  assert.equal(jwks.keys[0].kid, TEST_KID);
  assert.equal(jwks.keys[0].kty, "OKP");
  assert.equal(jwks.keys[0].crv, "Ed25519");
  assert.ok(!("d" in jwks.keys[0]), "the JWKS must publish only the public key");
  assert.ok(!JSON.stringify(jwks).includes(env.RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8));

  assert.deepEqual(await verifyReceipt(receipt, body.answer, jwks), []);
  assert.deepEqual(await verifyReceipt(receipt, body.answer, TEST_JWKS), []);

  // Tamper with any signed field: the JWS no longer matches the outer payload.
  const tampered = { ...receipt, answer_sha256: "0".repeat(64) };
  const problems = await verifyReceipt(tampered, body.answer, jwks);
  assert.ok(problems.includes("JWS payload does not match the canonical receipt payload"));

  // A different key must not verify the same receipt.
  const other = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const otherJwk = await crypto.subtle.exportKey("jwk", other.publicKey);
  const wrongJwks = { keys: [{ kty: "OKP", crv: "Ed25519", x: otherJwk.x, kid: TEST_KID, use: "sig", alg: "EdDSA" }] };
  assert.ok((await verifyReceipt(receipt, body.answer, wrongJwks)).includes("signature does not verify"));

  // A different answer must not match the digest.
  const wrongAnswer = await verifyReceipt(receipt, { ...body.answer, status: "found" }, jwks);
  assert.ok(wrongAnswer.includes("answer_sha256 does not match the answer"));
});

test("the receipt digest is over the canonical JSON of the answer", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const { body } = await query(env, key);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalize(body.answer)));
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  assert.equal(body._provenance.answer_sha256, hex);
});

test("each query spends one credit and the balance is persisted", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const first = await query(env, key);
  const second = await query(env, key);
  assert.equal(first.body.credits_remaining, 49);
  assert.equal(second.body.credits_remaining, 48);
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 48);
});

test("the 50-credit trial is spent one credit per query and the 51st is refused with 402", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  for (let i = 0; i < 50; i += 1) {
    const { response, body } = await query(env, key);
    assert.equal(response.status, 200, `query ${i + 1} should succeed`);
    assert.equal(body.credits_used, 1);
    assert.equal(body.credits_remaining, 49 - i);
  }
  const exhausted = await query(env, key);
  assert.equal(exhausted.response.status, 402);
  assert.equal(exhausted.body.error.code, "insufficient_credits");
  assert.equal(exhausted.body._provenance, undefined);
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 0);
});

test("concurrent queries cannot over-spend the same key", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const [storeKey, storeValue] = [...env.RECORDSEAL_KEYS.map.entries()][0];
  const record = JSON.parse(storeValue);
  record.credits_remaining = 3;
  env.RECORDSEAL_KEYS.map.set(storeKey, JSON.stringify(record));

  const results = await Promise.all(Array.from({ length: 10 }, () => query(env, key)));
  const succeeded = results.filter((result) => result.response.status === 200);
  const refused = results.filter((result) => result.response.status === 402);
  assert.equal(succeeded.length, 3, "exactly three credits are available");
  assert.equal(refused.length, 7, "the other seven concurrent queries are refused");
  assert.deepEqual(
    succeeded.map((result) => result.body.credits_remaining).sort((a, b) => a - b),
    [0, 1, 2],
    "each successful query gets a distinct remaining balance",
  );
  for (const result of refused) {
    assert.equal(result.body.error.code, "insufficient_credits");
    assert.equal(result.body._provenance, undefined);
  }
  const stored = JSON.parse(env.RECORDSEAL_KEYS.map.get(storeKey));
  assert.equal(stored.credits_remaining, 0);
});

test("an exhausted balance returns 402 and does not spend or sign", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  // Drain the account directly: 50 credits is 50 queries, which is slow but exact.
  const record = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  record.credits_remaining = 0;
  env.RECORDSEAL_KEYS.map.set([...env.RECORDSEAL_KEYS.map.keys()][0], JSON.stringify(record));

  const { response, body } = await query(env, key);
  assert.equal(response.status, 402);
  assert.equal(body.error.code, "insufficient_credits");
  assert.equal(body._provenance, undefined);
  assert.equal(response.headers.get("x-topup-url"), null, "no top-up URL is invented");
});

test("a revoked key is refused", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const [storeKey, storeValue] = [...env.RECORDSEAL_KEYS.map.entries()][0];
  const record = JSON.parse(storeValue);
  record.revoked_at = new Date().toISOString();
  env.RECORDSEAL_KEYS.map.set(storeKey, JSON.stringify(record));

  const { response, body } = await query(env, key);
  assert.equal(response.status, 401);
  assert.equal(body.error.code, "unauthorized");
});

test("a query without an Ed25519 signing key is 503 and spends nothing (an HMAC secret does not substitute)", async () => {
  for (const overrides of [
    { RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8: undefined },
    { RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8: undefined, RECORDSEAL_RECEIPT_SECRET: "x".repeat(32) },
    { RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8: "not-a-valid-pkcs8-key" },
  ]) {
    const env = makeEnv(overrides);
    const key = await issueKey(env);
    const { response, body } = await query(env, key);
    assert.equal(response.status, 503);
    assert.equal(body.error.code, "receipt_signing_unavailable");
    const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
    assert.equal(stored.credits_remaining, 50);
  }
});

test("a missing, unclear, expired or unapproved licence row blocks the receipt and the paid answer", async () => {
  const cases = [
    ["missing row", null, "missing_licence_row"],
    ["missing binding", null, "missing_licence_row"],
    ["unclear row", { ...GOOD_ROW, status: "unclear" }, "licence_unclear"],
    ["failed row", { ...GOOD_ROW, status: "failed" }, "licence_unclear"],
    ["practice-only row", { ...GOOD_ROW, status: "practice_only" }, "licence_not_approved"],
    ["expired row", { ...GOOD_ROW, expiry_at: "2026-12-29T00:00:00.000Z" }, "licence_expired"],
    ["past-review row", { ...GOOD_ROW, review_at: "2026-12-29T00:00:00.000Z" }, "licence_past_review"],
    ["non-commercial row", { ...GOOD_ROW, permits: { ...GOOD_ROW.permits, commercial_use: false } }, "licence_not_permitted"],
    ["terms-hash-changed row", { ...GOOD_ROW, terms_sha256: "c".repeat(64) }, "terms_hash_changed"],
  ];
  for (const [name, row, code] of cases) {
    const env = makeEnv(name === "missing binding" ? { RECORDSEAL_SOURCE_PROVIDER: () => [contributingSource()] } : licenceEnv(row));
    const key = await issueKey(env);
    const { response, body } = await query(env, key);
    assert.equal(response.status, 503, `${name} should be 503`);
    assert.equal(body.error.code, "licence_check_failed", `${name} error code`);
    assert.equal(body._provenance, undefined, `${name} must not return a receipt`);
    assert.equal(body.receipt, undefined, `${name} must not return a receipt envelope`);
    assert.ok(body.error.blockers.some((b) => b.code === code), `${name} should name ${code}: ${JSON.stringify(body.error.blockers)}`);
    const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
    assert.equal(stored.credits_remaining, 50, `${name} must not spend a credit`);
  }

  // A terms-hash change explicitly reports that review reopened.
  const changedEnv = makeEnv(licenceEnv({ ...GOOD_ROW, terms_sha256: "c".repeat(64) }));
  const changedKey = await issueKey(changedEnv);
  const changed = await query(changedEnv, changedKey);
  assert.equal(changed.body.error.review_reopened, true);
});

test("an approved licence row allows a signed Ed25519 receipt carrying the compact licence_check", async () => {
  const env = makeEnv(licenceEnv(GOOD_ROW));
  const key = await issueKey(env);
  const { response, body } = await query(env, key);
  assert.equal(response.status, 200);
  assert.deepEqual(validate(SCHEMA, body), []);
  assert.deepEqual(validateAnswer(body), []);
  assert.equal(body.answer.status, "found");
  assert.deepEqual(body.answer.coverage.checked_sources, ["property"]);
  assert.deepEqual(body.answer.coverage.unchecked_sources, ["court", "traffic", "sanctions", "registry"]);
  assert.equal(body.credits_remaining, 49);
  const receipt = body._provenance;
  assert.equal(receipt.licence_check.status, "all-sources-approved");
  assert.deepEqual(receipt.licence_check.sources, [GOOD_LICENCE]);
  assert.equal(receipt.sources.length, 1);
  assert.deepEqual(receipt.sources[0].licence_check, GOOD_LICENCE);
  assert.equal(receipt.sources[0].facts, undefined, "facts are not repeated inside the signed receipt source");
  assert.deepEqual(await verifyReceipt(receipt, body.answer, TEST_JWKS), []);
  // The latest row with a changed terms hash is blocked, not signed.
  const tamperedRow = { ...GOOD_ROW, terms_sha256: "d".repeat(64) };
  const blockedEnv = makeEnv(licenceEnv(tamperedRow));
  const blockedKey = await issueKey(blockedEnv);
  const blocked = await query(blockedEnv, blockedKey);
  assert.equal(blocked.response.status, 503);
  assert.equal(blocked.body.error.review_reopened, true);
});

test("the JWKS route publishes retired keys by kid without leaking private material", async () => {
  const retired = {
    kty: "OKP",
    crv: "Ed25519",
    x: "11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo",
    kid: "recordseal-retired-v0",
    use: "sig",
    alg: "EdDSA",
  };
  const env = makeEnv({ RECORDSEAL_RECEIPT_RETIRED_JWKS: JSON.stringify([retired]) });
  const body = await json(await call(env, "/.well-known/recordseal-receipt-key.json"));
  assert.equal(body.keys.length, 2);
  assert.deepEqual(body.keys.map((key) => key.kid), [TEST_KID, "recordseal-retired-v0"]);
  assert.ok(body.keys.every((key) => !("d" in key)));

  const unconfigured = makeEnv({ RECORDSEAL_RECEIPT_SIGNING_KEY_PKCS8: undefined });
  const empty = await json(await call(unconfigured, "/.well-known/recordseal-receipt-key.json"));
  assert.equal(empty.configured, false);
  assert.deepEqual(empty.keys, []);
});

test("the schema file and the code validator agree on a valid answer and on each break", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const { body } = await query(env, key);

  const breaks = [
    (answer) => { answer.answer.conclusion = "safe"; },
    (answer) => { answer.answer.status = "safe"; },
    (answer) => { answer.schema = "recordseal.answer.v2"; },
    (answer) => { answer._provenance.signature.alg = "none"; },
    (answer) => { answer._provenance.jws = "not-a-jws"; },
    (answer) => { delete answer._provenance.jws; },
    (answer) => { answer._provenance.iss = "evil.example"; },
    (answer) => { answer._provenance.rid = "rsr_short"; },
    (answer) => { answer.credits_used = -1; },
    (answer) => { answer.answer.coverage.checked_sources = "property"; },
    (answer) => { answer._provenance.licence_check.licence_row_ids = "lic-1"; },
    (answer) => { answer.extra = true; },
  ];
  for (const breakIt of breaks) {
    const broken = structuredClone(body);
    breakIt(broken);
    assert.notDeepEqual(validate(SCHEMA, broken), [], `schema should reject: ${breakIt}`);
    assert.notDeepEqual(validateAnswer(broken), [], `code validator should reject: ${breakIt}`);
  }

  // The JSON Schema cannot express this cross-reference; the code validator requires
  // licence_row_ids to name exactly the licence rows carried by the receipt's sources.
  const unused = structuredClone(body);
  unused._provenance.licence_check.licence_row_ids = ["lic-unused"];
  assert.deepEqual(validate(SCHEMA, unused), []);
  assert.ok(validateAnswer(unused).some((problem) => problem.includes("unused licence row id")));
});
