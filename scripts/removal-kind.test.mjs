#!/usr/bin/env node
/**
 * #2130: the removal kind returned for a removed OFAC SDN address.
 *
 * Offline from the committed fixtures: the 2025-05096 FR notice text, the #2127 join output and
 * today's `docs/state/sanctions/index.json` (OFAC SDN sourceDate 2026-12-08). No network.
 *
 * Tornado Cash  → entity_delisted (FR notice part (a), entity absent from today's names)
 * SEMENOV       → address_removed_entity_still_listed (FR notice part (b) entry update, still listed)
 * FAYZIMATOV    → removed_no_notice_found (gone; no removal notice; dated first seen absent)
 *
 * SEMENOV's address is NOT one of the 13 removed rows: the 13 are 12 Tornado ETH + 1 FAYZIMATOV XBT.
 * The notice updates SEMENOV's entry while he remains listed, so the classifier is tested with a
 * synthetic removed row for one of the 8 SEMENOV addresses printed in the notice.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

import { parseAddressIndexModule } from "./build-sanctioned-address-index.mjs";
import {
  parseNoticeEntity,
  parseNoticeEntityRole,
  parseNoticeScope,
} from "./lib/fr-ofac-notice.mjs";
import {
  classifyRemoval,
  findCurrentNameRecord,
  normaliseEntityName,
  removalKindPhrase,
} from "./lib/removal-kind.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const NOTICE_TEXT = readFileSync(join(ROOT, "scripts/fixtures/fr-ofac-notice/2025-05096.txt"), "utf8");
const REMOVED_JOIN = JSON.parse(
  readFileSync(join(ROOT, "docs/state/sanctions/removed-address-notices.json"), "utf8"),
);
const NAME_INDEX = JSON.parse(
  readFileSync(join(ROOT, "docs/state/sanctions/index.json"), "utf8"),
);
const NAME_RECORDS = NAME_INDEX.records;
const STATUS_AS_OF = NAME_INDEX.lists["ofac-sdn"].sourceDate;

const TORNADO_ADDRESS = "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc";
const NEAR_TORNADO_ADDRESS = "0x03893a7c7463ae47d46bc7f091665f1893656003";
const FAYZIMATOV_ADDRESS = "17a5bpKvEp1j1Trs4qTbcNZrby53JbaS9C";
/** Printed in the `Individual --From-- / --To-- SEMENOV, Roman` block; not among the 13 removed rows. */
const SEMENOV_ADDRESS = "0xdcbeffbecce100cce9e4b153c4e15cb885643193";

const tornadoRecord = REMOVED_JOIN.addresses.find((row) => row.address === TORNADO_ADDRESS);
const fayzimatov = REMOVED_JOIN.addresses.find((row) => row.address === FAYZIMATOV_ADDRESS);
const tornadoNotice = {
  documentNumber: tornadoRecord.documentNumber,
  actionDate: tornadoRecord.actionDate,
  publicationDate: tornadoRecord.publicationDate,
  entity: tornadoRecord.entity,
  entityRole: tornadoRecord.entityRole,
  removalScope: tornadoRecord.removalScope,
};

test("the index snapshot used for current status is the OFAC SDN source date 2026-12-08", () => {
  assert.equal(STATUS_AS_OF, "2026-12-08");
  assert.equal(REMOVED_JOIN.currentStatus.source, "docs/state/sanctions/index.json");
  assert.equal(REMOVED_JOIN.currentStatus.sourceDate, STATUS_AS_OF);
  assert.equal(findCurrentNameRecord("SEMENOV, Roman", NAME_RECORDS)?.id, "ofac-sdn:44718");
  assert.equal(findCurrentNameRecord("TORNADO CASH", NAME_RECORDS), null);
  assert.equal(findCurrentNameRecord("FAYZIMATOV, Farrukh Furkatovitch", NAME_RECORDS), null);
  // Name matching is exact (name or alias), never substring: "TORNADO CASH" is not "TORNADO".
  assert.equal(normaliseEntityName("SEMENOV, Roman"), "semenov roman");
  assert.equal(findCurrentNameRecord("TORNADO CASH", NAME_RECORDS), null);
});

