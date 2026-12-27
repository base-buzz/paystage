#!/usr/bin/env node
/**
 * #2136: set listedFrom from the Federal Register notice action date for addresses gained on an
 * already-listed OFAC SDN entity, falling back to the snapshot first-seen with listedFromEstimated.
 *
 * The tests are offline from scripts/fixtures/fr-ofac-notice (read 2026-12-27). GARANTEX's 7 gains
 * are in FR 2025-15668 (published 2025-08-18, action 2025-08-14) and SIM Hyon Sop's 8 in FR
 * 2026-05114 (published 2026-03-17, action 2026-03-12). The Tron catch: the SDN prints GARANTEX's
 * Tron address as the 26-char TFwjPScaJRCbSWVAywE1S1WgaU; the FR search for that address returns
 * 0, while the notice body prints the full 34-char TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD. The join
 * must search the entity and read the body — an entity match alone never sets a date.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  buildAddressIndex,
  parseAddressIndexModule,
  parseOfacAddresses,
  renderAddressIndexModule,
} from "./build-sanctioned-address-index.mjs";
import {
  FR_FIXTURE_DIR,
  createOfflineFetch,
  findAddressInNotice,
  parseActionDate,
  parseNoticeCurrencyAddresses,
} from "./lib/fr-ofac-notice.mjs";
import {
  applyListedFromToIndex,
  findNoticeForAddedAddress,
  gainedOfacEntries,
  joinListedFromAddresses,
  listedFromNoticeMap,
  renderListedFromOutput,
} from "./lib/fr-listed-from.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = FR_FIXTURE_DIR;
const READ_DATE = "2026-12-27";

const GARANTEX_TRON_SDN = "TFwjPScaJRCbSWVAywE1S1WgaU";
const GARANTEX_TRON_NOTICE = "TFwjPScaJRCbSWVAywE1S1WgaUgSnyYUbD";
const GARANTEX_ADDRESSES = [
  "0x57ec89a0c056163a0314e413320f9b3abe761259",
  "0x7ced75026204ac29c34bea98905d4c949f27361e",
  "0x8dce2aac0de82bdcaf6b4373b79f94331b8e4995",
  "0xb338962b92cd818d6aef0a32a9ecd01212a71f33",
  "0xd8500c631dc32fa18645b7436344a99e4825e10e",
  "0xf4377eda661e04b6dda78969796ed31658d602d4",
  GARANTEX_TRON_SDN,
];
const SIM_ADDRESSES = [
  "0x747afb5c7a7fc34b547cd0fdebf9b91759c5a52b",
  "0x76ea76ca4eb727f18956ab93445a94c5280412b9",
  "0xd04e33461fea8302c5e1e13895b60cee8aefda7f",
  "0xfb3eff152ea55d1bfa04dbdd509a80fd7b72cdeb",
  "0xfda1ec4a6178d4916b001a065422d31ebe5f62ff",
  "TGXE9dGWawjfd3xqFSho1h1bRbRv9wUGrF",
  "TNTFhgFoKH4srBMiWbfrVFqP2AThSmdwf1",
  "TPDLpXxPcaSsupEZ3yrVksmNkYP5SLeKxu",
];
const GARANTEX_DSN = {
  documentNumber: "2025-15668",
  publicationDate: "2025-08-18",
  actionDate: "2025-08-14",
  citation: "90 FR 40146",
  rawTextUrl: "https://www.federalregister.gov/documents/full_text/text/2025/08/18/2025-15668.txt",
};
const SIM_DSN = {
  documentNumber: "2026-05114",
  publicationDate: "2026-03-17",
  actionDate: "2026-03-12",
  citation: "91 FR 12904",
  rawTextUrl: "https://www.federalregister.gov/documents/full_text/text/2026/03/17/2026-05114.txt",
};
const DOC_2025 = JSON.parse(readFileSync(join(FIXTURE, "2025-15668.json"), "utf8"));
const DOC_2026 = JSON.parse(readFileSync(join(FIXTURE, "2026-05114.json"), "utf8"));
const RAW_2025 = readFileSync(join(FIXTURE, "2025-15668.txt"), "utf8");
const RAW_2026 = readFileSync(join(FIXTURE, "2026-05114.txt"), "utf8");
const SEARCH_GARANTEX = JSON.parse(readFileSync(join(FIXTURE, "search-Garantex.json"), "utf8"));
const SEARCH_SIM = JSON.parse(readFileSync(join(FIXTURE, "search-SIM, Hyon Sop.json"), "utf8"));
const SEARCH_TRON = JSON.parse(readFileSync(join(FIXTURE, `search-${GARANTEX_TRON_SDN}.json`), "utf8"));
const SEARCH_TRON_FULL = JSON.parse(readFileSync(join(FIXTURE, `search-${GARANTEX_TRON_NOTICE}.json`), "utf8"));

const FAKE_ADDRESS = "0x1111111111111111111111111111111111111111";

/** Offline fetch that records the search terms and can answer one address search with a given body. */
function makeFetch({ addressTerm = null, searchBody = null } = {}) {
  const base = createOfflineFetch(FIXTURE);
  const requests = [];
  const terms = [];
  const fetch = async (url) => {
    requests.push(url);
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/documents.json")) {
      const term = parsed.searchParams.get("conditions[term]") ?? "";
      terms.push(term);
      if (addressTerm && term === addressTerm) {
        return { ok: true, status: 200, json: async () => searchBody, text: async () => "" };
      }
    }
    return base.fetch(url);
  };
  return { fetch, requests, terms, base };
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), "fr-listed-from-"));
}

