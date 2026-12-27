#!/usr/bin/env node
/**
 * #2117 — the sanctioned-address index rebuild guard.
 *
 * Offline fixtures modelled on the 2026-12-26 files: SDN has no header and carries the new ARB prefix
 * and two prefixes for one address; the EU XML has its three "blockchain wallet" phrasings, the
 * broken-space Tron address and the "Wallet Sidi" surname; the UK CSV starts with its Report Date
 * line and repeats the same Garantex row; the truncated EU XML is the R953 truncation.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  AddressRebuildRefusal,
  buildFromSources,
  parseIndexBaseline,
  readIndexBaseline,
} from "./build-sanctioned-address-index.mjs";
import {
  checkAddressForm,
  dedupeAddressRows,
  evaluateAddressRebuild,
  KNOWN_PREFIXES,
} from "./lib/sanctioned-address-rebuild-guard.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const FIXTURES = join(HERE, "fixtures", "sanctioned-address-rebuild-guard");
const FIXTURE_BASELINE = join(FIXTURES, "baseline.ts");
const COMMITTED_INDEX = join(ROOT, "packages", "preflight", "src", "sanctioned-address-index.ts");
const readFixture = (name) => readFileSync(join(FIXTURES, name), "utf8");

const GARANTEX_ETH = "0x002471b8A185f9980708d0eAEC5B289714F56f8d";
const UK_XBT = "3Lpoy53K625zVeE47ZasiG5jGkAxJ27kh1";
const UK_ETH = "0x7FF9cFad3877F21d41Da833E2F775dB0569eE3D9";
const UK_USDT = "3E6ZCKRrsdPc35chA9Eftp1h3DLW18NFNV";
const TRON_SPLIT = "TNZxGWCwvsHr6JxQxzoeDXV5";
const TRON_TAIL = "97Yf7Zb7nV";
const TRON_JOINED = `${TRON_SPLIT}${TRON_TAIL}`;

const fixtureBaseline = readIndexBaseline({ indexPath: FIXTURE_BASELINE });
const EU_META = fixtureBaseline.lists["eu-fsf-consolidated"];

function euList(overrides = {}) {
  return {
    id: "eu-fsf-consolidated",
    fetched: true,
    status: 200,
    fetchError: null,
    bytes: EU_META.bytes,
    expectedBytes: EU_META.bytes,
    text: readFixture("eu-fsf.xml"),
    parsed: { addresses: 9 },
    sourceDate: EU_META.sourceDate,
    rows: [],
    ...overrides,
  };
}

function listEntriesFromCommitted(source) {
  const block = /export const SANCTIONED_ADDRESS_INDEX: readonly SanctionedAddressEntry\[\] = \[([\s\S]*?)\n\];/.exec(
    source,
  );
  assert.ok(block, "could not read SANCTIONED_ADDRESS_INDEX from the committed module");
  return block[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line.replace(/,$/, "")));
}

/** The committed rows/meta as guard inputs, without raw file text: the sanity run over today's index. */
function committedGuardLists(source) {
  const meta = parseIndexBaseline(source);
  const entries = listEntriesFromCommitted(source);
  const lists = ["ofac-sdn", "eu-fsf-consolidated", "uk-sanctions-list"].map((id) => {
    const listEntries = entries.filter((entry) => entry.list === id);
    return {
      id,
      fetched: true,
      status: 200,
      fetchError: null,
      bytes: meta.lists[id].bytes,
      expectedBytes: meta.lists[id].bytes,
      // text is deliberately omitted: the committed module does not carry the raw files.
      parsed: {
        addresses: listEntries.length,
        ...(id === "ofac-sdn"
          ? { clauses: meta.lists[id].clauses, entries: meta.lists[id].entries }
          : {}),
      },
      sourceDate: meta.lists[id].sourceDate,
      rows: listEntries.flatMap((entry) =>
        entry.chains.map((prefix) => ({ list: id, address: entry.address, prefix })),
      ),
    };
  });
  return { meta, entries, lists };
}