test("Tornado Cash removed address is entity_delisted with TORNADO CASH and action date 2025-03-21", () => {
  const result = classifyRemoval({
    address: TORNADO_ADDRESS,
    notice: { ...tornadoNotice, text: NOTICE_TEXT },
    currentNameRecords: NAME_RECORDS,
    removedRow: { entity: "TORNADO CASH", removedAsOf: "2026-12-27", list: "ofac-sdn" },
    currentStatusAsOf: STATUS_AS_OF,
  });
  assert.equal(result.removalKind, "entity_delisted");
  assert.equal(result.entity.name, "TORNADO CASH");
  assert.equal(result.entity.role, "entity");
  assert.equal(result.entity.currentStatus, "delisted");
  assert.equal(result.entity.recordId, null);
  assert.deepEqual(result.date, {
    kind: "action",
    value: "2025-03-21",
    label: "OFAC action date (FR 2025-05096)",
  });
  assert.equal(result.firstSeenAbsent, false);
  assert.equal(result.noticeScope, "entity_removed");
  assert.match(removalKindPhrase(result), /entity delisted \(TORNADO CASH\), FR 2025-05096, action 2025-03-21/);
});

test("a notice-only Tornado case still classifies from the notice text without a removed row", () => {
  const result = classifyRemoval({
    address: NEAR_TORNADO_ADDRESS,
    notice: {
      documentNumber: "2025-05096",
      actionDate: "2025-03-21",
      publicationDate: "2025-03-26",
      text: NOTICE_TEXT,
    },
    removedRow: { removedAsOf: "2026-12-27" },
    currentStatusAsOf: STATUS_AS_OF,
  });
  assert.equal(result.removalKind, "entity_delisted");
  assert.equal(result.entity.name, "TORNADO CASH");
  assert.equal(result.entity.currentStatus, "delisted");
  assert.equal(result.date.value, "2025-03-21");
});

test("SEMENOV, Roman notice address is address_removed_entity_still_listed and ofac-sdn:44718 is listed", () => {
  // The SEMENOV address is in the notice (printed twice, --From-- and --To--) but not in the 13 removed rows.
  assert.equal(REMOVED_JOIN.addresses.some((row) => row.address.toLowerCase() === SEMENOV_ADDRESS), false);
  assert.equal(parseNoticeEntity(NOTICE_TEXT, SEMENOV_ADDRESS), "SEMENOV, Roman");
  assert.equal(parseNoticeEntityRole(NOTICE_TEXT, SEMENOV_ADDRESS), "individual");
  assert.equal(parseNoticeScope(NOTICE_TEXT, SEMENOV_ADDRESS), "entry_updated");
  assert.equal(parseNoticeScope(NOTICE_TEXT, TORNADO_ADDRESS), "entity_removed");

  const result = classifyRemoval({
    address: SEMENOV_ADDRESS,
    notice: {
      documentNumber: "2025-05096",
      actionDate: "2025-03-21",
      publicationDate: "2025-03-26",
      text: NOTICE_TEXT,
    },
    currentNameRecords: NAME_RECORDS,
    removedRow: { entity: "SEMENOV, Roman", removedAsOf: "2026-12-27", list: "ofac-sdn" },
    currentStatusAsOf: STATUS_AS_OF,
  });
  assert.equal(result.removalKind, "address_removed_entity_still_listed");
  assert.equal(result.entity.name, "SEMENOV, Roman");
  assert.equal(result.entity.role, "individual");
  assert.equal(result.entity.currentStatus, "listed");
  assert.equal(result.entity.recordId, "ofac-sdn:44718");
  assert.equal(result.date.kind, "action");
  assert.equal(result.date.value, "2025-03-21");
  assert.match(
    removalKindPhrase(result),
    /address removed, SEMENOV, Roman still listed \(ofac-sdn:44718\), FR 2025-05096, action 2025-03-21/,
  );
});

test("FAYZIMATOV is removed_no_notice_found, not_found today, dated first_seen_absent 2026-12-27", () => {
  assert.equal(fayzimatov.firstSeenAbsent, true);
  assert.equal(fayzimatov.documentNumber, null);
  const result = classifyRemoval({
    address: FAYZIMATOV_ADDRESS,
    notice: null,
    currentNameRecords: NAME_RECORDS,
    removedRow: {
      entity: "FAYZIMATOV, Farrukh Furkatovitch",
      removedAsOf: "2026-12-27",
      listedUntil: "2024-01-01",
      list: "ofac-sdn",
    },
    currentStatusAsOf: STATUS_AS_OF,
  });
  assert.equal(result.removalKind, "removed_no_notice_found");
  assert.equal(result.entity.name, "FAYZIMATOV, Farrukh Furkatovitch");
  assert.equal(result.entity.role, "individual");
  assert.equal(result.entity.currentStatus, "not_found");
  assert.equal(result.entity.recordId, null);
  assert.deepEqual(result.date, {
    kind: "first_seen_absent",
    value: "2026-12-27",
    label: "first seen absent 2026-12-27",
  });
  assert.equal(result.firstSeenAbsent, true);
  assert.match(
    removalKindPhrase(result),
    /no OFAC notice found \(FAYZIMATOV, Farrukh Furkatovitch\), first seen absent 2026-12-27, not found on the SDN/,
  );
  // Never an invented FR date.
  assert.notEqual(result.date.value, "2025-03-21");
});

