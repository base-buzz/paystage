/**
 * #723 — offline tests for the municipal Socrata scan.
 *
 * The row names one trap: Socrata's catalogue is federated, so a portal search can return
 * another jurisdiction's dataset. These tests pin the classification, the amount/owner
 * requirement, and the guard's refusal to let a foreign hit become one of the portal's own.
 *
 * Run with `node --test scripts/municipal-socrata.test.mjs` (wired into ci-local).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assessHit,
  classifyHit,
  countPortal,
  normalizeDomain,
  summarize,
  validateScan,
} from "./lib/municipal-socrata.mjs";

const AUSTIN = { id: "datahub.austintexas.gov", domain: "datahub.austintexas.gov", aliases: ["data.austintexas.gov"], jurisdiction: "City of Austin" };
const CHICAGO = { id: "data.cityofchicago.org", domain: "data.cityofchicago.org", aliases: [], jurisdiction: "City of Chicago" };

function catalogResult({ id = "abcd-1234", domain = "datahub.austintexas.gov", name = "Unclaimed Property", type = "dataset", lens = "tabular", fields = [], names = [], types = [] } = {}) {
  return {
    resource: { id, name, type, lens_view_type: lens, columns_field_name: fields, columns_name: names, columns_datatype: types },
    metadata: { domain },
    permalink: `https://${domain}/d/${id}`,
  };
}

const AMOUNT_RESULT = catalogResult({
  fields: ["payee_name", "check_amount"],
  names: ["Payee Name", "Check Amount"],
  types: ["Text", "Money"],
});
const NAMES_ONLY = catalogResult({ fields: ["last", "first"], names: ["Last Name", "First Name"], types: ["Text", "Text"] });
const TEXAS_FILE = catalogResult({ id: "3un9-h9it", domain: "datahub.austintexas.gov", name: "Texas Unclaimed Property Listing", type: "file", lens: "blobby" });
const FOREIGN_AMOUNT = catalogResult({ domain: "data.texas.gov", fields: ["payee", "amount"], names: ["Payee", "Amount"], types: ["Text", "Money"] });

test("a result from another jurisdiction is foreign, never the portal's own", () => {
  const verdict = classifyHit(CHICAGO, AMOUNT_RESULT);
  assert.equal(verdict.classification, "foreign");
  assert.match(verdict.reason, /datahub\.austintexas\.gov/);

  /* Even a dataset that carries exactly the right columns is not usable for a portal it does not belong to. */
  const assessed = assessHit(CHICAGO, AMOUNT_RESULT);
  assert.equal(assessed.classification, "foreign");
  assert.equal(assessed.usable, false);
  assert.match(assessed.reason, /outside data\.cityofchicago\.org/);

  assert.equal(classifyHit(AUSTIN, AMOUNT_RESULT).classification, "own");
  /* A declared alias is the same jurisdiction (Austin runs two Socrata hosts). */
  assert.equal(classifyHit(AUSTIN, catalogResult({ domain: "data.austintexas.gov" })).classification, "own");
  assert.equal(normalizeDomain("https://WWW.Data.CityofChicago.org/"), "data.cityofchicago.org");
});

test("a dataset without an amount column is a hit but not usable, and says why", () => {
  const assessed = assessHit(AUSTIN, NAMES_ONLY);
  assert.equal(assessed.classification, "own");
  assert.equal(assessed.usable, false);
  assert.equal(assessed.amountColumns.length, 0);
  assert.equal(assessed.ownerColumns.length, 2);
  assert.match(assessed.reason, /no amount column/);
});

test("a non-tabular attachment is a hit but not usable", () => {
  const assessed = assessHit(AUSTIN, TEXAS_FILE);
  assert.equal(assessed.tabular, false);
  assert.equal(assessed.usable, false);
  assert.match(assessed.reason, /non-tabular/);
});

