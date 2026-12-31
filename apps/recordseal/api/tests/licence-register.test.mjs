import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { buildAnswer, validateAnswer } from "../src/schema.js";
import { buildReceipt, verifyReceipt } from "../src/receipt.js";
import { validate } from "./helpers/schema-validator.mjs";
import { TEST_JWKS, TEST_KID, TEST_PRIVATE_KEY } from "./helpers/env.mjs";

const NOW = new Date("2026-12-30T00:00:00.000Z");

const SCHEMA = JSON.parse(readFileSync(new URL("../schema/answer.v1.schema.json", import.meta.url), "utf8"));
const ROWS = readFileSync(new URL("../../sql/licence_checks.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line));

function compactFromRow(row) {
  return {
    source_class: row.source_class,
    licence_id: row.licence_id,
    version: row.version,
    terms_sha256: row.terms_sha256 ?? "0".repeat(64),
    checked_at: row.checked_at,
    permits: {
      commercial_use: row.commercial_use === true,
      redistribution: row.redistribution === true,
      derivative: row.derivative === true,
    },
    attribution_required: row.attribution_required === true,
    attribution_text: row.attribution_text ?? null,
    expiry_ok: true,
  };
}

test("the licence register has one row per source/dataset/licence version with terms URL, SHA-256 and automated-access verdict", () => {
  assert.ok(ROWS.length >= 9);
  const ids = new Set();
  const sourceVersions = new Set();
  for (const row of ROWS) {
    assert.equal(typeof row.licence_id, "string");
    assert.ok(row.licence_id.length > 0);
    assert.ok(!ids.has(row.licence_id), `duplicate licence_id ${row.licence_id}`);
    ids.add(row.licence_id);
    const sv = `${row.source_id}@${row.version}`;
    assert.ok(!sourceVersions.has(sv), `duplicate source/version ${sv}`);
    sourceVersions.add(sv);
    assert.ok(["allowed", "allowed_with_conditions", "flagged_clause", "forbidden", "unknown"].includes(row.automated_access_verdict));
    if (row.status === "practice_only") {
      assert.equal(row.terms_sha256, null);
      assert.equal(row.terms_url, null);
      assert.equal(row.automated_access_verdict, "unknown");
    } else {
      assert.match(row.terms_url, /^https?:\/\//);
      assert.match(row.terms_sha256, /^[0-9a-f]{64}$/);
    }
  }
  // The US register rows and the two NZ practice rows are present.
  assert.ok(ids.has("ny-property-assessment-rolls-openny-2026-12-30"));
  assert.ok(ids.has("chicago-traffic-crashes-cot-2026-12-30"));
  assert.ok(ids.has("courtlistener-dockets-pdm-2026-12-30"));
  assert.ok(ids.has("ebrp-tax-roll-skipped-2026-12-30"));
  assert.ok(ids.has("mbie_nzbn_api-practice-2026-12-30"));
  assert.ok(ids.has("mbie_companies_bulk-practice-2026-12-30"));
});

test("the API receipt names the licence row ids used by its contributing sources", async () => {
  const row = ROWS.find((r) => r.licence_id === "chicago-traffic-crashes-cot-2026-12-30");
  const licence_check = compactFromRow(row);
  const facts = [{ name: "crash_date", value: "2026-12-29", retrieved_at: "2026-12-30T00:00:00.000Z", match_confidence: 1 }];
  const source = {
    source_class: row.source_class,
    native_id: "crash-1",
    retrieved_at: "2026-12-30T00:00:00.000Z",
    raw_sha256: "a".repeat(64),
    match_confidence: 1,
    coverage_limitation: null,
    licence_check,
    facts,
  };
  const { facts: _facts, ...receiptSource } = source;
  const built = buildAnswer({
    entity: "address",
    id: "1",
    jurisdiction: "US-IL-Chicago",
    matched: true,
    sources: [receiptSource],
    checkedSources: [row.source_class],
    uncheckedSources: ["property", "court", "sanctions", "registry"],
  });
  const receipt = await buildReceipt({
    answer: built.answer,
    subject: built.subject,
    sources: [receiptSource],
    coverage: built.answer.coverage,
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
    now: NOW,
    rid: "rsr_" + "b".repeat(24),
  });
  assert.deepEqual(receipt.licence_check.licence_row_ids, [row.licence_id]);
  assert.equal(receipt.licence_check.sources[0].licence_id, row.licence_id);
  assert.equal(receipt.sources[0].licence_check.licence_id, row.licence_id);

  assert.deepEqual(await verifyReceipt(receipt, built.answer, TEST_JWKS, { now: NOW }), []);

  const response = {
    schema: built.schema,
    answer: built.answer,
    credits_used: 1,
    credits_remaining: 49,
    _provenance: receipt,
  };
  assert.deepEqual(validate(SCHEMA, response), []);
  assert.deepEqual(validateAnswer(response), []);
});

test("licence_row_ids dedupes repeated licence rows and is empty when no source was checked", async () => {
  const row = ROWS.find((r) => r.licence_id === "courtlistener-dockets-pdm-2026-12-30");
  const licence = compactFromRow(row);
  const answer = { status: "incomplete-coverage", facts: [], conclusion: null, coverage: { checked_sources: [], unchecked_sources: [], limitations: [] } };
  const subject = { entity: "parcel", id: "1", jurisdiction: null };
  const two = await buildReceipt({
    answer,
    subject,
    sources: [],
    coverage: answer.coverage,
    licenceSources: [licence, { ...licence }],
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
  });
  assert.deepEqual(two.licence_check.licence_row_ids, [row.licence_id]);
  const none = await buildReceipt({
    answer,
    subject,
    sources: [],
    coverage: answer.coverage,
    licenceSources: [],
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
  });
  assert.deepEqual(none.licence_check.licence_row_ids, []);
});
