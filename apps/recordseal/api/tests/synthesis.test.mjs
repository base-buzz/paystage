import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { call, json, makeEnv, MemoryKV, TEST_JWKS } from "./helpers/env.mjs";
import { validate } from "./helpers/schema-validator.mjs";
import { validateAnswer } from "../src/schema.js";
import { verifyReceipt } from "../src/receipt.js";
import {
  extractClaims,
  rerankRecords,
  synthesizeEntityAnswer,
  toReceiptSource,
} from "../src/synthesis.js";

const SCHEMA = JSON.parse(readFileSync(new URL("../schema/answer.v1.schema.json", import.meta.url), "utf8"));

const LICENCE = {
  source_class: "property",
  licence_id: "lic-property-1",
  version: "v1",
  terms_sha256: "a".repeat(64),
  checked_at: "2026-12-30T00:00:00.000Z",
  permits: { commercial_use: true, redistribution: true, derivative: true },
  attribution_required: false,
  attribution_text: null,
  expiry_ok: true,
};

const LICENCE_ROW = {
  licence_id: "lic-property-1",
  source_id: "ny-assessment-3924181007",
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

function licenceEnv(overrides = {}) {
  const licences = new MemoryKV();
  licences.put("licence:lic-property-1", JSON.stringify(LICENCE_ROW));
  return { RECORDSEAL_LICENCES: licences, ...overrides };
}

function record(overrides = {}) {
  return {
    source_id: "ny-assessment-3924181007",
    source_class: "property",
    native_id: "3924181007",
    retrieved_at: "2026-12-30T01:00:00.000Z",
    raw_sha256: "b".repeat(64),
    match_confidence: 0.95,
    coverage_limitation: null,
    licence_check: { ...LICENCE },
    facts: [{ name: "owner", value: "Northgate Holdings LLC" }],
    ...overrides,
  };
}

function courtRecord() {
  return record({
    source_id: "courtlistener-docket-2026-cv-1",
    source_class: "court",
    native_id: "2026-cv-1",
    raw_sha256: "c".repeat(64),
    match_confidence: 0.8,
    licence_check: { ...LICENCE, source_class: "court", licence_id: "lic-court-1" },
    facts: [{ name: "case_status", value: "active" }],
  });
}

async function issueKey(env) {
  const response = await call(env, "/v1/keys/trial", { method: "POST", body: {} });
  return (await json(response)).api_key;
}

test("an answer is synthesised from retrieved records and every claim carries its source id", async () => {
  const property = record();
  const court = courtRecord();
  const result = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" },
    records: [court, property],
  });

  assert.equal(result.answer.status, "incomplete-coverage", "unchecked sources keep the status incomplete");
  assert.equal(result.answer.conclusion, null);
  assert.equal(result.answer.facts.length, 2);
  for (const fact of result.answer.facts) {
    assert.equal(typeof fact.source_id, "string");
    assert.ok(fact.source_id.length > 0);
  }
  const byName = Object.fromEntries(result.answer.facts.map((fact) => [fact.name, fact]));
  assert.equal(byName.owner.source_id, property.source_id);
  assert.equal(byName.owner.source_class, "property");
  assert.equal(byName.case_status.source_id, court.source_id);
  assert.equal(byName.case_status.source_class, "court");
  assert.deepEqual(result.answer.coverage.checked_sources, ["property", "court"]);
  assert.deepEqual(result.answer.coverage.unchecked_sources, ["traffic", "sanctions", "registry"]);
  assert.ok(result.answer.coverage.limitations.some((line) => /incomplete-coverage/.test(line)));
  assert.equal(result.synthesis.claims, 2);
});

test("status is found only when every requested source was checked", async () => {
  const allClasses = ["property", "court", "traffic", "sanctions", "registry"];
  const records = allClasses.map((sourceClass, index) => record({
    source_id: `src-${sourceClass}`,
    source_class: sourceClass,
    native_id: String(index + 1),
    raw_sha256: String(index + 1).padStart(64, "0"),
    licence_check: { ...LICENCE, source_class: sourceClass, licence_id: `lic-${sourceClass}` },
    facts: [{ name: `${sourceClass}_field`, value: `value-${index}` }],
  }));

  const result = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" },
    records,
    requestedSources: allClasses,
  });
  assert.equal(result.answer.status, "found");
  assert.deepEqual(result.answer.coverage.unchecked_sources, []);
  assert.equal(result.answer.facts.length, 5);
  assert.ok(result.answer.facts.every((fact) => typeof fact.source_id === "string" && fact.source_id.length > 0));

  // All requested sources checked, but nothing matched: not-found, not incomplete.
  const empty = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007" },
    records: [{ ...records[0], facts: [] }],
    requestedSources: ["property"],
  });
  assert.equal(empty.answer.status, "not-found-in-checked-sources");
  assert.deepEqual(empty.answer.facts, []);
});

