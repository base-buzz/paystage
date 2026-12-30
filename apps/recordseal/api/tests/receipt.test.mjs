import assert from "node:assert/strict";
import { test } from "node:test";

import { canonicalize, canonicalSha256 } from "../src/canonical.js";
import { buildReceipt, RECEIPT_SCHEMA, verifyReceipt } from "../src/receipt.js";
import { checkLicences } from "../src/licence.js";
import { TEST_SECRET } from "./helpers/env.mjs";

const GOOD_LICENCE = {
  source_class: "demo",
  licence_id: "lic-1",
  version: "v1",
  terms_sha256: "a".repeat(64),
  checked_at: "2026-12-30T00:00:00.000Z",
  permits: { commercial_use: true, redistribution: true, derivative: true },
  attribution_required: false,
  attribution_text: null,
  expiry_ok: true,
};

const SUBJECT = { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" };
const ANSWER = { status: "incomplete-coverage", facts: [], conclusion: null, coverage: { checked_sources: [], unchecked_sources: ["property"], limitations: ["none ingested"] } };

test("canonicalize sorts keys at every depth and emits no whitespace", () => {
  const value = { b: 1, a: { z: [3, 2, 1], y: true }, c: null, d: "x" };
  assert.equal(canonicalize(value), '{"a":{"y":true,"z":[3,2,1]},"b":1,"c":null,"d":"x"}');
  assert.equal(canonicalize({ b: 1, a: 2 }) === canonicalize({ a: 2, b: 1 }), true);
  assert.throws(() => canonicalize({ n: Number.NaN }));
});

test("a receipt is canonical: rebuilding with a reordered payload yields the same signature", async () => {
  const now = new Date("2026-12-30T00:00:00.000Z");
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [],
    coverage: ANSWER.coverage,
    licenceSources: [GOOD_LICENCE],
    secret: TEST_SECRET,
    now,
    rid: "rsr_" + "a".repeat(24),
  });
  assert.equal(receipt.schema, RECEIPT_SCHEMA);
  assert.equal(receipt.licence_check.status, "all-sources-approved");
  assert.deepEqual(receipt.licence_check.licence_row_ids, ["lic-1"]);
  assert.deepEqual(receipt.licence_check.sources, [GOOD_LICENCE]);
  assert.equal(receipt.iat, "2026-12-30T00:00:00.000Z");
  assert.equal(receipt.exp, "2026-12-31T00:00:00.000Z");
  assert.equal(receipt.answer_sha256, await canonicalSha256(ANSWER));

  assert.deepEqual(await verifyReceipt(receipt, ANSWER, TEST_SECRET, { now }), []);

  // Re-encode the receipt with reversed key order: canonical signing makes it equivalent.
  const reversed = Object.fromEntries(Object.entries(receipt).reverse());
  assert.deepEqual(await verifyReceipt(reversed, ANSWER, TEST_SECRET, { now }), []);
});

test("a receipt past exp is refused even though its signature is intact", async () => {
  const now = new Date("2026-12-30T00:00:00.000Z");
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [],
    coverage: ANSWER.coverage,
    licenceSources: [],
    secret: TEST_SECRET,
    now,
  });
  const problems = await verifyReceipt(receipt, ANSWER, TEST_SECRET, { now: new Date("2026-12-31T00:00:01.000Z") });
  assert.ok(problems.includes("receipt has expired"));
});

test("the receipt carries no sources and says so when nothing was checked", async () => {
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [],
    coverage: ANSWER.coverage,
    licenceSources: [],
    secret: TEST_SECRET,
  });
  assert.equal(receipt.licence_check.status, "no-sources-checked");
  assert.deepEqual(receipt.sources, []);
  assert.deepEqual(receipt.licence_check.licence_row_ids, []);
  assert.deepEqual(receipt.licence_check.sources, []);
});

test("the licence gate blocks a source without an approved, permitting licence", () => {
  const source = { source_class: "property", licence_check: GOOD_LICENCE };
  assert.deepEqual(checkLicences([]), { ok: true, blockers: [] });
  assert.equal(checkLicences([source]).ok, true);

  const variants = [
    ["no licence check", { source_class: "property" }],
    ["non-commercial", { ...source, licence_check: { ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, commercial_use: false } } }],
    ["no redistribution", { ...source, licence_check: { ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, redistribution: false } } }],
    ["expired", { ...source, licence_check: { ...GOOD_LICENCE, expiry_ok: false } }],
    ["no terms hash", { ...source, licence_check: { ...GOOD_LICENCE, terms_sha256: "not-a-hash" } }],
    ["no licence id", { ...source, licence_check: { ...GOOD_LICENCE, licence_id: "" } }],
  ];
  for (const [name, bad] of variants) {
    const result = checkLicences([bad]);
    assert.equal(result.ok, false, `${name} should block`);
    assert.ok(result.blockers.length > 0, `${name} should name a blocker`);
  }
});
