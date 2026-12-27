#!/usr/bin/env node
/**
 * #2107: the EU/UK/UN address index must parse the publisher's own remarks, join the broken EU Tron address,
 * flag the UK's three addresses as SDN duplicates, and record the UN's zero. These tests run offline on small
 * fixtures; the real generated module is pinned by packages/preflight/tests/sanctioned-address-index.test.ts.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  buildFromSources,
  normaliseAddress,
  parseEuAddresses,
  parseEuRemark,
  parseOfacAddresses,
  parseUkAddresses,
  parseUnAddresses,
  unWalletNote,
} from "./build-sanctioned-address-index.mjs";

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
  sdnRow(36025, "GARANTEX EUROPE OU", [
    `Digital Currency Address - XBT ${UK_XBT}`,
    `Digital Currency Address - ETH ${UK_ETH}`,
    `Digital Currency Address - USDT ${UK_USDT}`,
  ].join("\n")),
  sdnRow(55045, "GRINEX", [
    `Digital Currency Address - TRX ${GRINEX_TRX}`,
    `Digital Currency Address - TRX ${GRINEX_TRX_2}`,
    `Digital Currency Address - TRX ${GRINEX_TRX_3}`,
  ].join("\n")),
].join("\n");

const UK_HEADER = "Unique ID,Name 1,Name 2,Name 3,Name 4,Name 5,Name 6,Other Information";
const ukRow = (name, other) => ["RUS1421", "", "", "", "", "", name, other].map(q).join(",");
const UK_CSV = [
  "Report Date: 23-Dec-2026",
  UK_HEADER,
  ukRow("GARANTEX EUROPE OU", `Digital Currency Address: XBT ${UK_XBT}\t \t \t Digital Currency Address: ETH ${UK_ETH}\t \t Digital Currency Address: USDT ${UK_USDT} The Director Disqualification Sanction was imposed.`),
  ukRow("GARANTEX EUROPE OU", `Digital Currency Address: XBT ${UK_XBT}\t Digital Currency Address: ETH ${UK_ETH}\t Digital Currency Address: USDT ${UK_USDT}`),
].join("\n");

const UN_XML = `<?xml version="1.0" encoding="UTF-8"?>
<CONSOLIDATED_LIST dateGenerated="2026-12-26T00:00:05.166Z">
  <INDIVIDUALS><INDIVIDUAL><COMMENTS1>Name of mother is Rhiachatou Wallet Sidi.</COMMENTS1></INDIVIDUAL></INDIVIDUALS>
</CONSOLIDATED_LIST>`;

test("normaliseAddress joins a split Tron address but leaves other values exact", () => {
  assert.equal(normaliseAddress(`${GRINEX_TRX_SPLIT} ${GRINEX_TRX_TAIL}`), GRINEX_TRX);
  assert.equal(normaliseAddress(` ${GRINEX_TRX_SPLIT}   ${GRINEX_TRX_TAIL} ;`), GRINEX_TRX);
  assert.equal(normaliseAddress(UK_ETH), UK_ETH.toLowerCase());
  assert.equal(normaliseAddress("bc1qEXAMPLE"), "bc1qEXAMPLE");
  assert.equal(normaliseAddress("not an address"), "not an address");
});

test("parseEuRemark handles both the space form and the newline form of the broken Tron address", () => {
  assert.deepEqual(parseEuRemark(`Known blockchain wallet addresses\n${GRINEX_TRX_SPLIT} ${GRINEX_TRX_TAIL}`), [
    { address: GRINEX_TRX, chains: ["TRX"] },
  ]);
  assert.deepEqual(parseEuRemark(`Known blockchain wallet addresses\n${GRINEX_TRX_SPLIT}\n${GRINEX_TRX_TAIL}`), [
    { address: GRINEX_TRX, chains: ["TRX"] },
  ]);
  assert.deepEqual(parseEuRemark("Place of registration: Moscow, Russian Federation"), []);
});

test("parseEuAddresses returns the nine addresses on Garantex and Grinex", () => {
  const parsed = parseEuAddresses(EU_XML);
  assert.equal(parsed.entries.length, 9);
  assert.deepEqual([...new Set(parsed.entries.map((entry) => entry.entity))].sort(), ["Garantex", "Grinex"]);
  assert.equal(parsed.entries.find((entry) => entry.address === GRINEX_TRX)?.chains[0], "TRX");
  assert.equal(parsed.entries.find((entry) => entry.address === GARANTEX_ETH.toLowerCase())?.chains[0], "ETH");
});

test("parseUkAddresses deduplicates the two UK rows and returns the three addresses", () => {
  const parsed = parseUkAddresses(UK_CSV);
  assert.equal(parsed.entries.length, 3);
  assert.deepEqual(parsed.entries.map((entry) => entry.address).sort(), [UK_USDT, UK_XBT, UK_ETH.toLowerCase()].sort());
  assert.ok(parsed.entries.every((entry) => entry.entity === "Garantex"));
});

test("parseOfacAddresses keeps every clause address, including non-EVM prefixes", () => {
  const xmr = "4" + "A".repeat(94);
  const csv = sdnRow(1, "SOME ENTITY", `Digital Currency Address - XMR ${xmr}`)
    + "\n" + sdnRow(36025, "GARANTEX EUROPE OU", `Digital Currency Address - XBT ${UK_XBT}\nDigital Currency Address - ETH ${UK_ETH}`);
  const parsed = parseOfacAddresses(csv);
  assert.equal(parsed.clauses, 3);
  assert.equal(parsed.entries.length, 3);
  assert.ok(parsed.entries.some((entry) => entry.address === xmr));
});

test("the UN consolidated XML has 0 crypto addresses (the only Wallet is a surname)", () => {
  assert.deepEqual(parseUnAddresses(UN_XML), []);
  assert.equal(unWalletNote(UN_XML), "the only 'Wallet' is a surname (Wallet Sidi)");
  // Guard against a vacuous parser: a real address in the same XML shape is found.
  assert.deepEqual(parseUnAddresses(`<x>${UK_ETH}</x>`), [UK_ETH.toLowerCase()]);
});

test("buildFromSources reads the four offline files and records the UK duplicate trip and UN zero", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sanctioned-address-index-"));
  try {
    writeFileSync(join(dir, "sdn.csv"), SDN_CSV);
    writeFileSync(join(dir, "eu-fsf.xml"), EU_XML);
    writeFileSync(join(dir, "uk.csv"), UK_CSV);
    writeFileSync(join(dir, "un.xml"), UN_XML);
    writeFileSync(join(dir, "sources.json"), JSON.stringify({ "ofac-sdn": { file: "sdn.csv", sourceDate: "2026-12-18" } }));
    // These fixtures are a miniature list, not the live 526-address index; a fresh build (no
    // baseline) skips the #2117 count-drop check so the parser/metadata assertions stay valid.
    const built = await buildFromSources({ offlineDir: dir, readDate: "2026-12-26", baseline: null });
    assert.equal(built.meta.lists["eu-fsf-consolidated"].addresses, 9);
    assert.equal(built.meta.lists["eu-fsf-consolidated"].newVsSdn, 6);
    assert.equal(built.meta.lists["eu-fsf-consolidated"].duplicatesOfSdn, 3);
    assert.equal(built.meta.lists["uk-sanctions-list"].addresses, 3);
    assert.equal(built.meta.lists["uk-sanctions-list"].newVsSdn, 0);
    assert.equal(built.meta.lists["uk-sanctions-list"].duplicatesOfSdn, 3);
    assert.equal(built.meta.un.addresses, 0);
    assert.equal(built.meta.lists["uk-sanctions-list"].sourceDate, "2026-12-23");
    assert.equal(built.meta.lists["eu-fsf-consolidated"].sourceDate, "2026-12-16");
    assert.equal(built.meta.lists["ofac-sdn"].addresses, 6);
    assert.ok(built.entries.filter((entry) => entry.list === "uk-sanctions-list").every((entry) => entry.duplicateOfSdn));
    assert.ok(built.entries.find((entry) => entry.list === "eu-fsf-consolidated" && entry.address === GRINEX_TRX));
    assert.match(built.text, /EU reuse terms — unverified/);
    assert.match(built.text, /6 of 9 EU-only/);
    assert.match(built.text, /R951 claimed 10/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
