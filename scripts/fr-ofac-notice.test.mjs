#!/usr/bin/env node
/**
 * #2127: join removed sanctioned addresses to their Federal Register OFAC notice.
 *
 * The tests run offline from scripts/fixtures/fr-ofac-notice (read 2026-12-27). No test calls
 * the live Federal Register API; only the optional `--live` CLI mode does.
 *
 * Note on the notice's address count: R955 said "35" Tornado Cash ETH addresses. The raw text
 * actually prints 90 TORNADO CASH tokens (89 valid 40-hex addresses plus one malformed 39-hex
 * token) and 8 SEMENOV, Roman addresses (printed twice, --From--/--To--), 98 unique tokens. A
 * plain regex sees 35 prefix/address pairs only because the rest wrap across lines/page breaks.
 * The malformed token is the revoked address 0x03893a7c7463ae47d46bc7f091665f1893656003 with
 * the nibble `7` dropped; the join records it as a guarded near-match, never silently.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import {
  FR_FIXTURE_DIR,
  createOfflineFetch,
  findAddressInNotice,
  isOfacRemovalNotice,
  parseActionDate,
  parseIssuedDate,
  normaliseNoticeText,
  parseNoticeEntity,
  parseNoticeEthAddresses,
  searchOfacNoticeForAddress,
} from "./lib/fr-ofac-notice.mjs";
import {
  collectRemovedRowsFromIndex,
  joinRemovedAddresses,
  joinRemovedEntries,
  normaliseRemovedRows,
} from "./join-removed-addresses-fr.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = FR_FIXTURE_DIR;
const RAW = readFileSync(join(FIXTURE, "2025-05096.txt"), "utf8");
const DOC = JSON.parse(readFileSync(join(FIXTURE, "2025-05096.json"), "utf8"));
const SEARCH = JSON.parse(
  readFileSync(join(FIXTURE, "tornado-search-0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc.json"), "utf8"),
);
const REMOVED = JSON.parse(readFileSync(join(FIXTURE, "removed-13.json"), "utf8"));

const TORNADO_ADDRESS = "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc";
const NEAR_ADDRESS = "0x03893a7c7463ae47d46bc7f091665f1893656003";
const PRINTED_NEAR = "0x03893a7c463ae47d46bc7f091665f1893656003";
const SEMENOV_ADDRESS = "0xdcbeffbecce100cce9e4b153c4e15cb885643193";
const FAYZIMATOV = "17a5bpKvEp1j1Trs4qTbcNZrby53JbaS9C";
const NOTICE_ACTION_DATE = "2025-03-21";
const NOTICE_PUBLICATION_DATE = "2025-03-26";
const NOTICE_DOCUMENT_NUMBER = "2025-05096";
const READ_DATE = "2026-12-27";
const UNIQUE_NOTICE_ADDRESSES = 98;

/** Offline fetch wrapper that records requests and can replace the raw notice text. */
function makeFetch({ rawText = null } = {}) {
  const offline = createOfflineFetch(FIXTURE);
  const requests = [];
  const fetch = async (url) => {
    requests.push(url);
    if (rawText !== null && /\/full_text\/(?:text|html)\//.test(url)) {
      return { ok: true, status: 200, json: async () => ({}), text: async () => rawText };
    }
    return offline.fetch(url);
  };
  return { fetch, requests, offline };
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), "fr-ofac-notice-"));
}

function runCli(args, options = {}) {
  return spawnSync(process.execPath, [join(ROOT, "scripts", "join-removed-addresses-fr.mjs"), ...args], {
    cwd: ROOT,
    encoding: "utf8",
    ...options,
  });
}

test("the fixtures record the FR URLs and the read date 2026-12-27", () => {
  const manifest = JSON.parse(readFileSync(join(FIXTURE, "manifest.json"), "utf8"));
  assert.equal(manifest.readDate, READ_DATE);
  assert.equal(manifest.sources.search.url, `https://www.federalregister.gov/api/v1/documents.json?conditions%5Bterm%5D=${TORNADO_ADDRESS}`);
  assert.equal(manifest.sources.document.url, `https://www.federalregister.gov/api/v1/documents/${NOTICE_DOCUMENT_NUMBER}.json`);
  assert.equal(manifest.sources.rawText.url, "https://www.federalregister.gov/documents/full_text/text/2025/03/26/2025-05096.txt");
  assert.equal(SEARCH._fixture.readDate, READ_DATE);
  assert.equal(DOC._fixture.readDate, READ_DATE);
  assert.equal(SEARCH.count, 4);
  // The FR document JSON has publication_date and dates, but no action_date field.
  assert.equal(DOC.publication_date, NOTICE_PUBLICATION_DATE);
  assert.equal("action_date" in DOC, false);
  assert.equal(DOC.dates, "This action was issued on March 21, 2025. See Supplementary Information section.");
});