test("RAPIDS reranking orders records and NVIDIA NIM synthesises claims, dropping unsourced ones", async () => {
  const low = record({ source_id: "src-low", match_confidence: 0.2, facts: [{ name: "owner", value: "Low Rank LLC" }] });
  const high = record({ source_id: "src-high", match_confidence: 0.9, facts: [{ name: "owner", value: "High Rank LLC" }] });
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes("rapids")) {
      return new Response(JSON.stringify({ ranking: [{ index: 0, score: 0.1 }, { index: 1, score: 0.99 }] }), { status: 200 });
    }
    if (String(url).includes("nim")) {
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              claims: [
                { name: "owner", value: "High Rank LLC", source_id: "src-high" },
                { name: "invented", value: "nope", source_id: "not-a-source" },
                { name: "owner", value: "Low Rank LLC", source_id: "src-low" },
              ],
            }),
          },
        }],
      }), { status: 200 });
    }
    throw new Error(`unexpected URL ${url}`);
  };

  const result = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007" },
    records: [low, high],
    requestedSources: ["property", "court"],
    prompt: "who owns this parcel",
    env: {
      RECORDSEAL_RAPIDS_URL: "https://rapids.internal/rerank",
      RECORDSEAL_NIM_API_KEY: "test-nim-key",
      RECORDSEAL_NIM_URL: "https://nim.internal/v1/chat/completions",
      RECORDSEAL_NIM_MODEL: "test/nim-model",
    },
    fetchImpl,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://rapids.internal/rerank");
  assert.equal(calls[1].url, "https://nim.internal/v1/chat/completions");
  const nimBody = JSON.parse(calls[1].init.body);
  assert.equal(nimBody.messages[1].content.includes('"source_id":"src-high"'), true);

  assert.equal(result.synthesis.rerank, "rapids");
  assert.equal(result.synthesis.synthesis, "nvidia-nim");
  assert.equal(result.synthesis.dropped_nim_claims, 1);
  assert.equal(result.answer.facts.length, 2, "only claims with a known source_id survive");
  assert.deepEqual(result.answer.facts.map((fact) => fact.source_id), ["src-high", "src-low"]);
  assert.equal(result.answer.status, "incomplete-coverage", "court was requested but not checked");
  assert.ok(result.answer.coverage.limitations.some((line) => /without a valid source_id/.test(line)));

  // Receipt source shape carries the source_id every claim points at.
  const receiptSources = result.sources.map(toReceiptSource);
  assert.deepEqual(receiptSources.map((source) => source.source_id), ["src-high", "src-low"]);
  for (const fact of result.answer.facts) {
    assert.ok(receiptSources.some((source) => source.source_id === fact.source_id));
  }
});

test("NIM claims that all lack a valid source id fall back to extractive claims", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    choices: [{ message: { content: JSON.stringify({ claims: [{ name: "x", value: 1, source_id: "ghost" }] }) } }],
  }), { status: 200 });
  const result = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007" },
    records: [record()],
    requestedSources: ["property"],
    env: { RECORDSEAL_NIM_API_KEY: "test-nim-key", RECORDSEAL_NIM_URL: "https://nim.internal/v1/chat/completions", RECORDSEAL_NIM_MODEL: "test/nim-model" },
    fetchImpl,
  });
  assert.equal(result.answer.status, "found");
  assert.equal(result.answer.facts.length, 1);
  assert.equal(result.answer.facts[0].source_id, "ny-assessment-3924181007");
  assert.equal(result.synthesis.synthesis, "extractive");
  assert.ok(result.answer.coverage.limitations.some((line) => /NIM synthesis failed/.test(line)));
});

test("RAPIDS errors fall back to deterministic local reranking and say so", async () => {
  const failingFetch = async () => { throw new Error("connection refused"); };
  const result = await synthesizeEntityAnswer({
    subject: { entity: "parcel", id: "3924181007" },
    records: [record()],
    requestedSources: ["property"],
    env: { RECORDSEAL_RAPIDS_URL: "https://rapids.internal/rerank" },
    fetchImpl: failingFetch,
  });
  assert.equal(result.synthesis.rerank, "local-lexical");
  assert.equal(result.synthesis.rapids_fallback, true);
  assert.ok(result.answer.coverage.limitations.some((line) => /RAPIDS reranking was unavailable/.test(line)));
  assert.equal(result.answer.status, "found");
});

