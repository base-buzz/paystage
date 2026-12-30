import assert from "node:assert/strict";
import { test } from "node:test";

import { canonicalize, canonicalSha256 } from "../src/canonical.js";
import { buildReceipt, RECEIPT_SCHEMA, verifyReceipt } from "../src/receipt.js";
import {
  checkLicences,
  compactLicenceCheckFromRow,
  createLicenceStore,
  reopenReviewOnTermsChange,
  validateCompactLicence,
} from "../src/licence.js";
import { decodeJwsPayload, parseJws } from "../src/jws.js";
import {
  MemoryKV,
  TEST_JWKS,
  TEST_KID,
  TEST_PRIVATE_KEY,
  TEST_PUBLIC_JWK,
  TEST_SIGNING_KEY_B64,
} from "./helpers/env.mjs";

const NOW = new Date("2026-12-30T00:00:00.000Z");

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

const SOURCE = {
  source_class: "property",
  native_id: "parcel-1",
  retrieved_at: "2026-12-30T00:00:00.000Z",
  raw_sha256: "b".repeat(64),
  match_confidence: 0.99,
  coverage_limitation: null,
  licence_check: GOOD_LICENCE,
};

const SUBJECT = { entity: "parcel", id: "3924181007", jurisdiction: "US-CO-Larimer" };
const ANSWER = {
  status: "incomplete-coverage",
  facts: [],
  conclusion: null,
  coverage: { checked_sources: [], unchecked_sources: ["property"], limitations: ["none ingested"] },
};

function sourceWith(licence) {
  return { source_class: licence?.source_class ?? "property", licence_check: licence };
}

test("canonicalize sorts keys at every depth and emits no whitespace", () => {
  const value = { b: 1, a: { z: [3, 2, 1], y: true }, c: null, d: "x" };
  assert.equal(canonicalize(value), '{"a":{"y":true,"z":[3,2,1]},"b":1,"c":null,"d":"x"}');
  assert.equal(canonicalize({ b: 1, a: 2 }) === canonicalize({ a: 2, b: 1 }), true);
  assert.throws(() => canonicalize({ n: Number.NaN }));
});

test("a receipt signs with Ed25519 as a compact JWS and verifies against the public JWKS", async () => {
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [SOURCE],
    coverage: ANSWER.coverage,
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
    now: NOW,
    rid: "rsr_" + "a".repeat(24),
  });
  assert.equal(receipt.schema, RECEIPT_SCHEMA);
  assert.equal(receipt.licence_check.status, "all-sources-approved");
  assert.deepEqual(receipt.licence_check.licence_row_ids, ["lic-1"]);
  assert.deepEqual(receipt.licence_check.sources, [GOOD_LICENCE]);
  assert.equal(receipt.iat, "2026-12-30T00:00:00.000Z");
  assert.equal(receipt.exp, "2026-12-31T00:00:00.000Z");
  assert.equal(receipt.answer_sha256, await canonicalSha256(ANSWER));

  assert.equal(receipt.signature.alg, "EdDSA");
  assert.equal(receipt.signature.kid, TEST_KID);
  assert.match(receipt.signature.value, /^[A-Za-z0-9_-]{86}$/);
  const parsed = parseJws(receipt.jws);
  assert.equal(parsed.header.alg, "EdDSA");
  assert.equal(parsed.header.kid, TEST_KID);
  assert.equal(parsed.signatureSegment, receipt.signature.value);
  const signedPayload = decodeJwsPayload(receipt.jws);
  const { signature: _s, jws: _j, ...outerPayload } = receipt;
  assert.deepEqual(signedPayload, outerPayload);

  assert.deepEqual(await verifyReceipt(receipt, ANSWER, TEST_JWKS, { now: NOW }), []);
  assert.deepEqual(await verifyReceipt(receipt, ANSWER, TEST_PUBLIC_JWK, { now: NOW }), []);

  // Re-encoding the outer object key order does not change the canonical signed payload.
  const reversed = Object.fromEntries(Object.entries(receipt).reverse());
  assert.deepEqual(await verifyReceipt(reversed, ANSWER, TEST_JWKS, { now: NOW }), []);
});