test("the committed 2026-12-26 index passes the guard with every row and prefix validated", () => {
  const source = readFileSync(COMMITTED_INDEX, "utf8");
  const { meta, entries, lists } = committedGuardLists(source);
  const evaluation = evaluateAddressRebuild({ lists, baseline: meta });
  assert.deepEqual(evaluation.refusals, []);
  assert.equal(evaluation.ok, true);

  const dedupe = dedupeAddressRows(
    entries.flatMap((entry) =>
      entry.chains.map((prefix) => ({ list: entry.list, address: entry.address, prefix })),
    ),
  );
  assert.equal(dedupe.counts.total, 531);
  assert.deepEqual(
    {
      sdn: dedupe.counts.byList["ofac-sdn"].rows,
      sdnDistinct: dedupe.counts.byList["ofac-sdn"].distinctAddresses,
      eu: dedupe.counts.byList["eu-fsf-consolidated"].rows,
      uk: dedupe.counts.byList["uk-sanctions-list"].rows,
    },
    { sdn: 519, sdnDistinct: 514, eu: 9, uk: 3 },
  );
  assert.equal(entries.length, meta.totals.addresses);
});

test("readIndexBaseline reads the committed meta without executing TypeScript; a missing file returns null", () => {
  const committed = readIndexBaseline();
  assert.equal(committed.lists["ofac-sdn"].entries, 114);
  assert.equal(committed.lists["ofac-sdn"].addresses, 514);
  assert.equal(committed.lists["eu-fsf-consolidated"].sourceDate, "2026-12-16");
  assert.equal(committed.un.addresses, 0);

  assert.equal(parseIndexBaseline("export const NOT_THE_INDEX = 1;"), null);
  assert.equal(readIndexBaseline({ indexPath: join(FIXTURES, "no-such-baseline.ts") }), null);
});

test("a good offline rebuild passes and records counts, prefixes and dates", async () => {
  const before = readFileSync(COMMITTED_INDEX, "utf8");
  const built = await buildFromSources({ offlineDir: FIXTURES, readDate: "2026-12-26", indexPath: FIXTURE_BASELINE });

  assert.equal(built.guard.ok, true);
  assert.equal(built.meta.lists["ofac-sdn"].addresses, 7);
  assert.equal(built.meta.lists["ofac-sdn"].clauses, 9);
  assert.equal(built.meta.lists["ofac-sdn"].entries, 2);
  assert.equal(built.meta.lists["eu-fsf-consolidated"].addresses, 9);
  assert.equal(built.meta.lists["uk-sanctions-list"].addresses, 3);
  assert.equal(built.meta.un.addresses, 0);

  assert.equal(built.rebuildGuard.dedupeKey, "(list, address, prefix)");
  assert.equal(built.rebuildGuard.counts.total, 20);
  assert.equal(built.rebuildGuard.counts.distinctAddresses, 12);
  assert.deepEqual(
    {
      sdn: built.rebuildGuard.counts.byList["ofac-sdn"].rows,
      sdnDistinct: built.rebuildGuard.counts.byList["ofac-sdn"].distinctAddresses,
      eu: built.rebuildGuard.counts.byList["eu-fsf-consolidated"].rows,
      uk: built.rebuildGuard.counts.byList["uk-sanctions-list"].rows,
    },
    { sdn: 8, sdnDistinct: 7, eu: 9, uk: 3 },
  );
  assert.deepEqual(built.rebuildGuard.dates, {
    "ofac-sdn": "2026-12-18",
    "eu-fsf-consolidated": "2026-12-16",
    "uk-sanctions-list": "2026-12-23",
    "un-consolidated": "2026-12-26",
  });
  assert.ok(built.rebuildGuard.newPrefixes.includes("ARB"));
  assert.ok(built.rebuildGuard.prefixes.includes("ARB"));
  assert.deepEqual(built.rebuildGuard.baseline, { readDate: "2026-12-26" });
  assert.deepEqual(built.rebuildGuard.notes, []);
  assert.ok(KNOWN_PREFIXES.includes("ETH"));
  assert.ok(!KNOWN_PREFIXES.includes("ARB"));

  // The EU's broken-space Tron address is accepted and normalised, and the Wallet Sidi surname is not an address.
  const euTron = built.eu.entries.find((entry) => entry.address === TRON_JOINED);
  assert.ok(euTron);
  assert.deepEqual(euTron.chains, ["TRX"]);
  assert.ok(!built.eu.entries.some((entry) => /Wallet/i.test(entry.address)));

  // The two UK Garantex rows collapse to three per-list rows; per-list provenance is kept.
  assert.equal(built.meta.lists["uk-sanctions-list"].addresses, 3);
  assert.ok(built.uk.entries.every((entry) => entry.address !== undefined));

  // The real committed index was never the target of this build.
  assert.equal(readFileSync(COMMITTED_INDEX, "utf8"), before);
});

