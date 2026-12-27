#!/usr/bin/env node
/**
 * #2143: the address screen's notice-coverage module against the committed scan.
 *
 * docs/state/sanctions/notice-address-coverage.json is the authority for the 212 of 514
 * (41.2%) notice-dated / 302 snapshot first-seen split. The generated preflight module
 * must equal a fresh render, and the numbers must be re-derived here rather than typed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  DEFAULT_IN,
  DEFAULT_OUT,
  GENERATOR,
  buildCoverageRecords,
  coverageMeta,
  renderCoverageModule,
} from "./build-sanctioned-address-notice-coverage.mjs";
import { collectPresentSdnAddressesFromIndex } from "./join-address-notices-fr.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COVERAGE = JSON.parse(readFileSync(DEFAULT_IN, "utf8"));
const COMMITTED = readFileSync(DEFAULT_OUT, "utf8");
const INDEX_TEXT = readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8");

test("the committed module is a fresh render of the coverage JSON", () => {
  assert.equal(COMMITTED, renderCoverageModule(COVERAGE));
  const check = spawnSync(process.execPath, [join(ROOT, GENERATOR), "--check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr || check.stdout);
  assert.match(check.stdout, /212 of 514 notice-dated \(41\.2%\), 302 snapshot first-seen/);
});

test("pins the 212 of 514 (41.2%) notice / 302 snapshot split against the JSON", () => {
  assert.equal(COVERAGE.covered.total, 212);
  assert.equal(COVERAGE.covered.singular, 127);
  assert.equal(COVERAGE.covered.pluralNew, 85);
  assert.equal(COVERAGE.covered.of, 514);
  assert.equal(COVERAGE.uncovered, 302);
  assert.equal(COVERAGE.covered.total + COVERAGE.uncovered, COVERAGE.covered.of);

  const meta = coverageMeta(COVERAGE);
  const expectedPercent = Math.round((COVERAGE.covered.total / COVERAGE.covered.of) * 1000) / 10;
  assert.equal(meta.covered.percent, expectedPercent);
  assert.equal(meta.covered.percent.toFixed(1), "41.2");
  assert.equal(meta.covered.total, COVERAGE.covered.total);
  assert.equal(meta.covered.of, COVERAGE.covered.of);
  assert.equal(meta.uncovered, COVERAGE.uncovered);
  assert.equal(meta.readDate, COVERAGE.readDate);
  assert.equal(meta.readDate, "2026-12-27");

  const records = buildCoverageRecords(COVERAGE);
  assert.equal(records.length, COVERAGE.covered.of);
  assert.equal(records.filter((row) => row.listedFromSource === "notice").length, COVERAGE.covered.total);
  assert.equal(records.filter((row) => row.listedFromSource === "snapshot").length, COVERAGE.uncovered);
  assert.equal(records.every((row) => row.listedFromEstimated === (row.listedFromSource === "snapshot")), true);
});

test("every record is one of the 514 present OFAC SDN addresses, and both sources keep their shape", () => {
  const indexRows = collectPresentSdnAddressesFromIndex(INDEX_TEXT);
  assert.equal(indexRows.length, COVERAGE.covered.of);
  const records = buildCoverageRecords(COVERAGE);
  assert.deepEqual(
    records.map((row) => row.address).sort(),
    indexRows.map((row) => row.address).sort(),
  );

  // A notice-dated record carries the document number + action date and is not estimated.
  const notice = records.find((row) => row.address === "0x038989cbb1710c72b9920dc4fa529158f463e72c");
  assert.deepEqual(notice.listedFromNotice, {
    documentNumber: "2026-10518",
    actionDate: "2026-05-20",
    publicationDate: "2026-05-27",
  });
  assert.equal(notice.listedFromSource, "notice");
  assert.equal(notice.listedFromEstimated, false);
  assert.equal(notice.listedFrom, null);

  // A snapshot record carries no notice date: estimated flag, first-seen snapshot, null notice.
  const snapshot = records.find((row) => row.address === "0x0330070fd38ec3bb94f58fa55d40368271e9e54a");
  assert.equal(snapshot.listedFromSource, "snapshot");
  assert.equal(snapshot.listedFromEstimated, true);
  assert.equal(snapshot.listedFrom, "2026-12-26");
  assert.equal(snapshot.listedFromNotice, null);
  assert.equal("documentNumber" in snapshot, false);
  assert.equal("actionDate" in snapshot, false);

  // The 302 are not given invented notice dates anywhere in the module.
  for (const fallback of COVERAGE.snapshotFallbacks) {
    assert.equal(fallback.documentNumber, null);
    assert.equal(fallback.actionDate, null);
    assert.equal(fallback.publicationDate, null);
    assert.equal(fallback.listedFromEstimated, true);
  }
});
