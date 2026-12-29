#!/usr/bin/env node
/**
 * #2122: the sanctioned-address index keeps listing history and marks removals.
 *
 * A rebuild diffs the new parse against the previous index (and the committed 2024-01-01 baseline): an address that
 * disappears is kept as a removed row with listedUntil = the previous read date and removedAsOf = the new read date;
 * a new address starts at the new read date; a returning address clears listedUntil and keeps listedFrom. The
 * committed generated index is checked to carry 526 present rows plus the 13 removed since 2024-01.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  buildAddressIndex,
  loadHistoryBaseline,
  parseAddressIndexModule,
  parseOfacAddresses,
} from "./build-sanctioned-address-index.mjs";

const FIXTURES = join(import.meta.dirname, "fixtures", "sanctioned-address-history");
const BASELINE_JSON = join(FIXTURES, "sdn-2024-01-01.baseline.json");
const REMOVED_TORNADO_0 = "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc";
const REMOVED_XBT = "17a5bpKvEp1j1Trs4qTbcNZrby53JbaS9C";

const sources = {
  "ofac-sdn": {
    url: "https://example.test/sdn.csv",
    sourceDate: "2026-12-18",
    readDate: "2026-12-27",
    sha256: "a",
    bytes: 1,
  },
  "eu-fsf-consolidated": {
    url: "https://example.test/eu.xml",
    sourceDate: "2026-12-16",
    readDate: "2026-12-27",
    sha256: "b",
    bytes: 1,
  },
  "uk-sanctions-list": {
    url: "https://example.test/uk.csv",
    sourceDate: "2026-12-23",
    readDate: "2026-12-27",
    sha256: "c",
    bytes: 1,
  },
  "un-consolidated": {
    url: "https://example.test/un.xml",
    sourceDate: "2026-12-26",
    readDate: "2026-12-27",
    sha256: "d",
    bytes: 1,
  },
};
const eu = {
  entries: [
    {
      address: "bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml",
      chains: ["BTC"],
      inferredChains: ["bitcoin"],
      entity: "Garantex",
      entities: ["Garantex"],
    },
  ],
};
const uk = {
  entries: [
    {
      address: "3Lpoy53K625zVeE47ZasiG5jGkAxJ27kh1",
      chains: ["XBT"],
      inferredChains: ["bitcoin"],
      entity: "Garantex",
      entities: ["Garantex"],
    },
  ],
};
const un = { addresses: [], note: "no addresses" };

const address = (n) => `0x${String(n).padStart(40, "0")}`;
const entry = (addressValue, chains = ["ETH"], entity = "SOME ENTITY") => ({
  address: addressValue,
  chains,
  inferredChains: chains.map(() => "evm"),
  entity,
  entities: [entity],
});
const parsed = (entries) => ({ entries, clauses: entries.length, entriesWithClauses: entries.length });

test("the 2024 baseline seeds listedFrom and marks the 13 addresses removed since 2024-01", () => {
  // The committed baseline is the full 257-address 2024 snapshot; the diff test uses its 13 removed +
  // 4 common rows so the assertion pins the diff, not a 257-address truncation.
  const fullBaseline = loadHistoryBaseline(BASELINE_JSON);
  assert.equal(fullBaseline.date, "2024-01-01");
  assert.equal(fullBaseline.entries.length, 257);
  assert.equal(fullBaseline.snapshot.addresses, 257);
  assert.equal(fullBaseline.snapshot.clauses, 265);
  const baseline2024 = parseOfacAddresses(
    readFileSync(join(FIXTURES, "sdn-2024-excerpt.csv"), "utf8"),
  );
  assert.equal(baseline2024.entries.length, 17);
  const baseline = {
    ...fullBaseline,
    snapshot: {
      ...fullBaseline.snapshot,
      clauses: baseline2024.clauses,
      addresses: baseline2024.entries.length,
    },
    entries: baseline2024.entries.map((row) => ({ ...row, list: "ofac-sdn" })),
  };
  const today = parseOfacAddresses(
    readFileSync(join(FIXTURES, "sdn-today-excerpt.csv"), "utf8"),
  );
  assert.equal(today.entries.length, 4);

  const built = buildAddressIndex({
    ofac: today,
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-27",
    baseline,
  });

  const removed = built.entries.filter((row) => row.listedUntil !== null);
  const present = built.entries.filter((row) => row.listedUntil === null);
  assert.equal(removed.length, 13);
  assert.equal(removed.filter((row) => row.chains.includes("ETH")).length, 12);
  assert.equal(removed.filter((row) => row.chains.includes("XBT")).length, 1);
  assert.equal(present.length, 4 + eu.entries.length + uk.entries.length);
  assert.equal(built.meta.asOf, "2026-12-27");
  assert.equal(built.meta.removed, 13);
  assert.equal(built.meta.removedSince, "2024-01-01");
  assert.equal(built.meta.removedWithNotice, 12);
  assert.equal(built.meta.removedWithoutNotice, 1);
  assert.equal(built.meta.totals.addresses, present.length);
  assert.equal(built.meta.history.baseline.addresses, baseline2024.entries.length);
  assert.equal(built.meta.history.baseline.sha256.length, 64);
  assert.equal(built.meta.history.baseline.capturedAt, "2024-01-17T17:59:59Z");

  const tornado = removed.find((row) => row.address === REMOVED_TORNADO_0);
  assert.equal(tornado.listedFrom, "2024-01-01");
  assert.equal(tornado.listedUntil, "2024-01-01");
  assert.equal(tornado.removedAsOf, "2026-12-27");
  assert.equal(tornado.entity, "TORNADO CASH");
  assert.deepEqual(tornado.notice && {
    documentNumber: tornado.notice.documentNumber,
    actionDate: tornado.notice.actionDate,
    publicationDate: tornado.notice.publicationDate,
  }, {
    documentNumber: "2025-05096",
    actionDate: "2025-03-21",
    publicationDate: "2025-03-26",
  });
  assert.deepEqual(tornado.prefixHistory, [
    { prefix: "ETH", listedFrom: "2024-01-01", listedUntil: "2024-01-01" },
  ]);

  const fayzimatov = removed.find((row) => row.address === REMOVED_XBT);
  assert.equal(fayzimatov.entity, "FAYZIMATOV, Farrukh Furkatovitch");
  assert.equal(fayzimatov.notice, null);
  assert.equal(fayzimatov.removedWithoutNotice, true);
  assert.equal(fayzimatov.listedUntil, "2024-01-01");

  // Each common present row was in the 2024 snapshot, so its history starts there.
  for (const row of present.filter((row) => row.list === "ofac-sdn")) {
    assert.equal(row.listedFrom, "2024-01-01");
    assert.equal(row.listedUntil, null);
  }
  // EU/UK were never snapshotted in 2024, so their first known date is this read.
  for (const row of present.filter((row) => row.list !== "ofac-sdn")) {
    assert.equal(row.listedFrom, "2026-12-27");
  }
});

test("a rebuild marks a dropped address removed, starts a new one and clears a returning one", () => {
  const A = address(1);
  const B = address(2);
  const C = address(3);

  const first = buildAddressIndex({
    ofac: parsed([entry(A), entry(B)]),
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-26",
  });
  assert.equal(first.meta.removed, 0);
  assert.equal(first.entries.find((row) => row.address === A).listedFrom, "2026-12-26");

  // B is dropped, C is added, A stays.
  const second = buildAddressIndex({
    ofac: parsed([entry(A), entry(C)]),
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-27",
    previous: first,
  });
  const dropped = second.entries.find((row) => row.address === B);
  assert.equal(dropped.listedUntil, "2026-12-26");
  assert.equal(dropped.removedAsOf, "2026-12-27");
  assert.equal(dropped.listedFrom, "2026-12-26");
  assert.equal(dropped.removedWithoutNotice, true);
  assert.equal(second.entries.find((row) => row.address === C).listedFrom, "2026-12-27");
  assert.equal(second.entries.find((row) => row.address === C).listedUntil, null);
  assert.equal(second.entries.find((row) => row.address === A).listedFrom, "2026-12-26");
  assert.equal(second.entries.find((row) => row.address === A).listedUntil, null);
  assert.equal(second.meta.removed, 1);
  assert.equal(second.meta.totals.addresses, 4);

  // B returns: listedUntil clears, listedFrom is kept, removedAsOf is gone.
  const third = buildAddressIndex({
    ofac: parsed([entry(A), entry(B), entry(C)]),
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-28",
    previous: second,
  });
  const returned = third.entries.find((row) => row.address === B);
  assert.equal(returned.listedUntil, null);
  assert.equal(returned.listedFrom, "2026-12-26");
  assert.equal(returned.removedAsOf ?? null, null);
  assert.equal(third.meta.removed, 0);
});

test("history is kept per prefix: a dropped prefix ends while the address stays listed", () => {
  const D = address(4);
  const first = buildAddressIndex({
    ofac: parsed([entry(D, ["ETH", "USDC"])]),
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-26",
  });
  const second = buildAddressIndex({
    ofac: parsed([entry(D, ["ETH"])]),
    eu,
    uk,
    un,
    sources,
    readDate: "2026-12-27",
    previous: first,
  });
  const row = second.entries.find((candidate) => candidate.address === D);
  assert.equal(row.listedUntil, null);
  assert.equal(row.listedFrom, "2026-12-26");
  assert.deepEqual(row.prefixHistory, [
    { prefix: "ETH", listedFrom: "2026-12-26", listedUntil: null },
    { prefix: "USDC", listedFrom: "2026-12-26", listedUntil: "2026-12-26" },
  ]);
  assert.equal(second.meta.removed, 0);
  assert.equal(second.entries.filter((candidate) => candidate.address === D).length, 1);
});

test("the committed index parses back and carries 526 present + 13 removed rows", () => {
  const committed = parseAddressIndexModule(
    readFileSync(join(import.meta.dirname, "..", "packages", "preflight", "src", "sanctioned-address-index.ts"), "utf8"),
  );
  assert.equal(committed.meta.asOf, "2026-12-27");
  assert.equal(committed.meta.readDate, "2026-12-27");
  assert.equal(committed.meta.removed, 13);
  assert.equal(committed.meta.removedSince, "2024-01-01");
  assert.equal(committed.meta.removedWithNotice, 12);
  assert.equal(committed.meta.removedWithoutNotice, 1);
  assert.equal(committed.entries.filter((row) => row.listedUntil === null).length, 526);
  const removed = committed.entries.filter((row) => row.listedUntil !== null);
  assert.equal(removed.length, 13);
  assert.equal(removed.filter((row) => row.chains.includes("ETH")).length, 12);
  assert.equal(removed.filter((row) => row.chains.includes("XBT")).length, 1);
  assert.equal(committed.meta.totals.addresses, 526);
});