test("a missing committed baseline is a fresh build: drop/date checks are skipped and the meta says so", async () => {
  const built = await buildFromSources({
    offlineDir: FIXTURES,
    readDate: "2026-12-26",
    indexPath: join(FIXTURES, "no-such-baseline.ts"),
  });
  assert.equal(built.guard.ok, true);
  assert.equal(built.rebuildGuard.baseline, null);
  assert.match(built.rebuildGuard.notes.join(" "), /no committed index baseline/i);
});

test("each of the six refusal conditions names the list", () => {
  const base = fixtureBaseline;
  const cases = [
    {
      name: "failed fetch",
      baseline: base,
      list: euList({ fetched: false, status: 503, fetchError: "HTTP 503", bytes: 0, text: null, parsed: { addresses: 0 }, sourceDate: null }),
      pattern: /^EU fetch failed: HTTP 503$/,
    },
    {
      name: "truncated EU fetch",
      baseline: base,
      list: euList({ bytes: 8_300_000, expectedBytes: 32_532_294 }),
      pattern: /^EU fetch looks truncated: 8\.3 MB vs 32\.5 MB last time$/,
    },
    {
      name: "phrase present, 0 parsed",
      baseline: null,
      list: euList({ parsed: { addresses: 0 } }),
      pattern: /^EU phrase present, 0 parsed: parser drift$/,
    },
    {
      name: ">20% count drop",
      baseline: base,
      list: euList({ parsed: { addresses: 7 } }),
      pattern: /^EU dropped 9 → 7: refuse until reviewed$/,
    },
    {
      name: "invalid address form",
      baseline: base,
      list: euList({ rows: [{ list: "eu-fsf-consolidated", address: `${TRON_SPLIT} 97Yf`, prefix: "TRX" }] }),
      pattern: /^EU address invalid: .*Tron address is 28 chars, expected 34 \(space inside\)\)$/,
    },
    {
      name: "list-date regression",
      baseline: base,
      list: euList({ sourceDate: "2026-12-09" }),
      pattern: /^EU list date 2026-12-09 < live 2026-12-16$/,
    },
    {
      name: "incomplete file",
      baseline: base,
      list: euList({ text: readFixture("eu-fsf.xml").replace(/<\/export>\s*$/, "") }),
      pattern: /^EU file unreadable\/incomplete$/,
    },
  ];

  for (const testCase of cases) {
    const evaluation = evaluateAddressRebuild({ lists: [testCase.list], baseline: testCase.baseline });
    assert.equal(evaluation.ok, false, `${testCase.name}: expected a refusal`);
    const refusal = evaluation.refusals.find(
      (item) => item.list === "eu-fsf-consolidated" && testCase.pattern.test(item.message),
    );
    assert.ok(refusal, `${testCase.name}: ${JSON.stringify(evaluation.refusals)}`);
    assert.ok(refusal.message.startsWith("EU "), `${testCase.name}: message must name the list`);
  }
});