test("a tabular dataset with amounts and an owner identifier is usable", () => {
  const assessed = assessHit(AUSTIN, AMOUNT_RESULT);
  assert.equal(assessed.tabular, true);
  assert.deepEqual(assessed.amountColumns, ["check_amount"]);
  assert.deepEqual(assessed.ownerColumns, ["payee_name"]);
  assert.equal(assessed.usable, true);
  assert.equal(assessed.reason, null);
});

function portalWith(hits, overrides = {}) {
  const portal = { id: AUSTIN.id, domain: AUSTIN.domain, aliases: AUSTIN.aliases, jurisdiction: AUSTIN.jurisdiction, population: 1000, status: "ok", queries: [{ query: "unclaimed", date: "2026-12-05" }], hits, ...overrides };
  portal.counts = countPortal(portal);
  return portal;
}

function validScan() {
  const ownHit = { ...assessHit(AUSTIN, AMOUNT_RESULT), query: "unclaimed", scannedAt: "2026-12-05", rowCount: 732, hitRate: 0.732 };
  const nameOnly = { ...assessHit(AUSTIN, NAMES_ONLY), query: "unclaimed", scannedAt: "2026-12-05" };
  const portals = [portalWith([ownHit, nameOnly])];
  return {
    schemaVersion: 1,
    scannedAt: "2026-12-05",
    queries: ["unclaimed"],
    portals,
    federation: { query: "unclaimed", date: "2026-12-05", searchContext: null, resultSetSize: 36, returned: 36, domains: [{ domain: "datahub.austintexas.gov", count: 1 }, { domain: "data.texas.gov", count: 1 }] },
    summary: summarize(portals),
  };
}

test("the committed-artefact rules accept a small valid scan", () => {
  assert.deepEqual(validateScan(validScan()), []);
});

test("a foreign hit cannot be dressed up as the portal's own", () => {
  const scan = validScan();
  const foreign = { ...assessHit(AUSTIN, FOREIGN_AMOUNT), query: "unclaimed", scannedAt: "2026-12-05" };
  scan.portals[0].hits.push(foreign);
  scan.portals[0].counts = countPortal(scan.portals[0]);
  scan.summary = summarize(scan.portals);
  /* A foreign hit is allowed in the record only as an unusable, labelled observation. */
  assert.deepEqual(validateScan(scan), []);

  foreign.usable = true;
  assert.ok(validateScan(scan).some((problem) => /foreign hit may not be usable/.test(problem)));

  foreign.classification = "own";
  foreign.usable = false;
  assert.ok(validateScan(scan).some((problem) => /own hit's domain/.test(problem)));
});

test("an own hit cannot be usable without an amount column or an owner identifier", () => {
  const scan = validScan();
  const hit = scan.portals[0].hits[0];
  hit.amountColumns = [];
  hit.usable = true;
  assert.ok(validateScan(scan).some((problem) => /usable without an amount column/.test(problem)));

  const noOwner = validScan();
  noOwner.portals[0].hits[0].ownerColumns = [];
  noOwner.portals[0].hits[0].usable = true;
  assert.ok(validateScan(noOwner).some((problem) => /usable without an owner identifier/.test(problem)));
});

test("stored counts and the summary must re-derive from the hits", () => {
  const scan = validScan();
  scan.portals[0].counts.withAmounts = 99;
  assert.ok(validateScan(scan).some((problem) => /stored counts do not re-derive/.test(problem)));

  const badSummary = validScan();
  badSummary.summary.foreign = 7;
  assert.ok(validateScan(badSummary).some((problem) => /summary\.foreign/.test(problem)));
});

test("every query record carries the query string and the date", () => {
  const scan = validScan();
  scan.portals[0].queries = [{ query: "unclaimed" }];
  assert.ok(validateScan(scan).some((problem) => /without a date/.test(problem)));
});

test("the federation control is counted separately from the portal hits", () => {
  const scan = validScan();
  assert.equal(scan.summary.portals, 1);
  assert.equal(scan.summary.hits, 2);
  assert.equal(scan.summary.foreign, 0);
  assert.ok(scan.federation.domains.length > 1);
});