function runNode(script, args) {
  return spawnSync(process.execPath, [join(ROOT, script), ...args], { cwd: ROOT, encoding: "utf8" });
}

test("the fixtures record the FR URLs, action dates and the read date 2026-12-27", () => {
  const manifest = JSON.parse(readFileSync(join(FIXTURE, "manifest.json"), "utf8"));
  assert.equal(manifest.readDate, READ_DATE);
  const listed = manifest.listedFrom;
  assert.ok(listed, "the manifest carries the #2136 fixtures");
  const docs = Object.fromEntries(listed.documents.map((doc) => [doc.documentNumber, doc]));
  assert.equal(docs["2025-15668"].url, "https://www.federalregister.gov/api/v1/documents/2025-15668.json");
  assert.equal(docs["2025-15668"].publicationDate, GARANTEX_DSN.publicationDate);
  assert.equal(docs["2025-15668"].actionDate, GARANTEX_DSN.actionDate);
  assert.equal(docs["2025-15668"].rawTextUrl, GARANTEX_DSN.rawTextUrl);
  assert.equal(docs["2026-05114"].url, "https://www.federalregister.gov/api/v1/documents/2026-05114.json");
  assert.equal(docs["2026-05114"].publicationDate, SIM_DSN.publicationDate);
  assert.equal(docs["2026-05114"].actionDate, SIM_DSN.actionDate);
  assert.equal(docs["2026-05114"].rawTextUrl, SIM_DSN.rawTextUrl);

  for (const [doc, expected] of [
    [DOC_2025, GARANTEX_DSN],
    [DOC_2026, SIM_DSN],
  ]) {
    assert.equal(doc._fixture.readDate, READ_DATE);
    assert.equal(doc.document_number, expected.documentNumber);
    assert.equal(doc.title, "Notice of OFAC Sanctions Action");
    assert.equal(doc.publication_date, expected.publicationDate);
    assert.equal(doc.dates, `This action was issued on ${expected.actionDate === "2025-08-14" ? "August 14, 2025" : "March 12, 2026"}. See SUPPLEMENTARY INFORMATION for relevant dates.`);
    assert.equal(doc.citation, expected.citation);
    assert.equal("action_date" in doc, false, "the FR document JSON has no action_date field");
    assert.equal(doc.raw_text_url, expected.rawTextUrl);
    assert.equal(parseActionDate(doc, doc === DOC_2025 ? RAW_2025 : RAW_2026), expected.actionDate);
  }
  assert.equal(DOC_2025._fixture.url, "https://www.federalregister.gov/api/v1/documents/2025-15668.json");
  assert.equal(DOC_2026._fixture.url, "https://www.federalregister.gov/api/v1/documents/2026-05114.json");
});