test("local reranking is deterministic and prefers match confidence", async () => {
  const a = record({ source_id: "a", match_confidence: 0.3 });
  const b = record({ source_id: "b", match_confidence: 0.9 });
  const first = await rerankRecords([a, b], { subject: { entity: "parcel", id: "3924181007" } });
  const second = await rerankRecords([a, b], { subject: { entity: "parcel", id: "3924181007" } });
  assert.deepEqual(first.records.map((item) => item.source_id), ["b", "a"]);
  assert.deepEqual(second.records.map((item) => item.source_id), ["b", "a"]);
  assert.equal(first.meta.method, "local-lexical");
});

test("extractClaims tags every fact with its record source_id and ignores facts from another source", () => {
  const claims = extractClaims([
    record({
      source_id: "src-1",
      facts: [
        { name: "ok", value: "yes" },
        { name: "wrong-source", value: "no", source_id: "src-2" },
      ],
    }),
  ]);
  assert.deepEqual(claims.map((claim) => [claim.name, claim.source_id]), [["ok", "src-1"]]);
});

test("POST /v1/query/entity synthesises from retriever records and signs source ids into the receipt", async () => {
  const property = record();
  const env = makeEnv(licenceEnv({ RECORDSEAL_RETRIEVER: async () => [property] }));
  const key = await issueKey(env);
  const response = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" },
  });
  assert.equal(response.status, 200);
  const body = await json(response);

  assert.deepEqual(validate(SCHEMA, body), []);
  assert.deepEqual(validateAnswer(body), []);
  assert.equal(body.answer.status, "incomplete-coverage");
  assert.equal(body.answer.facts.length, 1);
  assert.equal(body.answer.facts[0].source_id, property.source_id);
  assert.equal(body.answer.facts[0].source_class, "property");
  assert.equal(body.answer.facts[0].name, "owner");
  assert.equal(body.answer.conclusion, null);
  assert.deepEqual(body.answer.coverage.checked_sources, ["property"]);
  assert.deepEqual(body.answer.coverage.unchecked_sources, ["court", "traffic", "sanctions", "registry"]);

  const receipt = body._provenance;
  assert.equal(receipt.sources.length, 1);
  assert.equal(receipt.sources[0].source_id, property.source_id);
  assert.equal(receipt.sources[0].licence_check.licence_id, LICENCE.licence_id);
  assert.equal(receipt.licence_check.status, "all-sources-approved");
  assert.deepEqual(await verifyReceipt(receipt, body.answer, TEST_JWKS), []);

  // The answer digest commits to the claim's source_id.
  const tampered = structuredClone(body.answer);
  tampered.facts[0].source_id = "some-other-source";
  assert.ok((await verifyReceipt(receipt, tampered, TEST_JWKS)).includes("answer_sha256 does not match the answer"));
});

test("POST /v1/query/entity refuses a retrieved source whose licence gate fails before spending a credit", async () => {
  const unlicensed = record({
    licence_check: { ...LICENCE, permits: { commercial_use: true, redistribution: false, derivative: true } },
  });
  const env = makeEnv(licenceEnv({ RECORDSEAL_RETRIEVER: { retrieve: async () => [unlicensed] } }));
  const key = await issueKey(env);
  const response = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(response.status, 503);
  const body = await json(response);
  assert.equal(body.error.code, "licence_check_failed");
  assert.equal(body._provenance, undefined);
  assert.ok(body.error.blockers.some((blocker) => blocker.code === "licence_not_permitted"));
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 50);
});

test("POST /v1/query/entity does not spend a credit when the retriever fails", async () => {
  const env = makeEnv({ RECORDSEAL_RETRIEVER: async () => { throw new Error("db down"); } });
  const key = await issueKey(env);
  const response = await call(env, "/v1/query/entity", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: { entity: "parcel", id: "3924181007" },
  });
  assert.equal(response.status, 503);
  const body = await json(response);
  assert.equal(body.error.code, "retrieval_unavailable");
  const stored = JSON.parse([...env.RECORDSEAL_KEYS.map.values()][0]);
  assert.equal(stored.credits_remaining, 50);
});