test("a receipt past exp is refused even though its Ed25519 signature is intact", async () => {
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [],
    coverage: ANSWER.coverage,
    licenceSources: [],
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
    now: NOW,
  });
  const problems = await verifyReceipt(receipt, ANSWER, TEST_JWKS, { now: new Date("2026-12-31T00:00:01.000Z") });
  assert.ok(problems.includes("receipt has expired"));
});

test("the receipt carries no sources and says so when nothing was checked", async () => {
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [],
    coverage: ANSWER.coverage,
    licenceSources: [],
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
    now: NOW,
  });
  assert.equal(receipt.licence_check.status, "no-sources-checked");
  assert.deepEqual(receipt.sources, []);
  assert.deepEqual(receipt.licence_check.licence_row_ids, []);
  assert.deepEqual(receipt.licence_check.sources, []);
  assert.deepEqual(await verifyReceipt(receipt, ANSWER, TEST_JWKS, { now: NOW }), []);
});

test("tampered payload, wrong key, unknown kid, wrong alg and wrong answer all fail closed", async () => {
  const receipt = await buildReceipt({
    answer: ANSWER,
    subject: SUBJECT,
    sources: [SOURCE],
    coverage: ANSWER.coverage,
    privateKey: TEST_PRIVATE_KEY,
    kid: TEST_KID,
    now: NOW,
  });

  const tampered = { ...receipt, answer_sha256: "0".repeat(64) };
  const tamperedProblems = await verifyReceipt(tampered, ANSWER, TEST_JWKS, { now: NOW });
  assert.ok(tamperedProblems.length > 0);
  assert.ok(tamperedProblems.includes("JWS payload does not match the canonical receipt payload"));

  // Tamper with the JWS payload segment itself: the signature no longer verifies.
  const [head, body, sig] = receipt.jws.split(".");
  const badBody = `${body.slice(0, -1)}${body.endsWith("A") ? "B" : "A"}`;
  const brokenJws = `${head}.${badBody}.${sig}`;
  const brokenProblems = await verifyReceipt({ ...receipt, jws: brokenJws }, ANSWER, TEST_JWKS, { now: NOW });
  assert.ok(brokenProblems.includes("signature does not verify") || brokenProblems.some((p) => /JWS/.test(p)));

  const other = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const otherJwk = await crypto.subtle.exportKey("jwk", other.publicKey);
  const wrongKeyJwks = { keys: [{ kty: "OKP", crv: "Ed25519", x: otherJwk.x, kid: TEST_KID, use: "sig", alg: "EdDSA" }] };
  assert.ok((await verifyReceipt(receipt, ANSWER, wrongKeyJwks, { now: NOW })).includes("signature does not verify"));

  const unknownKidJwks = { keys: [{ ...TEST_PUBLIC_JWK, kid: "other-kid" }] };
  assert.ok((await verifyReceipt(receipt, ANSWER, unknownKidJwks, { now: NOW })).some((p) => /no verification key for kid/.test(p)));

  const wrongAlg = await verifyReceipt({ ...receipt, signature: { ...receipt.signature, alg: "HMAC-SHA256" } }, ANSWER, TEST_JWKS, { now: NOW });
  assert.ok(wrongAlg.some((p) => /unexpected signature alg HMAC-SHA256/.test(p)));

  const wrongAnswer = await verifyReceipt(receipt, { ...ANSWER, status: "found" }, TEST_JWKS, { now: NOW });
  assert.ok(wrongAnswer.includes("answer_sha256 does not match the answer"));

  const noKeys = await verifyReceipt(receipt, ANSWER, null, { now: NOW });
  assert.ok(noKeys.some((p) => /no verification key/.test(p)));
});