test("the two notices carry all 15 gained addresses and not the other entity's", () => {
  for (const address of GARANTEX_ADDRESSES) {
    assert.ok(findAddressInNotice(RAW_2025, address), `GARANTEX gain ${address} is in 2025-15668`);
    assert.equal(findAddressInNotice(RAW_2026, address), null, `${address} did not come from 2026-05114`);
  }
  for (const address of SIM_ADDRESSES) {
    assert.ok(findAddressInNotice(RAW_2026, address), `SIM gain ${address} is in 2026-05114`);
    assert.equal(findAddressInNotice(RAW_2025, address), null, `${address} did not come from 2025-15668`);
  }

  const garantexTokens = parseNoticeCurrencyAddresses(RAW_2025);
  assert.equal(garantexTokens.length, 21);
  assert.ok(
    garantexTokens.some((token) => token.prefix === "TRX" && token.address === GARANTEX_TRON_NOTICE),
    "the notice prints the full Tron address, not the SDN's truncated form",
  );
  assert.equal(GARANTEX_TRON_NOTICE.startsWith(GARANTEX_TRON_SDN), true);
  assert.equal(garantexTokens.some((token) => token.address === GARANTEX_TRON_SDN), false);

  const simTokens = parseNoticeCurrencyAddresses(RAW_2026);
  assert.equal(simTokens.length, 15);
  for (const address of SIM_ADDRESSES) {
    assert.ok(
      simTokens.some((token) => token.address === address),
      `the SIM notice prints ${address}`,
    );
  }
});

test("the FR search misses the SDN Tron address; the body confirms it and the full notice form is searchable", () => {
  assert.equal(SEARCH_TRON.count, 0);
  assert.deepEqual(SEARCH_TRON.results ?? [], []);
  assert.equal(SEARCH_TRON._fixture.url.includes(encodeURIComponent(GARANTEX_TRON_SDN)), true);
  assert.equal(SEARCH_TRON_FULL.count, 1);
  assert.equal(SEARCH_TRON_FULL.results[0].document_number, "2025-15668");
  assert.equal(GARANTEX_TRON_NOTICE.startsWith(GARANTEX_TRON_SDN), true);
  assert.equal(RAW_2025.includes(GARANTEX_TRON_NOTICE), true);
  assert.deepEqual(findAddressInNotice(RAW_2025, GARANTEX_TRON_SDN), {
    match: "exact",
    token: GARANTEX_TRON_SDN,
  });
});

test("GARANTEX's 7 gains all return FR 2025-15668 / action 2025-08-14; the Tron one via the body", async () => {
  for (const address of GARANTEX_ADDRESSES) {
    const { fetch, terms } = makeFetch();
    const notice = await findNoticeForAddedAddress(address, { fetch, entity: "Garantex", entNum: "36025" });
    assert.ok(notice, address);
    assert.equal(notice.documentNumber, GARANTEX_DSN.documentNumber);
    assert.equal(notice.actionDate, GARANTEX_DSN.actionDate);
    assert.equal(notice.publicationDate, GARANTEX_DSN.publicationDate);
    assert.equal(notice.citation, GARANTEX_DSN.citation);
    assert.equal(notice.entity, "GARANTEX EUROPE OU");
    assert.equal(notice.noticeAddresses.length, 8);
    assert.ok(
      notice.noticeCurrencyAddresses.some((token) => token.address === GARANTEX_TRON_NOTICE),
      "noticeCurrencyAddresses carries the full Tron address",
    );
    assert.equal(terms[0], address, "the address search is tried first");
    if (address === GARANTEX_TRON_SDN) {
      assert.equal(notice.matchedIn, "body");
      assert.equal(notice.addressMatch, "exact");
      assert.equal(notice.noticeAddressAsPrinted, GARANTEX_TRON_NOTICE);
      assert.equal(terms.includes("Garantex"), true, "the entity fallback is used when the address search misses");
    } else {
      assert.equal(notice.matchedIn, "search");
      assert.equal(notice.addressMatch, "exact");
      assert.equal(terms.includes("Garantex"), false, "a confirming address search needs no entity fallback");
    }
    assert.notEqual(notice.actionDate, READ_DATE, "the notice date is earlier than the read date");
  }
});

