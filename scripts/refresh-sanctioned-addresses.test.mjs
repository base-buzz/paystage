#!/usr/bin/env node
/**
 * #2112: the scheduled address refresh. Fixtures only — no network. The three lists are parsed by the
 * existing builder's parsers; the UN is skipped and never fetched; the snapshot line carries the
 * measured counts, dates, hashes and licences; an SDN drop or an unreadable list refuses to write.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  EU_XML_URL,
  SDN_CSV_URL,
  UK_CSV_URL,
  UN_XML_URL,
} from "./build-sanctioned-address-index.mjs";
import {
  checkAddressIndex,
  refreshSanctionedAddresses,
} from "./refresh-sanctioned-addresses.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "refresh-sanctioned-addresses.mjs");

const GARANTEX_ETH = "0x002471b8A185f9980708d0eAEC5B289714F56f8d";
const GARANTEX_BSC = "0x3051Ca7cB7f6C599fA2f27385AD75010cf0f2bbF";
const GARANTEX_BTC = "bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml";
const GARANTEX_BTC2 = "bc1qwxqxd25yk2dtw2ml04vxj9atq3huv4rdytf6vt";
const GARANTEX_BTC3 = "3My1ffQr5qQzmq4aBFgRqwRYqfB5zPAt8t";
const GARANTEX_TRX = "TA1hsikRfsgGiW9nEBpT4tEXEySTNYLr2d";
const GRINEX_TRX_SPLIT = "TNZxGWCwvsHr6JxQxzoeDXV5";
const GRINEX_TRX_TAIL = "97Yf7Zb7nV";
const GRINEX_TRX = `${GRINEX_TRX_SPLIT}${GRINEX_TRX_TAIL}`;
const GRINEX_TRX_2 = "TEcuHDQthTmULe8fFLUccBPpjfXaTmJuuD";
const GRINEX_TRX_3 = "TC8axQvzJEVR3NKN6mZnJtGy7537GEmh38";
const UK_XBT = "3Lpoy53K625zVeE47ZasiG5jGkAxJ27kh1";
const UK_ETH = "0x7FF9cFad3877F21d41Da833E2F775dB0569eE3D9";
const UK_USDT = "3E6ZCKRrsdPc35chA9Eftp1h3DLW18NFNV";

const q = (value) => `"${String(value).replace(/"/g, '""')}"`;
const sdnRow = (entNum, name, remarks) =>
  [entNum, name, "Entity", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", remarks]
    .map(q)
    .join(",");

const GARANTEX_REMARK = [
  "Place of registration: Moscow, Russian Federation",
  "Known Garantex blockchain wallet addresses:",
  `ETH: ${GARANTEX_ETH}`,
  `BTC: ${GARANTEX_BTC}`,
  GARANTEX_BTC2,
  GARANTEX_BTC3,
  `BSC: ${GARANTEX_BSC}`,
  `TRX: ${GARANTEX_TRX}`,
].join("\n");

const EU_XML = `<?xml version="1.0" encoding="UTF-8"?>
<export generationDate="2026-12-16T17:36:34.526+01:00">
  <sanctionEntity logicalId="172907">
    <subjectType code="enterprise"/>
    <nameAlias wholeName="Garantex"><remark>${GARANTEX_REMARK}</remark></nameAlias>
  </sanctionEntity>
  <sanctionEntity logicalId="179375">
    <subjectType code="enterprise"/>
    <nameAlias wholeName="Grinex">
      <remark>Known blockchain wallet addresses\n${GRINEX_TRX_SPLIT}\n${GRINEX_TRX_TAIL}</remark>
      <remark>Known blockchain wallet . addresses:\n${GRINEX_TRX_2}</remark>
      <remark>Known blockchain wallet addresses:\n${GRINEX_TRX_3};</remark>
    </nameAlias>
  </sanctionEntity>
</export>`;

const SDN_CSV = [
  sdnRow(
    36025,
    "GARANTEX EUROPE OU",
    [
      `Digital Currency Address - XBT ${UK_XBT}`,
      `Digital Currency Address - ETH ${UK_ETH}`,
      `Digital Currency Address - USDT ${UK_USDT}`,
    ].join("\n"),
  ),
  sdnRow(
    55045,
    "GRINEX",
    [
      `Digital Currency Address - TRX ${GRINEX_TRX}`,
      `Digital Currency Address - TRX ${GRINEX_TRX_2}`,
      `Digital Currency Address - TRX ${GRINEX_TRX_3}`,
    ].join("\n"),
  ),
].join("\n");

const UK_HEADER = "Unique ID,Name 1,Name 2,Name 3,Name 4,Name 5,Name 6,Other Information";
const ukRow = (name, other) => ["RUS1421", "", "", "", "", "", name, other].map(q).join(",");
const UK_CSV = [
  "Report Date: 23-Dec-2026",
  UK_HEADER,
  ukRow(
    "GARANTEX EUROPE OU",
    `Digital Currency Address: XBT ${UK_XBT}\t \t \t Digital Currency Address: ETH ${UK_ETH}\t \t Digital Currency Address: USDT ${UK_USDT} The Director Disqualification Sanction was imposed.`,
  ),
  ukRow(
    "GARANTEX EUROPE OU",
    `Digital Currency Address: XBT ${UK_XBT}\t Digital Currency Address: ETH ${UK_ETH}\t Digital Currency Address: USDT ${UK_USDT}`,
  ),
].join("\n");

const UN_SHA = "468c5fb245cc7d649cf4bcc3fe6b17195e9dfd00596309a27547bc709d4c108a";

function fixtureDir({ eu = EU_XML, sdn = SDN_CSV, uk = UK_CSV, sources = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sanctioned-refresh-"));
  if (sdn !== null) writeFileSync(join(dir, "sdn.csv"), sdn);
  if (eu !== null) writeFileSync(join(dir, "eu-fsf.xml"), eu);
  if (uk !== null) writeFileSync(join(dir, "uk.csv"), uk);
  writeFileSync(
    join(dir, "sources.json"),
    sources ?? JSON.stringify({ "ofac-sdn": { file: "sdn.csv", sourceDate: "2026-12-18" } }),
  );
  return dir;
}

function workDir() {
  return mkdtempSync(join(tmpdir(), "sanctioned-refresh-out-"));
}

/** The previous snapshot a clean run is compared against: the same fixture's counts, one day earlier. */
function baselineLine({ sdnEntries = 2, sdnAddresses = 6, sdnClauses = 6, euAddresses = 9, ukAddresses = 3 } = {}) {
  return JSON.stringify({
    runAt: "2026-12-25T04:41:00Z",
    readDate: "2026-12-25",
    lists: {
      "ofac-sdn": {
        entries: sdnEntries,
        addresses: sdnAddresses,
        clauses: sdnClauses,
        listDate: "2026-12-18",
        sha256: "0".repeat(64),
        bytes: 1,
        source: SDN_CSV_URL,
        licence: "public domain (US gov)",
        ok: true,
      },
      "eu-fsf-consolidated": {
        entries: 2,
        addresses: euAddresses,
        entities: ["Garantex", "Grinex"],
        listDate: "2026-12-16",
        sha256: "1".repeat(64),
        bytes: 1,
        source: EU_XML_URL,
        licence: "EU reuse terms — unverified",
        ok: true,
      },
      "uk-sanctions-list": {
        entries: 1,
        addresses: ukAddresses,
        entities: ["Garantex"],
        listDate: "2026-12-23",
        sha256: "2".repeat(64),
        bytes: 1,
        source: UK_CSV_URL,
        licence: "OGL — unverified",
        ok: true,
      },
    },
    unSkipped: true,
    un: {
      skipped: true,
      addresses: 0,
      source: UN_XML_URL,
      sourceDate: "2026-12-26",
      sha256: UN_SHA,
      bytes: 2186710,
      note: "the only 'Wallet' is a surname (Wallet Sidi)",
    },
    newVsPrevious: {},
  });
}