test("a partial CSV record is also an incomplete file", () => {
  const sdnText = readFixture("sdn.csv");
  const evaluation = evaluateAddressRebuild({
    lists: [
      {
        id: "ofac-sdn",
        fetched: true,
        status: 200,
        fetchError: null,
        bytes: 1000,
        expectedBytes: null,
        // Cut the last record in the middle of its quoted remarks.
        text: sdnText.slice(0, sdnText.length - 30),
        parsed: { addresses: 7, clauses: 9, entries: 2 },
        sourceDate: "2026-12-18",
        rows: [],
      },
    ],
    baseline: null,
  });
  assert.equal(evaluation.ok, false);
  assert.ok(evaluation.refusals.some((refusal) => refusal.message === "SDN file unreadable/incomplete"));
});

test("a new prefix passes when its address form validates, and an invalid one refuses", () => {
  const list = (address, prefix = "ARB") => ({
    id: "ofac-sdn",
    fetched: true,
    status: 200,
    fetchError: null,
    bytes: 1000,
    expectedBytes: null,
    parsed: { addresses: 1, entries: 1 },
    sourceDate: "2026-12-18",
    rows: [{ list: "ofac-sdn", address, prefix }],
  });

  const accepted = evaluateAddressRebuild({
    lists: [list(GARANTEX_ETH, "ARB")],
    baseline: null,
  });
  assert.equal(accepted.ok, true);
  assert.deepEqual(accepted.refusals, []);

  const refused = evaluateAddressRebuild({
    lists: [list("0x1234", "ARB")],
    baseline: null,
  });
  assert.equal(refused.ok, false);
  assert.match(refused.refusals[0].message, /^SDN address invalid: 0x1234 \(/);
});

test("the broken-space Tron address is joined by the form check and deduped to the joined address", () => {
  const check = checkAddressForm(`${TRON_SPLIT} ${TRON_TAIL}`, {
    listId: "eu-fsf-consolidated",
    prefix: "TRX",
  });
  assert.equal(check.ok, true);
  assert.equal(check.address, TRON_JOINED);
  assert.equal(check.address.length, 34);

  const dedupe = dedupeAddressRows([
    { list: "eu-fsf-consolidated", address: TRON_JOINED, prefix: "TRX" },
    { list: "eu-fsf-consolidated", address: `${TRON_SPLIT} ${TRON_TAIL}`, prefix: "TRX" },
  ]);
  assert.equal(dedupe.rows.length, 1);
  assert.equal(dedupe.removed, 1);
  assert.equal(dedupe.rows[0].address, TRON_JOINED);
});

test("dedupe on (list, address, prefix) collapses UK duplicate rows, keeps two prefixes, and keeps cross-list provenance", () => {
  const ukRows = [
    { list: "uk-sanctions-list", address: UK_XBT, prefix: "XBT" },
    { list: "uk-sanctions-list", address: UK_ETH, prefix: "ETH" },
    { list: "uk-sanctions-list", address: UK_USDT, prefix: "USDT" },
    { list: "uk-sanctions-list", address: UK_XBT, prefix: "XBT" },
    { list: "uk-sanctions-list", address: UK_ETH, prefix: "ETH" },
    { list: "uk-sanctions-list", address: UK_USDT, prefix: "USDT" },
  ];
  const uk = dedupeAddressRows(ukRows);
  assert.equal(uk.rows.length, 3);
  assert.equal(uk.removed, 3);
  assert.deepEqual(uk.counts.byList["uk-sanctions-list"], {
    rows: 3,
    distinctAddresses: 3,
    prefixes: ["ETH", "USDT", "XBT"],
  });

  // Same address under two prefixes is two rows, and the prefix is reported as printed.
  const twoPrefixes = dedupeAddressRows([
    { list: "ofac-sdn", address: GARANTEX_ETH, prefix: "ETH" },
    { list: "ofac-sdn", address: GARANTEX_ETH, prefix: "arb" },
  ]);
  assert.equal(twoPrefixes.rows.length, 2);
  assert.equal(twoPrefixes.removed, 0);
  assert.deepEqual(twoPrefixes.rows.map((row) => row.prefix), ["ETH", "arb"]);
  assert.equal(twoPrefixes.counts.byList["ofac-sdn"].distinctAddresses, 1);
  assert.deepEqual(twoPrefixes.prefixes, ["ETH", "arb"]);

  // Same address in the UK and the SDN stays one row per list: provenance kept, one distinct address.
  const crossList = dedupeAddressRows([
    { list: "ofac-sdn", address: UK_XBT, prefix: "XBT" },
    { list: "uk-sanctions-list", address: UK_XBT, prefix: "XBT" },
  ]);
  assert.equal(crossList.rows.length, 2);
  assert.equal(crossList.removed, 0);
  assert.equal(crossList.counts.distinctAddresses, 1);
  assert.deepEqual(
    Object.keys(crossList.counts.byList).sort(),
    ["ofac-sdn", "uk-sanctions-list"],
  );
  assert.equal(crossList.counts.byList["ofac-sdn"].rows, 1);
  assert.equal(crossList.counts.byList["uk-sanctions-list"].rows, 1);
});

test("an offline missing or zero-length file is refused naming the list, not a generic crash", async () => {
  const dirs = [];
  try {
    for (const mode of ["missing", "empty"]) {
      const tempDir = mkdtempSync(join(tmpdir(), `sanctioned-rebuild-guard-${mode}-`));
      dirs.push(tempDir);
      writeFileSync(join(tempDir, "sdn.csv"), readFixture("sdn.csv"));
      writeFileSync(join(tempDir, "uk.csv"), readFixture("uk.csv"));
      writeFileSync(join(tempDir, "un.xml"), readFixture("un.xml"));
      writeFileSync(join(tempDir, "sources.json"), readFixture("sources.json"));
      if (mode === "empty") writeFileSync(join(tempDir, "eu-fsf.xml"), "");

      await assert.rejects(
        () => buildFromSources({ offlineDir: tempDir, readDate: "2026-12-26", indexPath: FIXTURE_BASELINE }),
        (error) => {
          assert.ok(error instanceof AddressRebuildRefusal);
          assert.match(
            error.message,
            mode === "missing"
              ? /EU fetch failed: missing offline source eu-fsf\.xml/
              : /EU fetch failed: empty offline source eu-fsf\.xml/,
          );
          return true;
        },
      );
    }
  } finally {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  }
});

test("buildFromSources refuses a truncated EU and keeps the live index; the CLI exits 3 without writing --out", async () => {
  const tempDir = mkdtempSync(join(tmpdir(), "sanctioned-rebuild-guard-"));
  const outPath = join(tempDir, "out-index.ts");
  try {
    writeFileSync(join(tempDir, "sdn.csv"), readFixture("sdn.csv"));
    writeFileSync(join(tempDir, "eu-fsf.xml"), readFixture("eu-truncated.xml"));
    writeFileSync(join(tempDir, "uk.csv"), readFixture("uk.csv"));
    writeFileSync(join(tempDir, "un.xml"), readFixture("un.xml"));
    writeFileSync(join(tempDir, "sources.json"), readFixture("sources.json"));

    const before = readFileSync(COMMITTED_INDEX, "utf8");
    await assert.rejects(
      () => buildFromSources({ offlineDir: tempDir, readDate: "2026-12-26", indexPath: FIXTURE_BASELINE }),
      (error) => {
        assert.ok(error instanceof AddressRebuildRefusal);
        assert.match(error.message, /EU fetch looks truncated|EU file unreadable\/incomplete/);
        return true;
      },
    );
    assert.equal(readFileSync(COMMITTED_INDEX, "utf8"), before);

    const cli = spawnSync(
      process.execPath,
      [
        join(HERE, "build-sanctioned-address-index.mjs"),
        "--offline-dir",
        tempDir,
        "--read-date",
        "2026-12-26",
        "--out",
        outPath,
      ],
      { cwd: ROOT, encoding: "utf8", env: { ...process.env, TMPDIR: tmpdir() } },
    );
    assert.equal(cli.status, 3, `${cli.stdout}\n${cli.stderr}`);
    assert.match(cli.stderr, /rebuild refused/);
    assert.match(cli.stderr, /EU /);
    assert.equal(existsSync(outPath), false);
    assert.equal(readFileSync(COMMITTED_INDEX, "utf8"), before);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