test("SIM Hyon Sop's 8 gains all return FR 2026-05114 / action 2026-03-12 by the address search", async () => {
  for (const address of SIM_ADDRESSES) {
    const { fetch, terms } = makeFetch();
    const notice = await findNoticeForAddedAddress(address, { fetch, entity: "SIM, Hyon Sop", entNum: "42498" });
    assert.ok(notice, address);
    assert.equal(notice.documentNumber, SIM_DSN.documentNumber);
    assert.equal(notice.actionDate, SIM_DSN.actionDate);
    assert.equal(notice.publicationDate, SIM_DSN.publicationDate);
    assert.equal(notice.citation, SIM_DSN.citation);
    assert.equal(notice.entity, "SIM, Hyon Sop");
    assert.equal(notice.matchedIn, "search");
    assert.equal(notice.addressMatch, "exact");
    assert.equal(terms[0], address);
    assert.equal(terms.includes("SIM, Hyon Sop"), false);
    assert.equal(notice.noticeAddresses.length, 7);
    assert.ok(notice.noticeCurrencyAddresses.some((token) => token.address === address));
    assert.notEqual(notice.actionDate, READ_DATE);
  }
});

test("an address not in the notice text gets no notice, even though both searches return the notice", async () => {
  const { fetch, terms, requests } = makeFetch({
    addressTerm: FAKE_ADDRESS,
    searchBody: SEARCH_GARANTEX,
  });
  const notice = await findNoticeForAddedAddress(FAKE_ADDRESS, { fetch, entity: "Garantex", entNum: "36025" });
  assert.equal(notice, null, "the entity and the notice search alone must not set a date");
  assert.equal(terms[0], FAKE_ADDRESS);
  assert.equal(terms.includes("Garantex"), true);
  assert.ok(
    requests.some((url) => url.includes("/full_text/text/2025/08/18/2025-15668.txt")),
    "the notice body was read and the address was absent from it",
  );
});

test("the committed index's gains are exactly GARANTEX +7 and SIM +8 and join to their notices", async () => {
  const indexText = readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8");
  const parsed = parseAddressIndexModule(indexText);
  const gains = gainedOfacEntries(parsed.entries);
  assert.equal(gains.length, 15);
  assert.deepEqual(
    gains.map((entry) => entry.address).sort(),
    [...GARANTEX_ADDRESSES, ...SIM_ADDRESSES].sort(),
  );
  // A new-entity designation (all its addresses share the same first date) is not a gain.
  assert.equal(gains.some((entry) => entry.address === "0x0330070fd38ec3bb94f58fa55d40368271e9e54a"), false);

  const offline = createOfflineFetch(FIXTURE);
  const records = await joinListedFromAddresses({ entries: parsed.entries, fetch: offline.fetch, readDate: READ_DATE });
  assert.equal(records.length, 15);
  const byAddress = new Map(records.map((record) => [record.address, record]));
  for (const address of GARANTEX_ADDRESSES) {
    const record = byAddress.get(address);
    assert.equal(record.documentNumber, GARANTEX_DSN.documentNumber, address);
    assert.equal(record.actionDate, GARANTEX_DSN.actionDate, address);
    assert.equal(record.notificationReadDate, READ_DATE);
    assert.equal(record.listedFrom, GARANTEX_DSN.actionDate);
  }
  for (const address of SIM_ADDRESSES) {
    const record = byAddress.get(address);
    assert.equal(record.documentNumber, SIM_DSN.documentNumber, address);
    assert.equal(record.actionDate, SIM_DSN.actionDate, address);
    assert.equal(record.notificationReadDate, READ_DATE);
    assert.equal(record.listedFrom, SIM_DSN.actionDate);
  }
  assert.equal(byAddress.get(GARANTEX_TRON_SDN).matchedIn, "body");
  assert.equal(byAddress.get(GARANTEX_TRON_SDN).noticeAddressAsPrinted, GARANTEX_TRON_NOTICE);
  for (const record of records.filter((row) => row.address !== GARANTEX_TRON_SDN)) {
    assert.equal(record.matchedIn, "search");
  }

  const output = renderListedFromOutput({
    records,
    readDate: READ_DATE,
    mode: "offline",
    offlineDir: FIXTURE,
    input: { kind: "index", count: 15 },
  });
  assert.deepEqual(output.counts, {
    gains: 15,
    withNotice: 15,
    withoutNotice: 0,
    withActionDate: 15,
    fromEntityBody: 1,
  });
  assert.equal(output.readDate, READ_DATE);
  assert.equal(output.source.mode, "offline");
});