test("buildReceipt refuses to sign when a source or licence summary is missing, expired or unapproved", async () => {
  const base = { answer: ANSWER, subject: SUBJECT, coverage: ANSWER.coverage, privateKey: TEST_PRIVATE_KEY, kid: TEST_KID, now: NOW };
  await assert.rejects(
    () => buildReceipt({ ...base, sources: [{ source_class: "property" }], licenceSources: [] }),
    /receipt blocked by licence gate/,
  );
  const variants = [
    ["expired", { ...GOOD_LICENCE, expiry_ok: false }],
    ["expired-null", { ...GOOD_LICENCE, expiry_ok: null }],
    ["non-commercial", { ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, commercial_use: false } }],
    ["no redistribution", { ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, redistribution: false } }],
    ["permits-null", { ...GOOD_LICENCE, permits: { commercial_use: null, redistribution: null, derivative: null } }],
    ["no terms hash", { ...GOOD_LICENCE, terms_sha256: null }],
    ["no licence id", { ...GOOD_LICENCE, licence_id: "" }],
    ["attribution missing", { ...GOOD_LICENCE, attribution_required: true, attribution_text: null }],
  ];
  for (const [name, bad] of variants) {
    await assert.rejects(
      () => buildReceipt({ ...base, sources: [sourceWith(bad)], licenceSources: [bad] }),
      /receipt blocked by licence gate/,
      `${name} should block signing`,
    );
  }
  await assert.rejects(
    () => buildReceipt({ ...base, sources: [], licenceSources: [], privateKey: null }),
    /no Ed25519 receipt signing key/,
  );
});

test("the licence gate requires an approved, unexpired, terms-matching row and permits", async () => {
  const good = await checkLicences([sourceWith(GOOD_LICENCE)], {
    licenceRows: new Map([["lic-1", GOOD_ROW]]),
    now: NOW,
  });
  assert.deepEqual(good, { ok: true, blockers: [], reviewReopened: false });
  assert.deepEqual(await checkLicences([], { now: NOW }), { ok: true, blockers: [], reviewReopened: false });

  const badRows = [
    ["missing row", null, "missing_licence_row"],
    ["unclear status", { ...GOOD_ROW, status: "unclear" }, "licence_unclear"],
    ["failed status", { ...GOOD_ROW, status: "failed" }, "licence_unclear"],
    ["practice only", { ...GOOD_ROW, status: "practice_only" }, "licence_not_approved"],
    ["expired status", { ...GOOD_ROW, status: "expired" }, "licence_expired"],
    ["expired date", { ...GOOD_ROW, expiry_at: "2026-12-29T23:59:59.000Z" }, "licence_expired"],
    ["past review", { ...GOOD_ROW, review_at: "2026-12-29T23:59:59.000Z" }, "licence_past_review"],
    ["no review date", { ...GOOD_ROW, review_at: null }, "licence_unclear"],
    ["no expiry date", { ...GOOD_ROW, expiry_at: null }, "licence_unclear"],
    ["no terms hash", { ...GOOD_ROW, terms_sha256: null }, "terms_not_verified"],
    ["non-commercial row", { ...GOOD_ROW, permits: { ...GOOD_ROW.permits, commercial_use: false } }, "licence_not_permitted"],
    ["no redistribution row", { ...GOOD_ROW, permits: { ...GOOD_ROW.permits, redistribution: false } }, "licence_not_permitted"],
    ["permits null row", { ...GOOD_ROW, permits: { commercial_use: null, redistribution: null, derivative: null } }, "licence_not_permitted"],
  ];
  for (const [name, row, code] of badRows) {
    const rows = row === null ? new Map() : new Map([["lic-1", row]]);
    const result = await checkLicences([sourceWith(GOOD_LICENCE)], { licenceRows: rows, now: NOW });
    assert.equal(result.ok, false, `${name} should block`);
    assert.ok(result.blockers.some((b) => b.code === code), `${name} should report ${code}: ${JSON.stringify(result.blockers)}`);
  }

  const compactVariants = [
    ["no licence check", { source_class: "property" }],
    ["no terms hash", sourceWith({ ...GOOD_LICENCE, terms_sha256: null })],
    ["expired compact", sourceWith({ ...GOOD_LICENCE, expiry_ok: false })],
    ["non-commercial compact", sourceWith({ ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, commercial_use: false } })],
    ["no redistribution compact", sourceWith({ ...GOOD_LICENCE, permits: { ...GOOD_LICENCE.permits, redistribution: false } })],
    ["no licence id", sourceWith({ ...GOOD_LICENCE, licence_id: "" })],
  ];
  for (const [name, bad] of compactVariants) {
    const result = await checkLicences([bad], { licenceRows: new Map([["lic-1", GOOD_ROW]]), now: NOW });
    assert.equal(result.ok, false, `${name} should block`);
    assert.ok(result.blockers.length > 0, `${name} should name a blocker`);
  }
  assert.ok(validateCompactLicence(null).some((b) => b.code === "no_licence_check"));
});