test("address parsing joins line-wrapped tokens and finds all 98 unique ETH tokens", () => {
  const tokens = parseNoticeEthAddresses(RAW);
  assert.equal(tokens.length, UNIQUE_NOTICE_ADDRESSES);
  assert.equal(new Set(tokens).size, tokens.length);
  assert.deepEqual(tokens, [...tokens].sort(), "noticeAddresses are sorted");
  assert.ok(tokens.every((token) => /^0x[0-9a-f]+$/.test(token)));
  // 97 valid 40-hex addresses + the notice's one malformed 39-hex token.
  assert.equal(tokens.filter((token) => token.length === 42).length, 97);
  const malformed = tokens.filter((token) => token.length === 41);
  assert.deepEqual(malformed, [PRINTED_NEAR]);
  assert.equal(tokens.includes(NEAR_ADDRESS), false);
  assert.equal(tokens.includes(PRINTED_NEAR), true);

  // A page break splits one Tornado address (0x8281Aa6795 / aDE17C89...); it must still parse.
  assert.equal(tokens.includes("0x8281aa6795ade17c8973e1aedca380258bc124f9"), true);

  // TORNADO CASH's block prints 90 tokens (89 valid + the malformed one); SEMENOV, Roman's has 8.
  const individualAt = RAW.indexOf("Individual");
  assert.ok(individualAt > 0, "the notice has an Individual heading");
  const tornado = parseNoticeEthAddresses(RAW.slice(0, individualAt));
  const semenov = parseNoticeEthAddresses(RAW.slice(individualAt));
  assert.equal(tornado.length, 90);
  assert.equal(semenov.length, 8);
  assert.equal(tornado.includes(TORNADO_ADDRESS), true);
  assert.equal(semenov.includes(SEMENOV_ADDRESS), true);
});