test("buildAddressIndex dates the 15 gains from the notices and flags a no-notice gain as estimated", async () => {
  const GARANTEX_OLD = "0x7ff9cfad3877f21d41da833e2f775db0569ee3d9";
  const SIM_OLD = "0x4f47bc496083c727c5fbe3ce9cdf2b0f6496270c";
  const EXTRA = "0x2222222222222222222222222222222222222222";
  const q = (value) => `"${String(value).replace(/"/g, '""')}"`;
  const sdnRow = (entNum, name, remarks) =>
    [entNum, name, "Entity", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", "-0-", remarks].map(q).join(",");
  const clause = (address) => (address.startsWith("0x") ? `Digital Currency Address - ETH ${address}` : `Digital Currency Address - TRX ${address}`);
  const currentCsv = [
    sdnRow(
      36025,
      "GARANTEX EUROPE OU",
      [`Digital Currency Address - ETH ${GARANTEX_OLD}`, ...GARANTEX_ADDRESSES.map(clause), clause(EXTRA)].join("\n"),
    ),
    sdnRow(42498, "SIM, Hyon Sop", [`Digital Currency Address - ETH ${SIM_OLD}`, ...SIM_ADDRESSES.map(clause)].join("\n")),
  ].join("\n");
  const baselineCsv = [
    sdnRow(36025, "GARANTEX EUROPE OU", `Digital Currency Address - ETH ${GARANTEX_OLD}`),
    sdnRow(42498, "SIM, Hyon Sop", `Digital Currency Address - ETH ${SIM_OLD}`),
  ].join("\n");
  const baselineEntries = parseOfacAddresses(baselineCsv).entries.map((entry) => ({ ...entry, list: "ofac-sdn" }));
  const baseline = {
    date: "2024-01-01",
    dateNote: "fixture excerpt",
    snapshot: { requestedDate: "2024-01-01", capturedAt: null, requestedUrl: null, sha256: null },
    removalNotices: {},
    removalNoticeGaps: {},
    entries: baselineEntries,
  };
  const sources = {
    "ofac-sdn": { url: "https://example.test/sdn.csv", sourceDate: "2026-12-18", readDate: READ_DATE, sha256: "a", bytes: 1 },
    "eu-fsf-consolidated": { url: "https://example.test/eu.xml", sourceDate: "2026-12-16", readDate: READ_DATE, sha256: "b", bytes: 1 },
    "uk-sanctions-list": { url: "https://example.test/uk.csv", sourceDate: "2026-12-23", readDate: READ_DATE, sha256: "c", bytes: 1 },
    "un-consolidated": { url: "https://example.test/un.xml", sourceDate: "2026-12-26", readDate: READ_DATE, sha256: "d", bytes: 1 },
  };
  const eu = { entries: [{ address: "bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml", chains: ["BTC"], inferredChains: ["bitcoin"], entity: "Garantex", entities: ["Garantex"] }] };
  const uk = { entries: [{ address: "3Lpoy53K625zVeE47ZasiG5jGkAxJ27kh1", chains: ["XBT"], inferredChains: ["bitcoin"], entity: "Garantex", entities: ["Garantex"] }] };
  const un = { addresses: [], note: "no addresses" };

  const built = buildAddressIndex({
    ofac: parseOfacAddresses(currentCsv),
    eu,
    uk,
    un,
    sources,
    readDate: READ_DATE,
    baseline,
  });
  const gains = gainedOfacEntries(built.entries);
  assert.equal(gains.length, 16, "15 named gains plus one gained address with no notice");
  assert.equal(gains.some((entry) => entry.address === EXTRA), true);

  const offline = createOfflineFetch(FIXTURE);
  const records = await joinListedFromAddresses({ entries: built.entries, fetch: offline.fetch, readDate: READ_DATE });
  assert.equal(records.length, 16);
  const recordByAddress = new Map(records.map((record) => [record.address, record]));
  assert.equal(recordByAddress.get(EXTRA).documentNumber, null);
  assert.equal(recordByAddress.get(EXTRA).listedFromEstimated, true);

  // The builder applies the same map, so the committed generation path is exercised end to end.
  const withNotices = buildAddressIndex({
    ofac: parseOfacAddresses(currentCsv),
    eu,
    uk,
    un,
    sources,
    readDate: READ_DATE,
    baseline,
    listedFromNotices: listedFromNoticeMap(records),
  });
  const byAddress = new Map(withNotices.entries.map((entry) => [entry.address, entry]));
  for (const address of GARANTEX_ADDRESSES) {
    const entry = byAddress.get(address);
    assert.equal(entry.listedFrom, GARANTEX_DSN.actionDate, address);
    assert.equal(entry.listedFromSource, "fr-notice", address);
    assert.deepEqual(entry.listedFromNotice, {
      documentNumber: GARANTEX_DSN.documentNumber,
      publicationDate: GARANTEX_DSN.publicationDate,
      actionDate: GARANTEX_DSN.actionDate,
    });
    assert.equal(entry.listedFromEstimated ?? undefined, undefined, address);
    assert.deepEqual(entry.prefixHistory, [
      { prefix: address.startsWith("0x") ? "ETH" : "TRX", listedFrom: GARANTEX_DSN.actionDate, listedUntil: null },
    ]);
  }
  for (const address of SIM_ADDRESSES) {
    const entry = byAddress.get(address);
    assert.equal(entry.listedFrom, SIM_DSN.actionDate, address);
    assert.equal(entry.listedFromSource, "fr-notice", address);
    assert.deepEqual(entry.listedFromNotice, {
      documentNumber: SIM_DSN.documentNumber,
      publicationDate: SIM_DSN.publicationDate,
      actionDate: SIM_DSN.actionDate,
    });
  }
  const extra = byAddress.get(EXTRA);
  assert.equal(extra.listedFrom, READ_DATE, "no notice -> the snapshot first-seen");
  assert.equal(extra.listedFromSource, "snapshot");
  assert.equal(extra.listedFromEstimated, true);
  assert.equal(extra.listedFromNotice ?? null, null);
  assert.deepEqual(extra.prefixHistory, [{ prefix: "ETH", listedFrom: READ_DATE, listedUntil: null }]);
  // The old addresses in the 2024 baseline keep their baseline date and are not notice-dated.
  assert.equal(byAddress.get(GARANTEX_OLD).listedFrom, "2024-01-01");
  assert.equal(byAddress.get(GARANTEX_OLD).listedFromNotice ?? null, null);
  assert.equal(withNotices.meta.listedFromFromNotice, 15);
  assert.equal(withNotices.meta.listedFromEstimated, 1);
  assert.match(withNotices.meta.listedFromRule, /FR search index misses addresses that are in the notice text/);
  const rendered = renderAddressIndexModule(withNotices);
  assert.match(rendered, /LISTED FROM \(#2136\)/);
  assert.match(rendered, /Counts in this build: 15 from a notice, 1[\s\S]{0,40}estimated/);
  assert.match(rendered, /listedFromEstimated is true/);

  // The next rebuild keeps the notice date and its source/notice fields without re-running the join.
  const carried = buildAddressIndex({
    ofac: parseOfacAddresses(currentCsv),
    eu,
    uk,
    un,
    sources,
    readDate: READ_DATE,
    baseline,
    previous: withNotices,
  });
  const carriedBy = new Map(carried.entries.map((entry) => [entry.address, entry]));
  const carriedGarantex = carriedBy.get(GARANTEX_ADDRESSES[0]);
  assert.equal(carriedGarantex.listedFrom, GARANTEX_DSN.actionDate);
  assert.equal(carriedGarantex.listedFromSource, "fr-notice");
  assert.deepEqual(carriedGarantex.listedFromNotice, {
    documentNumber: GARANTEX_DSN.documentNumber,
    publicationDate: GARANTEX_DSN.publicationDate,
    actionDate: GARANTEX_DSN.actionDate,
  });
  assert.equal(carriedBy.get(EXTRA).listedFromEstimated, true);
  assert.equal(carried.meta.listedFromFromNotice, 15);
  assert.equal(carried.meta.listedFromEstimated, 1);
});

test("the CLI writes the committed listed-from notices shape offline", () => {
  const dir = tempDir();
  const out = join(dir, "listed-from-notices.json");
  try {
    const result = runNode("scripts/join-listed-from-fr.mjs", [
      "--index",
      "packages/preflight/src/sanctioned-address-index.ts",
      "--offline-dir",
      "scripts/fixtures/fr-ofac-notice",
      "--read-date",
      READ_DATE,
      "--out",
      out,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /15 gained addresses; 15 with notice, 0 no notice; 1 confirmed through the entity search\/body read/);
    const written = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(written.schemaVersion, 1);
    assert.equal(written.generator, "scripts/join-listed-from-fr.mjs");
    assert.equal(written.readDate, READ_DATE);
    assert.deepEqual(written.counts, {
      gains: 15,
      withNotice: 15,
      withoutNotice: 0,
      withActionDate: 15,
      fromEntityBody: 1,
    });
    assert.equal(written.addresses.length, 15);
    assert.equal(written.source.mode, "offline");
    const committed = JSON.parse(readFileSync(join(ROOT, "docs/state/sanctions/listed-from-notices.json"), "utf8"));
    assert.deepEqual(committed, written);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("apply-listed-from is idempotent on the committed index and refuses a stale notices file", () => {
  const dir = tempDir();
  try {
    const indexCopy = join(dir, "index.ts");
    const out = join(dir, "out.ts");
    writeFileSync(indexCopy, readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8"));
    const applied = runNode("scripts/apply-listed-from.mjs", [
      "--index",
      indexCopy,
      "--notices",
      "docs/state/sanctions/listed-from-notices.json",
      "--out",
      out,
    ]);
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /15 gained addresses dated from a notice, 0 estimated/);
    assert.equal(
      readFileSync(out, "utf8"),
      readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8"),
      "applying the same join again is byte-identical",
    );

    const stale = join(dir, "stale.json");
    const committed = JSON.parse(readFileSync(join(ROOT, "docs/state/sanctions/listed-from-notices.json"), "utf8"));
    committed.addresses = committed.addresses.filter((record) => record.address !== GARANTEX_TRON_SDN);
    writeFileSync(stale, JSON.stringify(committed));
    const refused = runNode("scripts/apply-listed-from.mjs", [
      "--index",
      indexCopy,
      "--notices",
      stale,
      "--out",
      join(dir, "never.ts"),
    ]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /no record for 1 gained address/);
    assert.match(refused.stderr, new RegExp(GARANTEX_TRON_SDN));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