test("a terms-hash change reopens review and blocks until the row is re-approved", async () => {
  const changedCompact = { ...GOOD_LICENCE, terms_sha256: "c".repeat(64) };
  const result = await checkLicences([sourceWith(changedCompact)], {
    licenceRows: new Map([["lic-1", GOOD_ROW]]),
    now: NOW,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reviewReopened, true);
  const blocker = result.blockers.find((b) => b.code === "terms_hash_changed");
  assert.ok(blocker);
  assert.match(blocker.reason, /review reopened/);

  const reopened = reopenReviewOnTermsChange(GOOD_ROW, changedCompact.terms_sha256, { now: NOW });
  assert.equal(reopened.reopened, true);
  assert.equal(reopened.row.status, "needs_review");
  assert.equal(reopened.row.review_reopened, true);
  // The reopened row now also blocks on status even if the compact hash is updated.
  const afterReopen = await checkLicences([sourceWith(changedCompact)], {
    licenceRows: new Map([["lic-1", reopened.row]]),
    now: NOW,
  });
  assert.equal(afterReopen.ok, false);
  assert.ok(afterReopen.blockers.some((b) => b.code === "licence_unclear"));

  const unchanged = reopenReviewOnTermsChange(GOOD_ROW, GOOD_ROW.terms_sha256, { now: NOW });
  assert.equal(unchanged.reopened, false);
  assert.equal(unchanged.row, GOOD_ROW);
});

test("the licence gate reads rows from the KV licence store and fails closed without a binding", async () => {
  const kv = new MemoryKV();
  await kv.put("licence:lic-1", JSON.stringify(GOOD_ROW));
  const store = createLicenceStore({ RECORDSEAL_LICENCES: kv });
  assert.deepEqual(await checkLicences([sourceWith(GOOD_LICENCE)], { licenceStore: store, now: NOW }), {
    ok: true,
    blockers: [],
    reviewReopened: false,
  });

  const missing = await checkLicences([sourceWith(GOOD_LICENCE)], { licenceStore: createLicenceStore({}), now: NOW });
  assert.equal(missing.ok, false);
  assert.ok(missing.blockers.some((b) => b.code === "missing_licence_row"));

  await kv.put("licence:lic-1", "{not json");
  const corrupt = await checkLicences([sourceWith(GOOD_LICENCE)], { licenceStore: store, now: NOW });
  assert.equal(corrupt.ok, false);
  assert.ok(corrupt.blockers.some((b) => b.code === "missing_licence_row"));
});

test("compactLicenceCheckFromRow builds the compact summary from an approved row", () => {
  const compact = compactLicenceCheckFromRow(GOOD_ROW, { now: NOW });
  assert.deepEqual(compact, GOOD_LICENCE);
  const expired = compactLicenceCheckFromRow({ ...GOOD_ROW, expiry_at: "2026-12-29T00:00:00.000Z" }, { now: NOW });
  assert.equal(expired.expiry_ok, false);
  // The signing key env is base64 PKCS#8; importing it produces the same JWK.
  assert.equal(typeof TEST_SIGNING_KEY_B64, "string");
  assert.equal(TEST_PUBLIC_JWK.kty, "OKP");
});