test("#2141 a [[Page …]] marker inside an ETH address is stripped and the address still parses", () => {
  const text = "Digital Currency Address--ETH 0x12d66f87a04a9e22074[[Page 13825]]3712ce6d9bb1b5616b8fc";
  assert.equal(/\[\[Page/.test(normaliseNoticeText(text)), false, "the page marker is stripped from the normalised text");
  const tokens = parseNoticeEthAddresses(text);
  assert.ok(tokens.includes(TORNADO_ADDRESS), `the split ETH address must be recovered: ${JSON.stringify(tokens)}`);
});

test("#2141 a page marker or line wrap inside a base58 address is joined and found", () => {
  const wrappedByPage = "Digital Currency Address--XBT 17a5bpKvEp1j1Trs4q[[Page 13825]]TbcNZrby53JbaS9C";
  assert.deepEqual(findAddressInNotice(wrappedByPage, FAYZIMATOV), { match: "exact", token: FAYZIMATOV });
  const wrappedByLine = "Digital Currency Address--XBT 17a5bpKvEp1j1Trs4q\nTbcNZrby53JbaS9C\n";
  assert.deepEqual(findAddressInNotice(wrappedByLine, FAYZIMATOV), { match: "exact", token: FAYZIMATOV });
  const wrappedThreeLines = "17a5bpKv\nEp1j1Trs4q\nTbcNZrby53JbaS9C";
  assert.deepEqual(findAddressInNotice(wrappedThreeLines, FAYZIMATOV), { match: "exact", token: FAYZIMATOV });
  // a different address with the same prefix must not match, and empty text is a miss
  assert.equal(findAddressInNotice("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", FAYZIMATOV), null);
  assert.equal(findAddressInNotice("", FAYZIMATOV), null);
});

test("findAddressInNotice matches exactly and records the one-nibble notice typo", () => {
  assert.deepEqual(findAddressInNotice(RAW, TORNADO_ADDRESS), { match: "exact", token: TORNADO_ADDRESS });
  assert.deepEqual(findAddressInNotice(RAW, NEAR_ADDRESS), {
    match: "one-hex-nibble-omitted-in-notice",
    token: PRINTED_NEAR,
  });
  assert.equal(findAddressInNotice(RAW, FAYZIMATOV), null);
  assert.equal(findAddressInNotice(RAW, "0x1111111111111111111111111111111111111111"), null);
});

test("action date comes from the FR dates field/text, never invented", () => {
  assert.equal(parseIssuedDate("This action was issued on March 21, 2025. See Supplementary Information section."), NOTICE_ACTION_DATE);
  assert.equal(parseActionDate(DOC, RAW), NOTICE_ACTION_DATE);
  assert.equal(parseActionDate({}, "DATES: This action was issued on March 21, 2025."), NOTICE_ACTION_DATE);
  assert.equal(parseActionDate({ action_date: "2025-03-21" }, ""), NOTICE_ACTION_DATE);
  assert.equal(parseActionDate({}, "no date here"), null);
  assert.equal(parseActionDate({}, ""), null);
});

test("entity is read from the notice block: TORNADO CASH vs SEMENOV, Roman", () => {
  assert.equal(parseNoticeEntity(RAW, TORNADO_ADDRESS), "TORNADO CASH");
  assert.equal(parseNoticeEntity(RAW, PRINTED_NEAR), "TORNADO CASH");
  assert.equal(parseNoticeEntity(RAW, SEMENOV_ADDRESS), "SEMENOV, Roman");
  assert.equal(parseNoticeEntity(RAW, TORNADO_ADDRESS, "SDN fallback"), "TORNADO CASH");
  // A text with no Entity/Individual heading falls back to the SDN entity.
  assert.equal(parseNoticeEntity("no headings here", "0xabc", "SDN fallback"), "SDN fallback");
});

test("only removal/update notices pass; designation notices are rejected", () => {
  assert.equal(isOfacRemovalNotice({ title: DOC.title, abstract: DOC.abstract, text: RAW }), true);
  const designation = SEARCH.results.find((result) => result.document_number === "2022-24794");
  const placed = SEARCH.results.find((result) => result.document_number === "2022-24798");
  assert.equal(isOfacRemovalNotice({ title: designation.title, abstract: designation.abstract }), true);
  assert.equal(isOfacRemovalNotice({ title: placed.title, abstract: placed.abstract }), false);
  assert.equal(
    isOfacRemovalNotice({
      title: "Notice of OFAC Sanctions Action",
      abstract: "OFAC is publishing the name of one entity that has been placed on the SDN List.",
    }),
    false,
  );
  assert.equal(
    isOfacRemovalNotice({ title: "Something else", abstract: "removed from the SDN List" }),
    false,
  );
});

test("search by a Tornado Cash address returns FR 2025-05096 with dates, entity and 98 addresses", async () => {
  const { fetch, requests } = makeFetch();
  const notice = await searchOfacNoticeForAddress(TORNADO_ADDRESS, { fetch });
  assert.ok(notice);
  assert.equal(notice.documentNumber, NOTICE_DOCUMENT_NUMBER);
  assert.equal(notice.publicationDate, NOTICE_PUBLICATION_DATE);
  assert.equal(notice.actionDate, NOTICE_ACTION_DATE);
  assert.equal(notice.entity, "TORNADO CASH");
  assert.equal(notice.title, "Notice of OFAC Sanctions Action");
  assert.equal(notice.citation, "90 FR 13823");
  assert.equal(notice.addressMatch, "exact");
  assert.equal(notice.noticeAddresses.length, UNIQUE_NOTICE_ADDRESSES);
  assert.equal(
    notice.documentUrl,
    "https://www.federalregister.gov/documents/2025/03/26/2025-05096/notice-of-ofac-sanctions-action",
  );
  assert.equal(requests[0], `https://www.federalregister.gov/api/v1/documents.json?conditions%5Bterm%5D=${TORNADO_ADDRESS}`);
  assert.ok(requests.some((url) => url.includes("/documents/2025-05096.json")));
  assert.ok(requests.some((url) => url.includes("/full_text/text/2025/03/26/2025-05096.txt")));
  // Designation notices (2022-24798, 2022-17272) are filtered on title/abstract and never fetched.
  assert.equal(requests.some((url) => url.includes("/documents/2022-24798.json")), false);
  assert.equal(requests.some((url) => url.includes("/documents/2022-17272.json")), false);

  // 11 of the 12 removed Tornado addresses appear verbatim; the 12th is the printed one-nibble typo.
  for (const row of REMOVED.filter((row) => row.address.startsWith("0x"))) {
    assert.equal(
      notice.noticeAddresses.includes(row.address === NEAR_ADDRESS ? PRINTED_NEAR : row.address),
      true,
      `noticeAddresses carries ${row.address}`,
    );
  }
});

test("the 0x03893... address matches 2025-05096 only through the recorded one-nibble omission", async () => {
  const { fetch } = makeFetch();
  const notice = await searchOfacNoticeForAddress(NEAR_ADDRESS, { fetch });
  assert.ok(notice);
  assert.equal(notice.documentNumber, NOTICE_DOCUMENT_NUMBER);
  assert.equal(notice.actionDate, NOTICE_ACTION_DATE);
  assert.equal(notice.publicationDate, NOTICE_PUBLICATION_DATE);
  assert.equal(notice.entity, "TORNADO CASH");
  assert.equal(notice.addressMatch, "one-hex-nibble-omitted-in-notice");
  assert.equal(notice.noticeAddressAsPrinted, PRINTED_NEAR);
  assert.equal(notice.noticeAddresses.includes(PRINTED_NEAR), true);
  assert.equal(notice.noticeAddresses.includes(NEAR_ADDRESS), false);
});

test("a non-matching address returns null (no notice) rather than a guess", async () => {
  const { fetch } = makeFetch();
  assert.equal(await searchOfacNoticeForAddress(FAYZIMATOV, { fetch }), null);
  assert.equal(await searchOfacNoticeForAddress("0x1111111111111111111111111111111111111111", { fetch }), null);
});

test("when the address search misses, the entity search finds the notice via the guarded token", async () => {
  const base = createOfflineFetch(FIXTURE);
  const terms = [];
  const fetch = async (url) => {
    const term = new URL(url).searchParams.get("conditions[term]");
    terms.push(term);
    if (term === NEAR_ADDRESS) {
      return { ok: true, status: 200, json: async () => ({ count: 0, total_pages: 1, results: [] }), text: async () => "" };
    }
    return base.fetch(url);
  };
  const notice = await searchOfacNoticeForAddress(NEAR_ADDRESS, {
    fetch,
    entity: "TORNADO CASH",
    listedUntil: "2024-01-01",
  });
  assert.ok(notice);
  assert.equal(notice.documentNumber, NOTICE_DOCUMENT_NUMBER);
  assert.equal(notice.addressMatch, "one-hex-nibble-omitted-in-notice");
  assert.equal(terms[0], NEAR_ADDRESS, "the address term is tried first");
  assert.ok(terms.includes("TORNADO CASH"), "the entity fallback is then tried");
});

test("a notice published before listedUntil is rejected as a removal of this address", async () => {
  const base = createOfflineFetch(FIXTURE);
  const fetch = async (url) => {
    if (url.includes("documents.json")) {
      const body = JSON.parse(JSON.stringify(SEARCH));
      body.results = body.results.map((result) =>
        result.document_number === NOTICE_DOCUMENT_NUMBER ? { ...result, publication_date: "2023-01-01" } : result,
      );
      return { ok: true, status: 200, json: async () => body, text: async () => "" };
    }
    return base.fetch(url);
  };
  assert.equal(
    await searchOfacNoticeForAddress(TORNADO_ADDRESS, { fetch, listedUntil: "2024-01-01" }),
    null,
  );
});

test("a notice whose text does not contain the address is rejected", async () => {
  const withoutAddress = RAW.replace(new RegExp(TORNADO_ADDRESS, "gi"), "0x0000000000000000000000000000000000000001");
  const { fetch } = makeFetch({ rawText: withoutAddress });
  assert.equal(await searchOfacNoticeForAddress(TORNADO_ADDRESS, { fetch }), null);
});

test("the 13 removed addresses join to 12 notices and 1 first-seen-absent (Fayzimatov)", async () => {
  const rows = normaliseRemovedRows(REMOVED);
  const { fetch } = makeFetch();
  const records = await joinRemovedAddresses({ removed: rows, fetch, readDate: READ_DATE });
  assert.equal(records.length, 13);
  const matched = records.filter((record) => record.firstSeenAbsent === false);
  const without = records.filter((record) => record.firstSeenAbsent === true);
  assert.equal(matched.length, 12);
  assert.equal(without.length, 1);

  for (const record of matched) {
    assert.equal(record.documentNumber, NOTICE_DOCUMENT_NUMBER);
    assert.equal(record.actionDate, NOTICE_ACTION_DATE);
    assert.equal(record.publicationDate, NOTICE_PUBLICATION_DATE);
    assert.equal(record.entity, "TORNADO CASH");
    assert.equal(record.notificationReadDate, READ_DATE);
    assert.equal(record.firstSeenAbsent, false);
    assert.equal(record.noticeAddresses.length, UNIQUE_NOTICE_ADDRESSES);
    assert.equal(record.documentUrl, "https://www.federalregister.gov/documents/2025/03/26/2025-05096/notice-of-ofac-sanctions-action");
    assert.equal("firstSeenAbsentDate" in record, false);
  }
  const near = matched.filter((record) => record.addressMatch !== "exact");
  assert.equal(near.length, 1);
  assert.equal(near[0].address, NEAR_ADDRESS);
  assert.equal(near[0].addressMatch, "one-hex-nibble-omitted-in-notice");
  assert.equal(near[0].noticeAddressAsPrinted, PRINTED_NEAR);
  assert.equal(matched.filter((record) => record.addressMatch === "exact").length, 11);

  const fayzimatov = without[0];
  assert.equal(fayzimatov.address, FAYZIMATOV);
  assert.equal(fayzimatov.list, "ofac-sdn");
  assert.equal(fayzimatov.entity, "FAYZIMATOV, Farrukh Furkatovitch");
  assert.equal(fayzimatov.documentNumber, null);
  assert.equal(fayzimatov.actionDate, null);
  assert.equal(fayzimatov.publicationDate, null);
  assert.equal(fayzimatov.notificationReadDate, READ_DATE);
  assert.equal(fayzimatov.firstSeenAbsent, true);
  assert.equal(fayzimatov.firstSeenAbsentDate, READ_DATE, "the fallback date is removedAsOf, not a notice date");
  assert.equal(fayzimatov.reason, `no OFAC notice found for this address (FR API search ${READ_DATE})`);
  assert.equal("noticeAddresses" in fayzimatov, false);
  // Never a notice's dates on the no-notice row.
  assert.notEqual(fayzimatov.actionDate, NOTICE_ACTION_DATE);
  assert.notEqual(fayzimatov.publicationDate, NOTICE_PUBLICATION_DATE);
});

test("a fetch error rejects the join and writes nothing", async () => {
  const rows = normaliseRemovedRows(REMOVED.slice(0, 1));
  const failingFetch = async () => {
    throw new Error("network down");
  };
  await assert.rejects(
    joinRemovedAddresses({ removed: rows, fetch: failingFetch, readDate: READ_DATE }),
    /network down/,
  );
});

test("collectRemovedRowsFromIndex selects rows with listedUntil set and ignores main's present rows", () => {
  assert.deepEqual(collectRemovedRowsFromIndex(readFileSync(join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"), "utf8")), []);
  const generated = (entries) =>
    `export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry[] = [\n` +
    entries.map((entry) => `  ${JSON.stringify(entry)},`).join("\n") +
    `\n];\n\nexport const SANCTIONED_ADDRESS_INDEX_META: SanctionedAddressIndexMeta = {};\n`;
  const rows = collectRemovedRowsFromIndex(
    generated([
      { address: "0xpresent", list: "ofac-sdn", chains: ["ETH"], listedUntil: null, entity: "PRESENT" },
      { address: "0xremoved", list: "ofac-sdn", chains: ["ETH"], listedUntil: "2024-01-01", removedAsOf: "2026-12-27", entity: "REMOVED" },
    ]),
  );
  assert.deepEqual(rows, [
    {
      address: "0xremoved",
      list: "ofac-sdn",
      prefix: "ETH",
      listedUntil: "2024-01-01",
      removedAsOf: "2026-12-27",
      entity: "REMOVED",
    },
  ]);
});

test("joinRemovedEntries ignores present rows and joins removed entries (the rebuild hook)", async () => {
  const { fetch } = makeFetch();
  const entries = [
    { address: TORNADO_ADDRESS, list: "ofac-sdn", entity: "TORNADO CASH", chains: ["ETH"], listedUntil: null },
    { address: NEAR_ADDRESS, list: "ofac-sdn", entity: "TORNADO CASH", chains: ["ETH"], listedUntil: "2024-01-01", removedAsOf: "2026-12-27" },
    { address: FAYZIMATOV, list: "ofac-sdn", entity: "FAYZIMATOV, Farrukh Furkatovitch", chains: ["XBT"], listedUntil: "2024-01-01", removedAsOf: "2026-12-27" },
  ];
  const output = await joinRemovedEntries({ entries, fetch, readDate: READ_DATE, mode: "offline" });
  assert.ok(output);
  assert.deepEqual(output.counts, { removed: 2, withNotice: 1, withoutNotice: 1 });
  assert.equal(output.addresses.some((record) => record.address === TORNADO_ADDRESS), false);
  assert.equal(output.addresses.find((record) => record.address === NEAR_ADDRESS).documentNumber, NOTICE_DOCUMENT_NUMBER);
  assert.equal(output.addresses.find((record) => record.address === FAYZIMATOV).firstSeenAbsent, true);
  assert.equal(
    await joinRemovedEntries({ entries: [entries[0]], fetch, readDate: READ_DATE, mode: "offline" }),
    null,
  );
});

test("the build --join-fr hook refuses an offline build rather than silently calling the API", () => {
  const result = spawnSync(
    process.execPath,
    [join(ROOT, "scripts", "build-sanctioned-address-index.mjs"), "--join-fr", "--offline-dir", FIXTURE],
    { cwd: ROOT, encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--join-fr needs the live Federal Register API/);
});

test("the CLI writes the committed JSON shape offline and it matches the committed file", () => {
  const dir = tempDir();
  const out = join(dir, "removed-address-notices.json");
  try {
    const result = runCli([
      "--removed",
      "scripts/fixtures/fr-ofac-notice/removed-13.json",
      "--offline-dir",
      "scripts/fixtures/fr-ofac-notice",
      "--read-date",
      READ_DATE,
      "--out",
      out,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /13 removed addresses; 12 with notice, 1 first-seen-absent/);
    const written = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(written.schemaVersion, 1);
    assert.equal(written.generator, "scripts/join-removed-addresses-fr.mjs");
    assert.equal(written.readDate, READ_DATE);
    assert.deepEqual(written.counts, { removed: 13, withNotice: 12, withoutNotice: 1 });
    assert.equal(written.addresses.length, 13);
    assert.equal(written.source.mode, "offline");
    assert.match(written.source.search, /federalregister\.gov\/api\/v1\/documents\.json\?conditions\[term\]=<address>/);

    // The committed file is exactly this offline join of the 13 removed rows.
    const committed = JSON.parse(readFileSync(join(ROOT, "docs/state/sanctions/removed-address-notices.json"), "utf8"));
    assert.deepEqual(committed, written);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI is a no-op when the index has no removed rows (main today)", () => {
  const dir = tempDir();
  const out = join(dir, "removed-address-notices.json");
  try {
    const result = runCli([
      "--index",
      "packages/preflight/src/sanctioned-address-index.ts",
      "--offline-dir",
      "scripts/fixtures/fr-ofac-notice",
      "--out",
      out,
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /no removed rows/);
    assert.equal(existsSync(out), false, "nothing written when there are no removed rows");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI exits non-zero and writes no partial file on a fixture/fetch error", () => {
  const dir = tempDir();
  const out = join(dir, "removed-address-notices.json");
  try {
    const corruptDir = join(dir, "fixtures");
    // The only search fixture is corrupt JSON: parsing fails (not a missing-fixture skip).
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, "tornado-search-broken.json"), "{not json");
    writeFileSync(join(corruptDir, "removed.json"), JSON.stringify(REMOVED.slice(0, 1)));
    const result = runCli([
      "--removed",
      join(corruptDir, "removed.json"),
      "--offline-dir",
      corruptDir,
      "--out",
      out,
    ]);
    assert.notEqual(result.status, 0, "a corrupt/failed fetch must be non-zero");
    assert.equal(existsSync(out), false, "no partial record is written on failure");
    assert.match(result.stderr, /join-removed-addresses-fr:/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the CLI refuses to run without an explicit offline-dir or --live source", () => {
  const result = runCli(["--removed", "scripts/fixtures/fr-ofac-notice/removed-13.json"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--offline-dir|--live/);
});
