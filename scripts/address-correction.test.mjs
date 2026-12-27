#!/usr/bin/env node
/**
 * #2132: the address rebuild records a silent typo correction instead of a removal.
 *
 * R958 facts exercised on SDN CSV excerpts (no network):
 *   - LIFSHITS, Artem Mikhaylovich (ent 29702): ETH `0xa7e5…b00` (0x + 39 hex) in 2021-01 →
 *     `0xa7e5…b008` (0x + 40 hex) in 2022-01 and today, same ent_num → a correction, never a removal.
 *   - SOUTHFRONT (ent 31212): BCH `qq3v…` in 2022-01 removed by today while SOUTHFRONT is still
 *     listed and no near-match is added → removed_no_notice_found, NOT a correction.
 *   - A near-match added under a different ent_num → the removal stands.
 *   - A non-near-match added under the same ent_num → the removal stands.
 *
 * The correction is scoped to the same ent_num and dated by the read date of the rebuild that saw it.
 * `corrected` is reported separately from `removed` and never summed with it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import {
  ADDRESS_CORRECTION_RULE,
  buildAddressIndex,
  isNearMatch,
  parseOfacAddresses,
} from "./build-sanctioned-address-index.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const FIXTURES = join(import.meta.dirname, "fixtures", "sanctioned-address-correction");
const LIFSHITS_OLD = "0xa7e5d5a720f06526557c513402f2e6b5fa20b00";
const LIFSHITS_NEW = "0xa7e5d5a720f06526557c513402f2e6b5fa20b008";
const SOUTHFRONT_BCH = "qq3vlashthktqpeppuv7trmw070e3mydgq63zq348v";
const SOUTHFRONT_XBT = "3Gbs4rjcVUtQd8p3CiFUCxPLZwRqurezRZ";
const DIFFERENT_ENT_OLD = "0x1111111111111111111111111111111111111111";
const DIFFERENT_ENT_NEW = "0x1111111111111111111111111111111111111112";
const SAME_ENT_OLD = "0x2222222222222222222222222222222222222222";
const SAME_ENT_NEW = "0x3333333333333333333333333333333333333333";

const sources = {
  "ofac-sdn": {
    url: "https://example.test/sdn.csv",
    sourceDate: "2022-01-01",
    readDate: "2022-01-01",
    sha256: "a",
    bytes: 1,
  },
  "eu-fsf-consolidated": {
    url: "https://example.test/eu.xml",
    sourceDate: "2022-01-01",
    readDate: "2022-01-01",
    sha256: "b",
    bytes: 1,
  },
  "uk-sanctions-list": {
    url: "https://example.test/uk.csv",
    sourceDate: "2022-01-01",
    readDate: "2022-01-01",
    sha256: "c",
    bytes: 1,
  },
  "un-consolidated": {
    url: "https://example.test/un.xml",
    sourceDate: "2022-01-01",
    readDate: "2022-01-01",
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

const csv = (name) => readFileSync(join(FIXTURES, name), "utf8");
const parsed = (name) => parseOfacAddresses(csv(name));
const baselineOf = (date, entries) => ({
  date,
  dateNote: "fixture excerpt",
  snapshot: { requestedDate: date, capturedAt: null, requestedUrl: null, sha256: null },
  removalNotices: {},
  removalNoticeGaps: {},
  entries: entries.map((entry) => ({ ...entry, list: "ofac-sdn" })),
});

test("the OFAC parser exposes the SDN ent_num per address without changing the old fields", () => {
  const old = parsed("sdn-2021-01-excerpt.csv");
  const current = parsed("sdn-2022-01-excerpt.csv");
  const byAddress = (result, address) => result.entries.find((entry) => entry.address === address);

  assert.deepEqual(byAddress(old, LIFSHITS_OLD).entNums, ["29702"]);
  assert.deepEqual(byAddress(old, DIFFERENT_ENT_OLD).entNums, ["41001"]);
  assert.deepEqual(byAddress(old, SAME_ENT_OLD).entNums, ["50000"]);
  assert.deepEqual(byAddress(current, LIFSHITS_NEW).entNums, ["29702"]);
  assert.deepEqual(byAddress(current, SOUTHFRONT_BCH).entNums, ["31212"]);
  assert.deepEqual(byAddress(current, DIFFERENT_ENT_NEW).entNums, ["41002"]);
  // Old exports/behaviour stay: entities, chains and clause counts are still there.
  assert.equal(old.clauses, 3);
  assert.equal(current.clauses, 6);
  assert.equal(byAddress(old, LIFSHITS_OLD).entity, "LIFSHITS, Artem Mikhaylovich");
  assert.deepEqual(byAddress(old, LIFSHITS_OLD).chains, ["ETH"]);
});

test("isNearMatch follows the stated rule: same family, new form valid, one edit apart", () => {
  assert.equal(isNearMatch(LIFSHITS_OLD, LIFSHITS_NEW), true, "LIFSHITS 39→40 hex correction");
  assert.equal(isNearMatch(LIFSHITS_NEW, LIFSHITS_OLD), false, "the corrected-to must be the valid form");
  assert.equal(isNearMatch(DIFFERENT_ENT_OLD, DIFFERENT_ENT_NEW), true, "one substituted hex character");
  assert.equal(isNearMatch(SOUTHFRONT_BCH, "qq3vlashthktqpeppuv7trmw070e3mydgq63zq348w"), false, "BCH is not a supported form");
  assert.equal(isNearMatch("0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"), false);
  assert.equal(isNearMatch("0x1111111111111111111111111111111111111111", "0x1111111111111111111111111111111111111111"), false);
  assert.equal(isNearMatch("not-an-address", "not-an-address2"), false);
  assert.match(ADDRESS_CORRECTION_RULE, /ent_num/);
  assert.match(ADDRESS_CORRECTION_RULE, /Levenshtein distance 1/);
  assert.match(ADDRESS_CORRECTION_RULE, /reported separately from removed/);
});

test("LIFSHITS is corrected on the same ent_num; different-ent and non-near removals stand", () => {
  const old = parsed("sdn-2021-01-excerpt.csv");
  const current = parsed("sdn-2022-01-excerpt.csv");
  const built = buildAddressIndex({
    ofac: current,
    eu,
    uk,
    un,
    sources,
    readDate: "2022-01-01",
    baseline: baselineOf("2021-01-01", old.entries),
  });

  assert.equal(built.meta.corrected, 1);
  // LIFSHITS old is a correction, not a removal; the two near-match/non-near removals stay removed.
  assert.equal(built.meta.removed, 2);
  const removedRows = built.entries.filter((row) => row.listedUntil !== null && !row.correctedTo);
  assert.equal(removedRows.length, 2);
  assert.deepEqual(
    removedRows.map((row) => row.address).sort(),
    [DIFFERENT_ENT_OLD, SAME_ENT_OLD].sort(),
  );

  const corrected = built.entries.find((row) => row.address === LIFSHITS_OLD);
  assert.equal(corrected.correctedTo, LIFSHITS_NEW);
  assert.equal(corrected.correctedOn, "2022-01-01");
  assert.equal(corrected.listedFrom, "2021-01-01");
  assert.equal(corrected.listedUntil, "2021-01-01");
  assert.equal(corrected.removedAsOf, undefined);
  assert.equal(corrected.removalKind, undefined);
  assert.equal(corrected.notice, undefined);
  assert.equal(corrected.entity, "LIFSHITS, Artem Mikhaylovich");
  assert.deepEqual(corrected.entNums, ["29702"]);

  const currentLifshits = built.entries.find((row) => row.address === LIFSHITS_NEW);
  assert.equal(currentLifshits.listedUntil, null);
  assert.equal(currentLifshits.correctedFrom, LIFSHITS_OLD);
  assert.equal(currentLifshits.correctedOn, "2022-01-01");
  assert.deepEqual(currentLifshits.entNums, ["29702"]);
  // The entry's current address stays listed; the old string is not in the present set.
  assert.equal(
    built.entries.some((row) => row.address === LIFSHITS_OLD && row.listedUntil === null),
    false,
  );

  assert.equal(built.entries.some((row) => row.address === SOUTHFRONT_BCH && row.listedUntil === null), true);

  // Different ent_num: the near-match new address (ent 41002) does not rescue the old (ent 41001) removal.
  const differentOld = built.entries.find((row) => row.address === DIFFERENT_ENT_OLD);
  assert.equal(differentOld.correctedTo, undefined);
  assert.equal(differentOld.removedAsOf, "2022-01-01");
  assert.equal(built.entries.find((row) => row.address === DIFFERENT_ENT_NEW).correctedFrom, undefined);
  // Same ent_num, not a near-match: removal stands.
  const sameOld = built.entries.find((row) => row.address === SAME_ENT_OLD);
  assert.equal(sameOld.correctedTo, undefined);
  assert.equal(sameOld.removedAsOf, "2022-01-01");
  assert.equal(built.entries.find((row) => row.address === SAME_ENT_NEW).correctedFrom, undefined);
});

test("SOUTHFRONT BCH is removed with no notice found while the entity is still listed — not a correction", () => {
  const previous = buildAddressIndex({
    ofac: parsed("sdn-2022-01-excerpt.csv"),
    eu,
    uk,
    un,
    sources,
    readDate: "2022-01-01",
    baseline: baselineOf("2021-01-01", parsed("sdn-2021-01-excerpt.csv").entries),
  });
  const nameIndex = JSON.parse(readFileSync(join(ROOT, "docs", "state", "sanctions", "index.json"), "utf8"));
  const built = buildAddressIndex({
    ofac: parsed("sdn-today-excerpt.csv"),
    eu,
    uk,
    un,
    sources,
    readDate: "2023-01-01",
    previous,
    currentNameRecords: nameIndex.records,
    currentStatusAsOf: nameIndex.lists["ofac-sdn"].sourceDate,
  });

  // The carried LIFSHITS correction survives the next rebuild; corrected is not converted into removed.
  assert.equal(built.meta.corrected, 1);
  const lifshits = built.entries.find((row) => row.address === LIFSHITS_OLD);
  assert.equal(lifshits.correctedTo, LIFSHITS_NEW);
  assert.equal(lifshits.correctedOn, "2022-01-01");
  assert.equal(built.entries.find((row) => row.address === LIFSHITS_NEW).correctedFrom, LIFSHITS_OLD);

  const southfront = built.entries.find((row) => row.address === SOUTHFRONT_BCH);
  assert.equal(southfront.correctedTo, undefined);
  assert.equal(southfront.listedUntil, "2022-01-01");
  assert.equal(southfront.removedAsOf, "2023-01-01");
  assert.equal(southfront.removalKind, "removed_no_notice_found");
  assert.equal(southfront.entityName, "SOUTHFRONT");
  assert.equal(southfront.currentStatus, "listed");
  assert.equal(southfront.currentRecordId, "ofac-sdn:31212");
  assert.deepEqual(southfront.removalDate, { kind: "first_seen_absent", value: "2023-01-01" });
  assert.deepEqual(southfront.entNums, ["31212"]);
  // SOUTHFRONT's surviving XBT stays a present listing, so the entity is still on the list.
  assert.equal(built.entries.some((row) => row.address === SOUTHFRONT_XBT && row.listedUntil === null), true);
  // The removed count excludes the corrected alias and includes the BCH removal.
  assert.equal(
    built.entries.filter((row) => row.listedUntil !== null && !row.correctedTo).length,
    built.meta.removed,
  );
  assert.equal(built.meta.removed, 3);
});

test("a removed row with no ent_num is left removed (the 2024 baseline predates the ent_num field)", () => {
  const old = parsed("sdn-2021-01-excerpt.csv");
  const baseline = baselineOf(
    "2021-01-01",
    old.entries.map((entry) => {
      const { entNums, ...rest } = entry;
      return rest;
    }),
  );
  const built = buildAddressIndex({
    ofac: parsed("sdn-2022-01-excerpt.csv"),
    eu,
    uk,
    un,
    sources,
    readDate: "2022-01-01",
    baseline,
  });
  assert.equal(built.meta.corrected, 0);
  assert.equal(built.meta.removed, 3);
  assert.equal(built.entries.find((row) => row.address === LIFSHITS_OLD).correctedTo, undefined);
  assert.equal(built.entries.find((row) => row.address === LIFSHITS_NEW).correctedFrom, undefined);
});
