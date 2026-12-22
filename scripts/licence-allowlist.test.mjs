/**
 * #1265 — offline tests for the licence allowlist and the corpus admission rule.
 *
 * The rule: a dataset is admitted only when its licence id is on the written allowlist;
 * `SEE_TERMS_OF_USE` and an absent field are both refused and reported as "licence not stated".
 * No test reads a terms page and none hits the network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { checkLicenceAllowlist } from "./check-licence-allowlist.mjs";
import {
  ABSENT_REPORT,
  admitDataset,
  licenceIdOf,
  loadAllowlist,
} from "./lib/licence-allowlist.mjs";
import { normalizeLicence } from "./lib/socrata-snapshots.mjs";

const allowlist = loadAllowlist();

test("the written allowlist names a source for every admitted and refused id", () => {
  const result = checkLicenceAllowlist();
  assert.deepEqual(result.problems, []);
  assert.equal(allowlist.admitted.length, 23);
  assert.equal(allowlist.refused.length, 2);
  assert.equal(allowlist.counts.admitted, 23);
  assert.equal(allowlist.counts.refused, 2);
  assert.equal(allowlist.counts.distinct_ids, 25);
  for (const entry of [...allowlist.admitted, ...allowlist.refused]) {
    assert.ok(entry.source?.trim(), `${entry.id} names its source`);
  }
  for (const entry of allowlist.refused) {
    assert.ok(entry.reason?.trim(), `${entry.id} names its reason`);
    assert.equal(entry.report, ABSENT_REPORT, `${entry.id} reports licence not stated`);
  }
  assert.equal(allowlist.absent.report, ABSENT_REPORT);
});

test("every allowlisted id is admitted under both field spellings", () => {
  for (const entry of allowlist.admitted) {
    assert.equal(admitDataset({ licenseId: entry.id }, allowlist).admitted, true, entry.id);
    assert.equal(admitDataset({ license_id: entry.id }, allowlist).admitted, true, entry.id);
    assert.equal(licenceIdOf({ licenseId: entry.id }), entry.id);
    assert.equal(licenceIdOf({ license_id: entry.id }), entry.id);
  }
});

test("SEE_TERMS_OF_USE is refused and reported as licence not stated", () => {
  const got = admitDataset({ licenseId: "SEE_TERMS_OF_USE", license: { name: "See Terms of Use" } }, allowlist);
  assert.equal(got.admitted, false);
  assert.equal(got.report, ABSENT_REPORT);
  assert.match(got.reason, /terms page, not a licence/i);
});

test("notspecified is refused and reported as licence not stated", () => {
  const got = admitDataset({ license_id: "notspecified" }, allowlist);
  assert.equal(got.admitted, false);
  assert.equal(got.report, ABSENT_REPORT);
});

test("an absent licence field is refused and reported as licence not stated", () => {
  for (const dataset of [{}, { licenseId: null }, { licenseId: "" }, { licenseId: "   " }, { license_id: undefined }, null]) {
    const got = admitDataset(dataset, allowlist);
    assert.equal(got.admitted, false, JSON.stringify(dataset));
    assert.equal(got.report, ABSENT_REPORT, JSON.stringify(dataset));
  }
});

test("a licence id outside the allowlist is never admitted", () => {
  for (const id of ["MIT", "CC-BY-NC-4.0", "all rights reserved", "PDDL-NOT-REAL"]) {
    const got = admitDataset({ licenseId: id }, allowlist);
    assert.equal(got.admitted, false, id);
    assert.equal(got.report, "licence not on the allowlist", id);
  }
});

test("normalizeLicence keeps the licence metadata but admission is decided by licenseId", () => {
  const admitted = normalizeLicence({ licenseId: "PUBLIC_DOMAIN", license: { name: "Public Domain" } }, allowlist);
  assert.equal(admitted.admitted, true);
  assert.equal(admitted.licenseId, "PUBLIC_DOMAIN");
  assert.equal(admitted.report, null);
  assert.equal(admitted.name, "Public Domain");

  const terms = normalizeLicence({ licenseId: "SEE_TERMS_OF_USE", license: { name: "See Terms of Use" } }, allowlist);
  assert.equal(terms.admitted, false);
  assert.equal(terms.report, ABSENT_REPORT);
  assert.equal(terms.licenseId, "SEE_TERMS_OF_USE");

  const absent = normalizeLicence({ license: { name: "See Terms of Use" } }, allowlist);
  assert.equal(absent.admitted, false);
  assert.equal(absent.report, ABSENT_REPORT);
  assert.equal(absent.licenseId, null);
});
