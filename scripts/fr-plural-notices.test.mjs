#!/usr/bin/env node
/**
 * #2142: plural-title Federal Register notices in the address notice join.
 *
 * The tests run offline from scripts/fixtures/fr-ofac-notice (read 2026-12-27). No test calls
 * the live Federal Register API; the committed notice-address-coverage.json is the measured
 * scan output and is checked for internal consistency and against the index's 514 present
 * OFAC SDN addresses.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  FR_FIXTURE_DIR,
  OFAC_NOTICE_TITLE_PLURAL,
  OFAC_NOTICE_TITLE_PLURAL_VARIANT,
  OFAC_NOTICE_TITLE_SINGULAR,
  compactNoticeText,
  findAddressInCompactNotice,
  findAddressInNotice,
  isOfacNoticeTitle,
  isOfacRemovalNotice,
  ofacNoticeTitleKind,
  parseActionDate,
  parseIssuedDate,
  parseOnOfacActionDate,
} from "./lib/fr-ofac-notice.mjs";
import {
  collectPresentSdnAddressesFromIndex,
  frCorpusListUrl,
  normaliseScanTargets,
  rawTextUrlFor,
  readOfflineCorpus,
  renderCoverageOutput,
  scanNoticeDocuments,
  selectOfacNoticeDocuments,
} from "./join-address-notices-fr.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = FR_FIXTURE_DIR;
const READ_DATE = "2026-12-27";
const PLURAL_DOC = JSON.parse(readFileSync(join(FIXTURE, "2022-25808.json"), "utf8"));
const PLURAL_RAW = readFileSync(join(FIXTURE, "2022-25808.txt"), "utf8");
const SINGULAR_DOC = JSON.parse(readFileSync(join(FIXTURE, "2025-15668.json"), "utf8"));
const SINGULAR_RAW = readFileSync(join(FIXTURE, "2025-15668.txt"), "utf8");
const REMOVAL_DOC = JSON.parse(readFileSync(join(FIXTURE, "2025-05096.json"), "utf8"));
const REMOVAL_RAW = readFileSync(join(FIXTURE, "2025-05096.txt"), "utf8");
const SCAN_ADDRESSES = JSON.parse(readFileSync(join(FIXTURE, "scan-addresses.json"), "utf8"));
const INDEX_TEXT = readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8");
const COVERAGE = JSON.parse(
  readFileSync(join(ROOT, "docs/state/sanctions/notice-address-coverage.json"), "utf8"),
);
const SDN_PRESENT = collectPresentSdnAddressesFromIndex(INDEX_TEXT);

test("the fixtures record 2022-25808 (plural) and 2025-15668 (singular) at read date 2026-12-27", () => {
  const manifest = JSON.parse(readFileSync(join(FIXTURE, "manifest.json"), "utf8"));
  assert.equal(manifest.readDate, READ_DATE);
  assert.equal(PLURAL_DOC._fixture.readDate, READ_DATE);
  assert.equal(SINGULAR_DOC._fixture.readDate, READ_DATE);
  assert.equal(PLURAL_DOC.title, OFAC_NOTICE_TITLE_PLURAL);
  assert.equal(PLURAL_DOC.publication_date, "2022-11-28");
  assert.equal(PLURAL_DOC.raw_text_url, "https://www.federalregister.gov/documents/full_text/text/2022/11/28/2022-25808.txt");
  // DATES points at the supplement; the action date is the body sentence.
  assert.equal(PLURAL_DOC.dates, "See SUPPLEMENTARY INFORMATION section for effective date(s).");
  assert.equal("action_date" in PLURAL_DOC, false);
  assert.equal(SINGULAR_DOC.title, OFAC_NOTICE_TITLE_SINGULAR);
  assert.equal(SINGULAR_DOC.publication_date, "2025-08-18");
  assert.equal(SINGULAR_DOC.dates, "This action was issued on August 14, 2025. See SUPPLEMENTARY INFORMATION for relevant dates.");
  assert.equal(SINGULAR_DOC.raw_text_url, "https://www.federalregister.gov/documents/full_text/text/2025/08/18/2025-15668.txt");
  assert.ok(PLURAL_RAW.includes("[[Page 73071]]"), "the plural fixture carries page markers");
  assert.ok(SINGULAR_RAW.includes("[[Page 40147]]"), "the singular fixture carries page markers");
  assert.equal(manifest.sources.pluralDocument.url, "https://www.federalregister.gov/api/v1/documents/2022-25808.json");
  assert.equal(manifest.sources.pluralRawText.url, "https://www.federalregister.gov/documents/full_text/text/2022/11/28/2022-25808.txt");
  assert.equal(manifest.sources.singularListingDocument.url, "https://www.federalregister.gov/api/v1/documents/2025-15668.json");
  assert.equal(manifest.verifiedCounts.pluralAddressesOf514, 23);
  assert.deepEqual(manifest.scanCorpus.documents, ["2022-25808", "2025-15668"]);
});

test("both title forms are accepted; non-OFAC titles are rejected", () => {
  assert.equal(isOfacNoticeTitle(OFAC_NOTICE_TITLE_SINGULAR), true);
  assert.equal(isOfacNoticeTitle(OFAC_NOTICE_TITLE_PLURAL), true);
  assert.equal(isOfacNoticeTitle(OFAC_NOTICE_TITLE_PLURAL_VARIANT), true);
  assert.equal(ofacNoticeTitleKind(OFAC_NOTICE_TITLE_SINGULAR), "singular");
  assert.equal(ofacNoticeTitleKind(OFAC_NOTICE_TITLE_PLURAL), "plural");
  assert.equal(ofacNoticeTitleKind(OFAC_NOTICE_TITLE_PLURAL_VARIANT), "plural-variant");
  assert.equal(isOfacNoticeTitle("Correction to Notice of OFAC Sanctions Actions"), false);
  assert.equal(isOfacNoticeTitle("Inflation Adjustment of Civil Monetary Penalties"), false);
  assert.equal(isOfacNoticeTitle("Something else"), false);
  assert.equal(isOfacNoticeTitle(""), false);

  // The plural designations are not removal notices; the removal wording is still required.
  assert.equal(
    isOfacRemovalNotice({ title: PLURAL_DOC.title, abstract: PLURAL_DOC.abstract, text: PLURAL_RAW }),
    false,
  );
  assert.equal(
    isOfacRemovalNotice({ title: PLURAL_DOC.title, abstract: "An entity was removed from the SDN List." }),
    true,
  );
  assert.equal(isOfacRemovalNotice({ title: REMOVAL_DOC.title, abstract: REMOVAL_DOC.abstract, text: REMOVAL_RAW }), true);
  assert.equal(isOfacRemovalNotice({ title: "Something else", abstract: "removed from the SDN List" }), false);
});

test("action date: singular DATES and plural body sentence, never invented", () => {
  assert.equal(parseIssuedDate("This action was issued on August 14, 2025. See Supplement."), "2025-08-14");
  assert.equal(parseOnOfacActionDate("On November 9, 2022, OFAC determined that the property"), "2022-11-09");
  assert.equal(parseOnOfacActionDate("On October 20, 2023 OFAC determined that"), "2023-10-20");
  assert.equal(parseOnOfacActionDate("On September 25, 2023, the Director of OFAC determined that"), "2023-09-25");
  // A historical sentence without OFAC is not the action date.
  assert.equal(parseOnOfacActionDate("On May 28, 2003, the individual was added to the SDN List."), null);
  assert.equal(parseActionDate(PLURAL_DOC, PLURAL_RAW), "2022-11-09");
  assert.equal(parseActionDate(SINGULAR_DOC, SINGULAR_RAW), "2025-08-14");
  assert.equal(parseActionDate(REMOVAL_DOC, REMOVAL_RAW), "2025-03-21");
  assert.equal(parseActionDate({}, "no date here"), null);
  assert.equal(parseActionDate({}, ""), null);
  assert.equal(parseOnOfacActionDate("no action sentence"), null);
});

test("plural 2022-25808 carries 23 of the 514 present SDN addresses", () => {
  const found = SDN_PRESENT.filter((target) => findAddressInNotice(PLURAL_RAW, target.address));
  assert.equal(SDN_PRESENT.length, 514);
  assert.equal(found.length, 23);
  assert.ok(found.every((target) => target.prefix === "XBT"));
  const singular = SDN_PRESENT.filter((target) => findAddressInNotice(SINGULAR_RAW, target.address));
  assert.equal(singular.length, 19);
});

test("page-marker and whitespace-split addresses are found in the plural body", () => {
  const wrappedAddress = "129zKFLoVad9JtxSmDKeJoLCsjhGR7b3vr";
  assert.ok(PLURAL_RAW.includes(wrappedAddress), "the unmodified plural fixture carries it");
  // Split the printed address across a page marker and a line wrap, as the raw text of a notice can.
  const broken = wrappedAddress.slice(0, 10) + "\n[[Page 73071]]\n" + wrappedAddress.slice(10, 20) + "\n" + wrappedAddress.slice(20);
  const wrappedRaw = PLURAL_RAW.replace(wrappedAddress, broken);
  assert.equal(compactNoticeText(wrappedRaw).includes(wrappedAddress), true);
  assert.equal(compactNoticeText(wrappedRaw).includes("[[Page 73071]]"), false);
  assert.deepEqual(findAddressInNotice(wrappedRaw, wrappedAddress), { match: "exact", token: wrappedAddress });

  // A full EVM address split by whitespace/page markers, with hex boundaries still enforced.
  const evm = "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc";
  const text = `Digital Currency Address--ETH 0x12d66f87\n[[Page 99999]]\na04a9e2207 43712ce6d9bb1b5616b8fc;`;
  assert.deepEqual(findAddressInNotice(text, evm), { match: "exact", token: evm });
  assert.equal(findAddressInCompactNotice(compactNoticeText(text), evm)?.match, "exact");
  // A 40-hex address inside a longer hex run is not a match.
  assert.equal(findAddressInNotice(`x${evm}0`, evm), null);
});

test("selectOfacNoticeDocuments keeps only the three notice title forms and builds raw-text URLs", () => {
  assert.deepEqual(
    selectOfacNoticeDocuments([
      { title: OFAC_NOTICE_TITLE_PLURAL, document_number: "2022-25808", publication_date: "2022-11-28", html_url: "https://example.test/a" },
      { title: OFAC_NOTICE_TITLE_SINGULAR, document_number: "2025-15668", publication_date: "2025-08-18" },
      { title: "Notice of OFAC Sanctions Actions.", document_number: "2018-03357", publication_date: "2018-02-20" },
      { title: "Inflation Adjustment of Civil Monetary Penalties", document_number: "x", publication_date: "2020-01-01" },
    ]).map((document) => [document.documentNumber, document.kind, document.rawTextUrl]),
    [
      ["2022-25808", "plural", "https://www.federalregister.gov/documents/full_text/text/2022/11/28/2022-25808.txt"],
      ["2025-15668", "singular", "https://www.federalregister.gov/documents/full_text/text/2025/08/18/2025-15668.txt"],
      ["2018-03357", "plural-variant", "https://www.federalregister.gov/documents/full_text/text/2018/02/20/2018-03357.txt"],
    ],
  );
  assert.equal(rawTextUrlFor("2022-25808", "2022-11-28"), "https://www.federalregister.gov/documents/full_text/text/2022/11/28/2022-25808.txt");
  assert.match(frCorpusListUrl({ page: 2 }), /foreign-assets-control-office.*page=2$/);
});

test("the offline scan joins plural and singular notices and falls back to snapshot for the uncovered address", () => {
  const corpus = readOfflineCorpus(FIXTURE);
  assert.equal(corpus.documents.length, 2);
  assert.deepEqual(corpus.documents.map((document) => document.kind), ["plural", "singular"]);
  const targets = normaliseScanTargets(SCAN_ADDRESSES);
  assert.equal(targets.length, 3);
  const hits = scanNoticeDocuments(targets, corpus.documents);
  const output = renderCoverageOutput({
    targets,
    documents: corpus.documents,
    hits,
    readDate: READ_DATE,
    mode: "offline",
    input: { kind: "addresses", count: 3 },
  });

  assert.deepEqual(output.covered, { singular: 1, pluralNew: 1, total: 2, of: 3 });
  assert.equal(output.uncovered, 1);
  assert.deepEqual(output.uncoveredByPrefix, { ETH: 1 });
  assert.equal(output.matches.length, 2);
  assert.equal(output.snapshotFallbacks.length, 1);

  const plural = output.matches.find((match) => match.documentNumber === "2022-25808");
  assert.ok(plural);
  assert.equal(plural.address, "129zKFLoVad9JtxSmDKeJoLCsjhGR7b3vr");
  assert.equal(plural.actionDate, "2022-11-09");
  assert.equal(plural.publicationDate, "2022-11-28");
  assert.equal(plural.title, OFAC_NOTICE_TITLE_PLURAL);
  assert.equal(plural.noticeCorpus, "plural");
  assert.equal(plural.source, "notice");
  assert.equal(plural.listedFromSource, "notice");

  const singular = output.matches.find((match) => match.documentNumber === "2025-15668");
  assert.ok(singular);
  assert.equal(singular.address, "TAYhjpL8pPs8T84FSM329nffQpc6jD8GBM");
  assert.equal(singular.actionDate, "2025-08-14");
  assert.equal(singular.publicationDate, "2025-08-18");
  assert.equal(singular.noticeCorpus, "singular");

  const fallback = output.snapshotFallbacks[0];
  assert.equal(fallback.address, "0x1111111111111111111111111111111111111111");
  assert.equal(fallback.source, "snapshot");
  assert.equal(fallback.listedFromSource, "snapshot");
  assert.equal(fallback.listedFromEstimated, true);
  assert.equal(fallback.listedFrom, "2026-12-26");
  assert.equal(fallback.documentNumber, null);
  assert.equal(fallback.actionDate, null);
  assert.equal(fallback.publicationDate, null);
});

test("a notice without a removable title form is never matched (non-OFAC document rejected)", () => {
  const targets = normaliseScanTargets(SCAN_ADDRESSES.slice(0, 1));
  const hits = scanNoticeDocuments(targets, [
    {
      documentNumber: "2099-00001",
      title: "Inflation Adjustment of Civil Monetary Penalties",
      publicationDate: "2099-01-01",
      text: `Digital Currency Address--XBT ${targets[0].address};`,
    },
  ]);
  assert.equal(hits.size, 0);
});

test("the scan CLI writes the offline coverage shape", () => {
  const dir = mkdtempSync(join(tmpdir(), "fr-plural-notices-"));
  const out = join(dir, "coverage.json");
  try {
    const result = spawnSync(
      process.execPath,
      [
        join(ROOT, "scripts", "join-address-notices-fr.mjs"),
        "--offline-dir",
        "scripts/fixtures/fr-ofac-notice",
        "--addresses",
        "scripts/fixtures/fr-ofac-notice/scan-addresses.json",
        "--read-date",
        READ_DATE,
        "--out",
        out,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /3 addresses; covered 2 \(singular 1, plural new 1\); snapshot fallbacks 1/);
    assert.equal(existsSync(out), true);
    const written = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(written.schemaVersion, 1);
    assert.equal(written.generator, "scripts/join-address-notices-fr.mjs");
    assert.equal(written.source.mode, "offline");
    assert.deepEqual(written.covered, { singular: 1, pluralNew: 1, total: 2, of: 3 });
    assert.equal(written.uncovered, 1);
    assert.equal(written.matches.length, 2);
    assert.equal(written.snapshotFallbacks.length, 1);
    assert.equal(written.snapshotFallbacks[0].actionDate, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the scan CLI refuses to run without an explicit offline corpus or --live source", () => {
  const result = spawnSync(
    process.execPath,
    [join(ROOT, "scripts", "join-address-notices-fr.mjs"), "--addresses", "scripts/fixtures/fr-ofac-notice/scan-addresses.json"],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--offline-dir|--live/);
});

test("the committed coverage JSON is internally consistent and reports the measured 514-address split", () => {
  assert.equal(COVERAGE.schemaVersion, 1);
  assert.equal(COVERAGE.generator, "scripts/join-address-notices-fr.mjs");
  assert.equal(COVERAGE.readDate, READ_DATE);
  assert.equal(COVERAGE.source.mode, "live");
  assert.equal(COVERAGE.covered.of, 514);
  assert.equal(COVERAGE.matches.length, COVERAGE.covered.total);
  assert.equal(COVERAGE.snapshotFallbacks.length, COVERAGE.uncovered);
  assert.equal(COVERAGE.covered.total + COVERAGE.uncovered, 514);
  assert.equal(COVERAGE.covered.singular + COVERAGE.covered.pluralNew, COVERAGE.covered.total);
  assert.equal(COVERAGE.covered.singular, 127);
  assert.equal(COVERAGE.covered.pluralNew, 85);
  assert.equal(COVERAGE.covered.total, 212);
  assert.equal(COVERAGE.uncovered, 302);
  assert.equal(COVERAGE.pluralMatched + COVERAGE.variantMatched, 89);
  assert.equal(COVERAGE.snapshotFallbacks.length, COVERAGE.uncovered);
  assert.equal(
    Object.values(COVERAGE.uncoveredByPrefix).reduce((sum, count) => sum + count, 0),
    COVERAGE.uncovered,
  );

  // The corpus this scan read is the 1,456-document OFAC list split of R969.
  assert.equal(COVERAGE.corpora.plural.total, 705);
  assert.equal(COVERAGE.corpora.singular.total, 382);
  assert.equal(COVERAGE.corpora["plural-variant"].total, 7);
  assert.equal(COVERAGE.pluralDocs.total, 705);
  assert.equal(COVERAGE.pluralDocs.fetched, 705);
  assert.equal(COVERAGE.pluralDocs.unreadable, 0);
  assert.equal(COVERAGE.fetch.planned, 1094);
  assert.equal(COVERAGE.fetch.available, 1094);
  assert.equal(COVERAGE.fetch.unreadable, 0);
  assert.equal(COVERAGE.fetch.corpusFetch.planned, 1094);
  assert.equal(COVERAGE.fetch.corpusFetch.fetched, 1094);
  assert.equal(COVERAGE.fetch.corpusFetch.failed, 0);
  assert.equal(COVERAGE.reference.covered, 212);
  assert.equal(COVERAGE.reference.pluralNew, 85);
  assert.equal(COVERAGE.reference.uncovered, 302);

  for (const match of COVERAGE.matches) {
    assert.equal(match.source, "notice");
    assert.equal(match.listedFromSource, "notice");
    assert.match(match.documentNumber, /^\d{4}-\d{5}$/);
    assert.match(match.actionDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(match.publicationDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(match.title === OFAC_NOTICE_TITLE_SINGULAR || match.title === OFAC_NOTICE_TITLE_PLURAL || match.title === OFAC_NOTICE_TITLE_PLURAL_VARIANT);
    assert.ok(["singular", "plural", "plural-variant"].includes(match.noticeCorpus));
    assert.ok(match.noticeDocumentNumbers.includes(match.documentNumber));
  }
  for (const fallback of COVERAGE.snapshotFallbacks) {
    assert.equal(fallback.source, "snapshot");
    assert.equal(fallback.listedFromSource, "snapshot");
    assert.equal(fallback.listedFromEstimated, true);
    assert.equal(fallback.documentNumber, null);
    assert.equal(fallback.actionDate, null);
    assert.equal(fallback.publicationDate, null);
    assert.equal(typeof fallback.listedFrom, "string");
  }
  // The fixture notices both appear in the measured coverage.
  assert.ok(COVERAGE.matches.some((match) => match.documentNumber === "2022-25808"));
  assert.ok(COVERAGE.matches.some((match) => match.documentNumber === "2025-15668"));
});

test("the committed coverage covers exactly the 514 present SDN addresses, with snapshot fallback dates from the index", () => {
  const indexRows = collectPresentSdnAddressesFromIndex(INDEX_TEXT);
  assert.equal(indexRows.length, 514);
  const byAddress = new Map(indexRows.map((row) => [row.address, row]));
  const coveredAddresses = [...COVERAGE.matches, ...COVERAGE.snapshotFallbacks].map((row) => row.address);
  assert.equal(new Set(coveredAddresses).size, 514);
  assert.deepEqual([...coveredAddresses].sort(), [...byAddress.keys()].sort());
  for (const fallback of COVERAGE.snapshotFallbacks) {
    const row = byAddress.get(fallback.address);
    assert.ok(row, `${fallback.address} is a present SDN address`);
    assert.equal(fallback.listedFrom, row.listedFrom);
    assert.equal(fallback.entity, row.entity);
  }
});