test("the classifier over the 13 removed records yields 12 entity_delisted + 1 removed_no_notice_found", () => {
  assert.equal(REMOVED_JOIN.addresses.length, 13);
  const counts = {
    entity_delisted: 0,
    address_removed_entity_still_listed: 0,
    removed_no_notice_found: 0,
  };
  for (const record of REMOVED_JOIN.addresses) {
    const result = classifyRemoval({
      address: record.address,
      notice: record.documentNumber
        ? {
            documentNumber: record.documentNumber,
            actionDate: record.actionDate,
            publicationDate: record.publicationDate,
            entity: record.entity,
            entityRole: record.entityRole,
            removalScope: record.removalScope,
            text: NOTICE_TEXT,
          }
        : null,
      currentNameRecords: NAME_RECORDS,
      removedRow: { entity: record.entity, removedAsOf: record.removedAsOf, list: record.list },
      currentStatusAsOf: STATUS_AS_OF,
    });
    counts[result.removalKind] += 1;
    assert.equal(result.removalKind, record.removalKind, record.address);
    assert.equal(result.entity.currentStatus, record.currentStatus, record.address);
    assert.equal(result.date.kind, record.removalDate.kind, record.address);
    assert.equal(result.date.value, record.removalDate.value, record.address);
  }
  assert.deepEqual(counts, {
    entity_delisted: 12,
    address_removed_entity_still_listed: 0,
    removed_no_notice_found: 1,
  });
  assert.deepEqual(REMOVED_JOIN.counts.byRemovalKind, counts);
});

test("the committed generated index carries the same 12/1 kinds and the status as-of date", () => {
  const source = readFileSync(
    join(ROOT, "packages/preflight/src/sanctioned-address-index.ts"),
    "utf8",
  );
  const { entries, meta } = parseAddressIndexModule(source);
  const removed = entries.filter((entry) => entry.listedUntil !== null);
  assert.equal(removed.length, 13);
  const counts = {
    entity_delisted: removed.filter((entry) => entry.removalKind === "entity_delisted").length,
    address_removed_entity_still_listed: removed.filter(
      (entry) => entry.removalKind === "address_removed_entity_still_listed",
    ).length,
    removed_no_notice_found: removed.filter((entry) => entry.removalKind === "removed_no_notice_found").length,
  };
  assert.deepEqual(counts, {
    entity_delisted: 12,
    address_removed_entity_still_listed: 0,
    removed_no_notice_found: 1,
  });
  assert.deepEqual(meta.removalKinds.counts, counts);
  assert.equal(meta.removalKinds.currentStatusAsOf, "2026-12-08");
  assert.equal(meta.removalKinds.currentStatusSource, "docs/state/sanctions/index.json");
  const tornado = removed.find((entry) => entry.address === TORNADO_ADDRESS);
  assert.deepEqual(
    {
      removalKind: tornado.removalKind,
      entityName: tornado.entityName,
      entityRole: tornado.entityRole,
      currentStatus: tornado.currentStatus,
      currentRecordId: tornado.currentRecordId,
      removalDate: tornado.removalDate,
    },
    {
      removalKind: "entity_delisted",
      entityName: "TORNADO CASH",
      entityRole: "entity",
      currentStatus: "delisted",
      currentRecordId: null,
      removalDate: { kind: "action", value: "2025-03-21" },
    },
  );
  const fayzimatovRow = removed.find((entry) => entry.address === FAYZIMATOV_ADDRESS);
  assert.deepEqual(
    {
      removalKind: fayzimatovRow.removalKind,
      currentStatus: fayzimatovRow.currentStatus,
      removalDate: fayzimatovRow.removalDate,
    },
    {
      removalKind: "removed_no_notice_found",
      currentStatus: "not_found",
      removalDate: { kind: "first_seen_absent", value: "2026-12-27" },
    },
  );
});

test("no removal kind phrase calls a removed address sanctioned", () => {
  for (const kind of ["entity_delisted", "address_removed_entity_still_listed", "removed_no_notice_found"]) {
    const phrase = removalKindPhrase({
      removalKind: kind,
      entity: { name: "SOME ENTITY", recordId: kind === "address_removed_entity_still_listed" ? "ofac-sdn:1" : null },
      date: { kind: kind === "removed_no_notice_found" ? "first_seen_absent" : "action", value: "2026-12-27" },
      documentNumber: kind === "removed_no_notice_found" ? null : "2025-05096",
    });
    assert.doesNotMatch(phrase, /sanctioned/i);
  }
});