function seed(dir, line = baselineLine()) {
  const jsonl = join(dir, "address-refresh.jsonl");
  writeFileSync(jsonl, `${line}\n`);
  return jsonl;
}

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, TMPDIR: process.env.TMPDIR ?? tmpdir() },
  });
}

const response = (text, headers = {}) => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: new Headers(headers),
  arrayBuffer: async () => Buffer.from(text),
});

test("a clean refresh records the counts, dates, hashes and licences and appends one JSONL line", () => {
  const dir = fixtureDir();
  const work = workDir();
  try {
    const jsonl = seed(work);
    const out = join(work, "index.ts");
    const result = runCli(["--offline-dir", dir, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(out), "the index was not written");
    // No un.xml exists in the fixture; the refresh still succeeds because the UN is not read.
    assert.equal(existsSync(join(dir, "un.xml")), false);

    const lines = readFileSync(jsonl, "utf8").trim().split("\n");
    assert.equal(lines.length, 2, "exactly one line was appended");
    const record = JSON.parse(lines[1]);
    assert.equal(record.unSkipped, true);
    assert.equal(record.readDate, "2026-12-26");
    assert.ok(!Number.isNaN(Date.parse(record.runAt)));
    assert.equal(record.lists["ofac-sdn"].entries, 2);
    assert.equal(record.lists["ofac-sdn"].addresses, 6);
    assert.equal(record.lists["ofac-sdn"].clauses, 6);
    assert.equal(record.lists["ofac-sdn"].listDate, "2026-12-18");
    assert.equal(record.lists["eu-fsf-consolidated"].addresses, 9);
    assert.equal(record.lists["eu-fsf-consolidated"].entries, 2);
    assert.deepEqual(record.lists["eu-fsf-consolidated"].entities, ["Garantex", "Grinex"]);
    assert.equal(record.lists["eu-fsf-consolidated"].listDate, "2026-12-16");
    assert.equal(record.lists["uk-sanctions-list"].addresses, 3);
    assert.equal(record.lists["uk-sanctions-list"].entries, 1);
    assert.equal(record.lists["uk-sanctions-list"].listDate, "2026-12-23");
    assert.equal(record.lists["ofac-sdn"].licence, "public domain (US gov)");
    assert.equal(record.lists["eu-fsf-consolidated"].licence, "EU reuse terms — unverified");
    assert.equal(record.lists["uk-sanctions-list"].licence, "OGL — unverified");
    assert.match(record.lists["ofac-sdn"].sha256, /^[0-9a-f]{64}$/);
    assert.equal(record.lists["ofac-sdn"].source, SDN_CSV_URL);
    assert.equal(record.lists["eu-fsf-consolidated"].source, EU_XML_URL);
    assert.equal(record.lists["uk-sanctions-list"].source, UK_CSV_URL);
    assert.deepEqual(record.newVsPrevious["ofac-sdn"], { addresses: 0, entries: 0, clauses: 0 });
    assert.equal(record.un.addresses, 0);
    assert.equal(record.un.skipped, true);
    assert.match(record.un.reason, /UN consolidated list skipped: 0 crypto addresses/);
    assert.match(record.licenceNote, /EU reuse terms and the UK's OGL terms are UNVERIFIED/);

    const text = readFileSync(out, "utf8");
    assert.match(text, /Generated by scripts\/refresh-sanctioned-addresses\.mjs \(#2112\)/);
    assert.match(text, /EU reuse terms — unverified/);
    assert.match(text, /OGL — unverified/);
    assert.match(text, /9 addresses on 2 entities \(Garantex 6, Grinex 3\)/);
    assert.match(text, /UN consolidated list — https:\/\/scsanctions\.un\.org\/resources\/xml\/en\/consolidated\.xml · SKIPPED by this refresh \(not fetched\)/);
    assert.match(text, /"skipped": true/);

    const check = checkAddressIndex({ jsonl, index: out });
    assert.equal(check.ok, true, check.problems.join("\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test("the refresh never fetches the UN list", async () => {
  const work = workDir();
  try {
    const jsonl = seed(work);
    const out = join(work, "index.ts");
    const requested = [];
    const fetchImpl = async (url) => {
      requested.push(url);
      if (url === SDN_CSV_URL) {
        return response(SDN_CSV, { "last-modified": "Fri, 18 Dec 2026 00:00:00 GMT" });
      }
      if (url === EU_XML_URL) return response(EU_XML);
      if (url === UK_CSV_URL) return response(UK_CSV);
      throw new Error(`unexpected fetch: ${url}`);
    };
    const result = await refreshSanctionedAddresses({
      offlineDir: null,
      readDate: "2026-12-26",
      out,
      jsonl,
      runAt: "2026-12-26T04:41:00Z",
      fetchImpl,
    });
    assert.deepEqual([...requested].sort(), [SDN_CSV_URL, EU_XML_URL, UK_CSV_URL].sort());
    assert.equal(requested.includes(UN_XML_URL), false);
    assert.equal(requested.some((url) => /scsanctions|un\.org/i.test(url)), false);
    assert.equal(result.record.lists["ofac-sdn"].listDate, "2026-12-18"); // from Last-Modified
    assert.equal(result.record.lists["eu-fsf-consolidated"].listDate, "2026-12-16");
    assert.equal(result.record.lists["uk-sanctions-list"].listDate, "2026-12-23");
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("an SDN address drop exits non-zero and rewrites neither the index nor the snapshot", () => {
  const dir = fixtureDir();
  const work = workDir();
  try {
    const jsonl = seed(work, baselineLine({ sdnAddresses: 7 }));
    const out = join(work, "index.ts");
    const result = runCli(["--offline-dir", dir, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(result.status, 3, result.stderr);
    assert.match(result.stderr, /SDN addresses dropped from 7 to 6; refusing to rewrite the screen/);
    assert.equal(existsSync(out), false);
    assert.equal(readFileSync(jsonl, "utf8").trim().split("\n").length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test("an SDN entry drop also exits non-zero", () => {
  const dir = fixtureDir();
  const work = workDir();
  try {
    const jsonl = seed(work, baselineLine({ sdnEntries: 3, sdnAddresses: 6 }));
    const out = join(work, "index.ts");
    const result = runCli(["--offline-dir", dir, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(result.status, 3, result.stderr);
    assert.match(result.stderr, /SDN entries dropped from 3 to 2; refusing to rewrite the screen/);
    assert.equal(existsSync(out), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});

test("a missing list and a zero-address EU parse both fail without writing", () => {
  const work = workDir();
  try {
    // Missing EU source.
    const missing = fixtureDir({ eu: null });
    const jsonl = seed(work);
    const out = join(work, "index.ts");
    const missingRun = runCli(["--offline-dir", missing, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(missingRun.status, 4, missingRun.stderr);
    assert.match(missingRun.stderr, /eu-fsf-consolidated: missing offline source/);
    assert.equal(existsSync(out), false);
    rmSync(missing, { recursive: true, force: true });

    // EU XML with no wallet-address remark parses to zero, which the builder refuses.
    const emptyEu = `<?xml version="1.0" encoding="UTF-8"?>
<export generationDate="2026-12-16T17:36:34.526+01:00">
  <sanctionEntity logicalId="1"><nameAlias wholeName="SOME ENTITY"><remark>Place of registration: Moscow</remark></nameAlias></sanctionEntity>
</export>`;
    const zero = fixtureDir({ eu: emptyEu });
    const zeroRun = runCli(["--offline-dir", zero, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(zeroRun.status, 4, zeroRun.stderr);
    assert.match(zeroRun.stderr, /refusing to rewrite the index: EU FSF XML parsed zero wallet addresses/);
    assert.equal(existsSync(out), false);
    assert.equal(readFileSync(jsonl, "utf8").trim().split("\n").length, 1);
    rmSync(zero, { recursive: true, force: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("an HTTP non-200 on any list is a refused refresh", async () => {
  const work = workDir();
  try {
    const jsonl = seed(work);
    const out = join(work, "index.ts");
    const fetchImpl = async (url) => {
      if (url === SDN_CSV_URL) return response(SDN_CSV, { "last-modified": "Fri, 18 Dec 2026 00:00:00 GMT" });
      if (url === EU_XML_URL) return response(EU_XML);
      return { ok: false, status: 503, statusText: "Service Unavailable", headers: new Headers(), arrayBuffer: async () => Buffer.alloc(0) };
    };
    await assert.rejects(
      refreshSanctionedAddresses({ offlineDir: null, readDate: "2026-12-26", out, jsonl, fetchImpl }),
      /could not read https:\/\/sanctionslist\.fcdo\.gov\.uk\/docs\/UK-Sanctions-List\.csv: HTTP 503/,
    );
    assert.equal(existsSync(out), false);
    assert.equal(readFileSync(jsonl, "utf8").trim().split("\n").length, 1);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test("--check is green after a refresh and names the disagreement when a count moves", () => {
  const dir = fixtureDir();
  const work = workDir();
  try {
    const jsonl = seed(work);
    const out = join(work, "index.ts");
    const okRun = runCli(["--offline-dir", dir, "--read-date", "2026-12-26", "--out", out, "--jsonl", jsonl]);
    assert.equal(okRun.status, 0, okRun.stderr);
    const okCheck = runCli(["--check", "--out", out, "--jsonl", jsonl]);
    assert.equal(okCheck.status, 0, okCheck.stderr);

    const lines = readFileSync(jsonl, "utf8").trim().split("\n");
    const record = JSON.parse(lines[lines.length - 1]);
    record.lists["ofac-sdn"].addresses = 999;
    lines[lines.length - 1] = JSON.stringify(record);
    writeFileSync(jsonl, `${lines.join("\n")}\n`);

    const drifted = runCli(["--check", "--out", out, "--jsonl", jsonl]);
    assert.equal(drifted.status, 1, drifted.stderr);
    assert.match(drifted.stderr, /ofac-sdn: snapshot addresses 999 != index 6/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
});
