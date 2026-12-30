import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { call, json, makeEnv, TEST_SECRET } from "./helpers/env.mjs";
import { validate } from "./helpers/schema-validator.mjs";
import { validateAnswer } from "../src/schema.js";
import { verifyReceipt } from "../src/receipt.js";
import { canonicalize } from "../src/canonical.js";

const SCHEMA = JSON.parse(readFileSync(new URL("../schema/answer.v1.schema.json", import.meta.url), "utf8"));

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

test("a query returns a schema-matched answer with a signed receipt and spends one credit", async () => {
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

  // The receipt names its subject, issuer, digest and signature.
  const receipt = body._provenance;
  assert.equal(receipt.schema, "recordseal.receipt.v1");
  assert.equal(receipt.iss, "recordseal.app");
  assert.match(receipt.rid, /^rsr_[0-9a-f]{24}$/);
  assert.deepEqual(receipt.subject, { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" });
  assert.equal(receipt.licence_check.status, "no-sources-checked");
  assert.deepEqual(receipt.licence_check.licence_row_ids, []);
  assert.deepEqual(receipt.licence_check.sources, []);
  assert.equal(receipt.signature.alg, "HMAC-SHA256");
  assert.match(receipt.signature.value, /^[0-9a-f]{64}$/);
  assert.ok(Date.parse(receipt.exp) > Date.parse(receipt.iat));
});

test("the receipt signature verifies against the secret and fails for a tampered payload", async () => {
  const env = makeEnv();
  const key = await issueKey(env);
  const { body } = await query(env, key);
  const receipt = body._provenance;

  assert.deepEqual(await verifyReceipt(receipt, body.answer, TEST_SECRET), []);

  // Tamper with any signed field: the signature must not verify.
  const tampered = { ...receipt, answer_sha256: "0".repeat(64) };
  const problems = await verifyReceipt(tampered, body.answer, TEST_SECRET);
  assert.ok(problems.includes("signature does not verify"));

  // A different secret must not verify the same receipt.
  const wrongSecret = await verifyReceipt(receipt, body.answer, "a-different-secret-0123456789abcdef");
  assert.ok(wrongSecret.includes("signature does not verify"));

  // A different answer must not match the digest.
  const wrongAnswer = await verifyReceipt(receipt, { ...body.answer, status: "found" }, TEST_SECRET);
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

test("a query without a configured receipt secret is 503 and spends nothing", async () => {
  const env = makeEnv({ RECORDSEAL_RECEIPT_SECRET: undefined });
  const key = await issueKey(env);
  const { response, body } = await query(env, key);
  assert.equal(response.status, 503);
  assert.equal(body.error.code, "receipt_signing_unavailable");
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 50);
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
