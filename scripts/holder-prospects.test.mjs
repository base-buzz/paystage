/**
 * #744 — offline checks for the holder prospect list.
 *
 * The row's done-when names three properties that must not drift: the list is under $10B, it is
 * deterministic (sorted, stable), and every named institution has a contact route. These tests
 * read the committed artefact and a small fixture; they never touch the network.
 *
 * Run with `node --test scripts/holder-prospects.test.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import {
  ASSET_CEILING_USD,
  buildArtefact,
  contactRouteFor,
  fdicInstitutionPage,
  normalizeWebsite,
  validateArtefact,
} from "./lib/holder-prospects.mjs";

const ROOT = resolve(import.meta.dirname, "..");
/**
 * **The artefact is no longer in the tree (docs/MOAT.md §2, 2026-12-12).** A scored target list is the moat, so it lives in `loop.documents` and a checkout does
 * not carry it. The test therefore skips when the file is absent — and says so out loud, because a guard that silently passes on a missing input is a guard
 * that stopped guarding. A copy at `/tmp/holder-prospects.local.json` runs the full assertions — a path rather than an env var, because every env name in the code must be in the
 * access table and a test-only variable is not a deployment setting.
 */
const ARTEFACT = existsSync("/tmp/holder-prospects.local.json") ? "/tmp/holder-prospects.local.json" : join(ROOT, "docs/state/holder-prospects.json");
const artefact = existsSync(ARTEFACT) ? JSON.parse(readFileSync(ARTEFACT, "utf8")) : null;

test("the artefact is sorted, entirely under $10B, and every record has a contact route", { skip: artefact ? false : "the artefact is store-only now (docs/MOAT.md §2); a copy at /tmp/holder-prospects.local.json runs it" }, () => {
  assert.deepEqual(validateArtefact(artefact), []);
  assert.equal(artefact.source.fetchedOn, artefact.source.fetchedOn.trim());
  assert.match(artefact.source.fetchedOn, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(artefact.counts.under10b, artefact.records.length);
  assert.ok(artefact.records.length > 0);

  for (let i = 1; i < artefact.records.length; i += 1) {
    assert.ok(artefact.records[i].cert > artefact.records[i - 1].cert, "records must be strictly sorted by certificate");
  }
  for (const record of artefact.records) {
    assert.ok(record.totalAssetsUsd < ASSET_CEILING_USD, `${record.name} is not under $10B`);
    assert.ok(record.totalAssetsUsd >= 0);
    assert.ok(record.contactRoute && record.contactRoute.trim(), `${record.name} has no contact route`);
    assert.ok(["website", "fdic-institution-page"].includes(record.contactRouteType));
  }
});

test("the first ten named institutions each carry a contact route, and they are the first ten records", { skip: artefact ? false : "the artefact is store-only now (docs/MOAT.md §2)" }, () => {
  const firstTen = artefact.records.slice(0, 10);
  assert.equal(firstTen.length, 10);
  for (const record of firstTen) {
    assert.ok(record.name);
    assert.ok(record.contactRoute.startsWith("http"));
  }
  assert.deepEqual(firstTen.map((record) => record.cert), [35, 39, 41, 49, 50, 51, 52, 54, 58, 70]);
});

test("the builder drops missing assets, excludes $10B and above, and restores cert order", () => {
  const rows = [
    { CERT: "20", NAME: "Twenty", CITY: "B", STALP: "NY", ASSET: 10_000_000, WEBADDR: "www.twenty.bank" },
    { CERT: "3", NAME: "Three", CITY: "A", STALP: "AL", ASSET: 999_999, WEBADDR: "www.three.bank" },
    { CERT: "9", NAME: "No Assets", CITY: "C", STALP: "CA" },
    { CERT: "10", NAME: "Ten", CITY: "D", STALP: "TX", ASSET: 2_000_000, WEBADDR: "" },
  ];
  const built = buildArtefact({ rows, fetchedOn: "2026-12-09", index: { name: "fixture", createTimestamp: "2026-12-09T00:00:00Z" } });
  assert.equal(built.records.length, 2);
  assert.deepEqual(built.records.map((record) => record.cert), [3, 10]);
  assert.equal(built.counts.missingAssets, 1);
  assert.equal(built.counts.atLeast10b, 1);
  assert.equal(built.records[0].totalAssetsUsd, 999_999_000);
  assert.equal(built.records[1].contactRoute, fdicInstitutionPage(10));
  assert.equal(built.records[1].contactRouteType, "fdic-institution-page");
  assert.deepEqual(validateArtefact(built), []);
});

test("a website keeps an explicit scheme and gets https only when the API value has none", () => {
  assert.equal(normalizeWebsite("www.example.bank"), "https://www.example.bank");
  assert.equal(normalizeWebsite("http://www.example.bank"), "http://www.example.bank");
  assert.equal(normalizeWebsite("  https://www.example.bank  "), "https://www.example.bank");
  assert.equal(normalizeWebsite(""), null);
  assert.deepEqual(contactRouteFor(77, null), {
    contactRoute: "https://banks.data.fdic.gov/bankfind-suite/bankfind/details/77",
    contactRouteType: "fdic-institution-page",
  });
});

test("validation bites: an out-of-band asset, an unsorted pair and an empty route each fail", { skip: artefact ? false : "the artefact is store-only now (docs/MOAT.md §2)" }, () => {
  const copy = structuredClone(artefact);
  copy.records[0].totalAssetsUsd = ASSET_CEILING_USD;
  copy.records[1].cert = copy.records[0].cert - 1;
  copy.records[2].contactRoute = "";
  const problems = validateArtefact(copy);
  assert.ok(problems.some((problem) => /not under \$10B/.test(problem)));
  assert.ok(problems.some((problem) => /not strictly ascending/.test(problem)));
  assert.ok(problems.some((problem) => /contactRoute is empty/.test(problem)));
});
