import { describe, expect, it } from "vitest";
import {
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
  matchSanctionedAddress,
  sanctionedAddressRemovalForEntry,
  sanctionedAddressRemovalPhrase,
  screenSanctionedAddress,
  type SanctionedAddressEntry,
} from "../src/index.js";

/**
 * #2122: per-address listing history and the third screen state. The 13 addresses removed from the OFAC SDN between
 * the 2024-01-01 Wayback snapshot and the 2026-12-27 read (12 TORNADO CASH ETH + 1 FAYZIMATOV XBT) stay in the
 * index marked removed; they answer "listed until ... not listed as of ..." and never "sanctioned".
 */
const REMOVED_TORNADO = [
  "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc",
  "0x47ce0c6ed5b0ce3d3a51fdb1c52dc66a7c3c2936",
  "0x910cbd523d972eb0a6f4cae4618ad62622b39dbf",
  "0xa160cdab225685da1d56aa342ad8841c3b53f291",
  "0xd4b88df4d29f5cedd6857912842cff3b20c8cfa3",
  "0xfd8610d20aa15b7b2e3be39b396a1bc3516c7144",
  "0x07687e702b410fa43f4cb4af7fa097918ffd2730",
  "0x23773e65ed146a459791799d01336db287f25334",
  "0x22aaa7720ddd5388a3c0a3333430953c68f1849b",
  "0x03893a7c7463ae47d46bc7f091665f1893656003",
  "0x2717c5e28cf931547b621a5dddb772ab6a35b701",
  "0xd21be7248e0197ee08e0c20d4a96debdac3d20af",
];
const REMOVED_XBT = "17a5bpKvEp1j1Trs4qTbcNZrby53JbaS9C";
const REMOVED = [...REMOVED_TORNADO, REMOVED_XBT];
const PRESENT_SDN = "0x0330070fd38ec3bb94f58fa55d40368271e9e54a";
const UNKNOWN = "0xdead00000000000000000000000000000000beef";
const AS_OF = "2026-12-27";
const BASELINE = "2024-01-01";

describe("listing history and the removed state (#2122)", () => {
  it("keeps 526 present rows plus the 13 removed rows in the index", () => {
    const present = SANCTIONED_ADDRESS_INDEX.filter((entry) => entry.listedUntil === null);
    const removed = SANCTIONED_ADDRESS_INDEX.filter((entry) => entry.listedUntil !== null);
    expect(SANCTIONED_ADDRESS_INDEX).toHaveLength(539);
    expect(present).toHaveLength(526);
    expect(removed).toHaveLength(13);
    expect(removed.filter((entry) => entry.chains.includes("ETH"))).toHaveLength(12);
    expect(removed.filter((entry) => entry.chains.includes("XBT"))).toHaveLength(1);
    // Present totals are unchanged; removed rows are counted separately.
    expect(SANCTIONED_ADDRESS_INDEX_META.totals.addresses).toBe(526);
    expect(SANCTIONED_ADDRESS_INDEX_META.totals.distinctAddresses).toBe(520);
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["ofac-sdn"].addresses).toBe(514);
    expect(SANCTIONED_ADDRESS_INDEX_META.asOf).toBe(AS_OF);
    expect(SANCTIONED_ADDRESS_INDEX_META.removed).toBe(13);
    expect(SANCTIONED_ADDRESS_INDEX_META.removedSince).toBe(BASELINE);
    expect(SANCTIONED_ADDRESS_INDEX_META.removedWithNotice).toBe(12);
    expect(SANCTIONED_ADDRESS_INDEX_META.removedWithoutNotice).toBe(1);
    // #2132: the 2024 baseline predates the ent_num field and the LIFSHITS correction happened in 2022,
    // so this rebuild reports no corrections; corrected is still counted separately from removed.
    expect(SANCTIONED_ADDRESS_INDEX_META.corrected).toBe(0);
  });

  it("flags all 13 removed addresses as removed and the 12 Tornado ones carry the FR notice", () => {
    for (const address of REMOVED) {
      const entries = SANCTIONED_ADDRESS_INDEX.filter(
        (entry) => entry.address.toLowerCase() === address.toLowerCase(),
      );
      expect(entries, address).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        list: "ofac-sdn",
        listedFrom: BASELINE,
        listedUntil: BASELINE,
        removedAsOf: AS_OF,
      });
    }
    for (const address of REMOVED_TORNADO) {
      const entry = SANCTIONED_ADDRESS_INDEX.find((row) => row.address === address);
      expect(entry?.entity).toBe("TORNADO CASH");
      expect(entry?.notice).toMatchObject({
        documentNumber: "2025-05096",
        actionDate: "2025-03-21",
        publicationDate: "2025-03-26",
      });
      expect(entry?.removedWithoutNotice).toBe(false);
    }
    const fayzimatov = SANCTIONED_ADDRESS_INDEX.find((row) => row.address === REMOVED_XBT);
    expect(fayzimatov).toMatchObject({
      entity: "FAYZIMATOV, Farrukh Furkatovitch",
      notice: null,
      removedWithoutNotice: true,
    });
  });

  it("leaves a present address present and seeds listedFrom from the 2024 snapshot when it was there", () => {
    const present = SANCTIONED_ADDRESS_INDEX.find((entry) => entry.address === PRESENT_SDN);
    expect(present).toMatchObject({ listedFrom: "2026-12-26", listedUntil: null });
    // A row verified present in the 2024 snapshot starts its history there.
    const common = SANCTIONED_ADDRESS_INDEX.find(
      (entry) => entry.address === "0x43fa21d92141ba9db43052492e0deee5aa5f0a93",
    );
    expect(common).toMatchObject({ listedFrom: BASELINE, listedUntil: null });
    expect(common?.prefixHistory).toEqual([{ prefix: "ETH", listedFrom: BASELINE, listedUntil: null }]);
  });

  it("stores listed_from / listed_until per (list, address, prefix)", () => {
    const removed = SANCTIONED_ADDRESS_INDEX.find((entry) => entry.address === REMOVED_TORNADO[0]);
    expect(removed?.prefixHistory).toEqual([
      { prefix: "ETH", listedFrom: BASELINE, listedUntil: BASELINE },
    ]);
    const multi = SANCTIONED_ADDRESS_INDEX.find(
      (entry) => entry.address === "0x983a81ca6fb1e441266d2fbcb7d8e530ac2e05a2",
    );
    expect(multi?.chains).toEqual(["ETH", "USDC", "USDT"]);
    expect(multi?.prefixHistory.map((row) => row.prefix)).toEqual(["ETH", "USDC", "USDT"]);
    expect(multi?.prefixHistory.every((row) => row.listedUntil === null)).toBe(true);
    // Every present row carries a listedFrom date and a null listedUntil; every removed row the reverse shape.
    for (const entry of SANCTIONED_ADDRESS_INDEX) {
      expect(entry.listedFrom, entry.address).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.prefixHistory.length, entry.address).toBeGreaterThan(0);
      if (entry.listedUntil === null) expect(entry.removedAsOf ?? null).toBeNull();
      else expect(entry.removedAsOf, entry.address).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("screens a present address as listed with the list, licence and asOf", () => {
    const answer = screenSanctionedAddress(PRESENT_SDN);
    expect(answer.state).toBe("listed");
    expect(answer.asOf).toBe(AS_OF);
    expect(answer.message).toBe(
      "listed on the OFAC SDN (read 2026-12-27); licence: public domain (US gov)",
    );
    expect(answer.entries.length).toBeGreaterThan(0);
    expect(answer.entries.every((entry) => entry.listedUntil === null)).toBe(true);
  });

  it("screens a removed address as listed_until — never sanctioned, never no match", () => {
    const answer = screenSanctionedAddress(REMOVED_TORNADO[0]);
    expect(answer.state).toBe("listed_until");
    expect(answer.asOf).toBe(AS_OF);
    expect(answer.message).toBe(
      "listed on the OFAC SDN until 2024-01-01; not listed as of 2026-12-27 — entity delisted (TORNADO CASH), FR 2025-05096, action 2025-03-21",
    );
    expect(answer.message).not.toMatch(/sanctioned/i);
    expect(answer.message).not.toMatch(/no match/i);
    expect(answer.entries).toHaveLength(1);
    expect(answer.entries[0]).toMatchObject({
      entity: "TORNADO CASH",
      listedUntil: BASELINE,
      removedAsOf: AS_OF,
    });
    expect(answer.removal).toEqual({
      kind: "entity_delisted",
      entity: {
        name: "TORNADO CASH",
        role: "entity",
        currentStatus: "delisted",
        recordId: null,
      },
      currentStatus: "delisted",
      date: { kind: "action", value: "2025-03-21", label: "OFAC action date (FR 2025-05096)" },
      documentNumber: "2025-05096",
      currentStatusAsOf: "2026-12-08",
      firstSeenAbsent: false,
    });

    const xbt = screenSanctionedAddress(REMOVED_XBT);
    expect(xbt.state).toBe("listed_until");
    expect(xbt.message).toBe(
      "listed on the OFAC SDN until 2024-01-01; not listed as of 2026-12-27 — no OFAC notice found (FAYZIMATOV, Farrukh Furkatovitch), first seen absent 2026-12-27, not found on the SDN",
    );
    expect(xbt.entries[0]).toMatchObject({ notice: null, removedWithoutNotice: true });
    expect(xbt.removal).toMatchObject({
      kind: "removed_no_notice_found",
      entity: {
        name: "FAYZIMATOV, Farrukh Furkatovitch",
        role: "individual",
        currentStatus: "not_found",
        recordId: null,
      },
      currentStatus: "not_found",
      date: { kind: "first_seen_absent", value: "2026-12-27" },
      documentNumber: null,
      firstSeenAbsent: true,
    });
    expect(xbt.removal?.date.label).toBe("first seen absent 2026-12-27");
  });

  it("does not call any removed address sanctioned", () => {
    const removed = SANCTIONED_ADDRESS_INDEX.filter((entry) => entry.listedUntil !== null);
    expect(removed).toHaveLength(13);
    for (const entry of removed) {
      const answer = screenSanctionedAddress(entry.address);
      expect(answer.state, entry.address).toBe("listed_until");
      expect(answer.message, entry.address).not.toMatch(/sanctioned/i);
      expect(answer.removal, entry.address).not.toBeNull();
      expect(answer.removal?.entity.name, entry.address).toBe(entry.entityName ?? entry.entity);
    }
  });

  it("builds the still-listed removal for SEMENOV, Roman (ofac-sdn:44718) from the entry fields", () => {
    // SEMENOV's address is in FR 2025-05096's Individual --From--/--To-- block and is NOT one of the 13
    // removed rows (the notice updates his entry; he remains listed). The synthetic entry exercises the
    // same screen builder with that row's fields.
    const template = SANCTIONED_ADDRESS_INDEX.find((entry) => entry.address === REMOVED_TORNADO[0]);
    expect(template).toBeDefined();
    const semenov: SanctionedAddressEntry = {
      ...(template as SanctionedAddressEntry),
      address: "0xdcbeffbecce100cce9e4b153c4e15cb885643193",
      entity: "SEMENOV, Roman",
      entityName: "SEMENOV, Roman",
      entityRole: "individual",
      removalKind: "address_removed_entity_still_listed",
      currentStatus: "listed",
      currentRecordId: "ofac-sdn:44718",
      currentStatusAsOf: "2026-12-08",
      removalDate: { kind: "action", value: "2025-03-21" },
      notice: {
        documentNumber: "2025-05096",
        actionDate: "2025-03-21",
        publicationDate: "2025-03-26",
      },
    };
    const removal = sanctionedAddressRemovalForEntry(semenov);
    expect(removal).toEqual({
      kind: "address_removed_entity_still_listed",
      entity: {
        name: "SEMENOV, Roman",
        role: "individual",
        currentStatus: "listed",
        recordId: "ofac-sdn:44718",
      },
      currentStatus: "listed",
      date: { kind: "action", value: "2025-03-21", label: "OFAC action date (FR 2025-05096)" },
      documentNumber: "2025-05096",
      currentStatusAsOf: "2026-12-08",
      firstSeenAbsent: false,
    });
    expect(sanctionedAddressRemovalPhrase(removal!)).toBe(
      "address removed, SEMENOV, Roman still listed (ofac-sdn:44718), FR 2025-05096, action 2025-03-21",
    );
    expect(sanctionedAddressRemovalPhrase(removal!)).not.toMatch(/sanctioned/i);
  });

  it("says no match on the indexed lists and that it is not a clearance, with asOf", () => {
    const answer = screenSanctionedAddress(UNKNOWN);
    expect(answer.state).toBe("not_listed");
    expect(answer.asOf).toBe(AS_OF);
    expect(answer.entries).toEqual([]);
    expect(answer.message).toBe(
      "no match on the indexed lists as of 2026-12-27 — not a clearance",
    );
  });

  it("carries asOf on every answer and keeps matchSanctionedAddress present-only", () => {
    for (const address of [PRESENT_SDN, REMOVED_TORNADO[0], REMOVED_XBT, UNKNOWN]) {
      expect(screenSanctionedAddress(address).asOf).toBe(AS_OF);
    }
    expect(matchSanctionedAddress(PRESENT_SDN).length).toBeGreaterThan(0);
    expect(matchSanctionedAddress(REMOVED_TORNADO[0])).toEqual([]);
    expect(matchSanctionedAddress(REMOVED_XBT)).toEqual([]);
  });

  it("answers a corrected old string with 'corrected to <new> on <date>' and never 'never listed' (#2132)", () => {
    const OLD = "0xa7e5d5a720f06526557c513402f2e6b5fa20b00";
    const NEW = "0xa7e5d5a720f06526557c513402f2e6b5fa20b008";
    const template = SANCTIONED_ADDRESS_INDEX.find((entry) => entry.address === NEW);
    expect(template).toBeDefined();
    if (!template) return;
    // LIFSHITS ent 29702: the 2021 0x+39-hex typo corrected to today's 0x+40-hex address.
    const oldRow: SanctionedAddressEntry = {
      ...template,
      address: OLD,
      date: "2021-01-01",
      listedFrom: "2021-01-01",
      listedUntil: "2021-01-01",
      correctedTo: NEW,
      correctedOn: "2022-01-01",
      correctedFrom: null,
      entNums: ["29702"],
      prefixHistory: [{ prefix: "ETH", listedFrom: "2021-01-01", listedUntil: "2021-01-01" }],
    };
    const newRow: SanctionedAddressEntry = {
      ...template,
      correctedFrom: OLD,
      correctedOn: "2022-01-01",
      entNums: ["29702"],
    };
    const index = { entries: [oldRow, newRow], asOf: "2022-01-01", currentStatusAsOf: "2026-12-08" };

    const oldAnswer = screenSanctionedAddress(OLD, index);
    expect(oldAnswer.state).toBe("corrected");
    expect(oldAnswer.asOf).toBe("2022-01-01");
    expect(oldAnswer.correctedTo).toBe(NEW);
    expect(oldAnswer.correctedOn).toBe("2022-01-01");
    expect(oldAnswer.removal).toBeNull();
    expect(oldAnswer.message).toBe(`corrected to ${NEW} on 2022-01-01`);
    expect(oldAnswer.message).not.toMatch(/sanctioned/i);
    expect(oldAnswer.message).not.toMatch(/never listed|no match|not a clearance/i);
    expect(oldAnswer.entries).toHaveLength(1);

    const currentAnswer = screenSanctionedAddress(NEW, index);
    expect(currentAnswer.state).toBe("listed");
    expect(currentAnswer.correctedTo).toBeNull();
    expect(currentAnswer.message).toContain("listed on the OFAC SDN");

    // Present-only matching still excludes the old string and includes the current address.
    expect(matchSanctionedAddress(OLD, index)).toEqual([]);
    expect(matchSanctionedAddress(NEW, index)).toHaveLength(1);
  });

  it("dates GARANTEX's 7 gains and SIM Hyon Sop's 8 gains from the FR notices (#2136)", () => {
    const GARANTEX_GAINS = [
      "0x57ec89a0c056163a0314e413320f9b3abe761259",
      "0x7ced75026204ac29c34bea98905d4c949f27361e",
      "0x8dce2aac0de82bdcaf6b4373b79f94331b8e4995",
      "0xb338962b92cd818d6aef0a32a9ecd01212a71f33",
      "0xd8500c631dc32fa18645b7436344a99e4825e10e",
      "0xf4377eda661e04b6dda78969796ed31658d602d4",
      "TFwjPScaJRCbSWVAywE1S1WgaU",
    ];
    const SIM_GAINS = [
      "0x747afb5c7a7fc34b547cd0fdebf9b91759c5a52b",
      "0x76ea76ca4eb727f18956ab93445a94c5280412b9",
      "0xd04e33461fea8302c5e1e13895b60cee8aefda7f",
      "0xfb3eff152ea55d1bfa04dbdd509a80fd7b72cdeb",
      "0xfda1ec4a6178d4916b001a065422d31ebe5f62ff",
      "TGXE9dGWawjfd3xqFSho1h1bRbRv9wUGrF",
      "TNTFhgFoKH4srBMiWbfrVFqP2AThSmdwf1",
      "TPDLpXxPcaSsupEZ3yrVksmNkYP5SLeKxu",
    ];
    for (const address of GARANTEX_GAINS) {
      const entry = SANCTIONED_ADDRESS_INDEX.find((row) => row.address === address);
      expect(entry).toMatchObject({
        list: "ofac-sdn",
        listedFrom: "2025-08-14",
        listedFromSource: "fr-notice",
        listedFromNotice: {
          documentNumber: "2025-15668",
          publicationDate: "2025-08-18",
          actionDate: "2025-08-14",
        },
        listedUntil: null,
      });
      expect(entry?.listedFromEstimated).toBeUndefined();
      expect(entry?.prefixHistory).toEqual([
        {
          prefix: address.startsWith("0x") ? "ETH" : "TRX",
          listedFrom: "2025-08-14",
          listedUntil: null,
        },
      ]);
    }
    for (const address of SIM_GAINS) {
      const entry = SANCTIONED_ADDRESS_INDEX.find((row) => row.address === address);
      expect(entry).toMatchObject({
        list: "ofac-sdn",
        listedFrom: "2026-03-12",
        listedFromSource: "fr-notice",
        listedFromNotice: {
          documentNumber: "2026-05114",
          publicationDate: "2026-03-17",
          actionDate: "2026-03-12",
        },
        listedUntil: null,
      });
      expect(entry?.listedFromEstimated).toBeUndefined();
      expect(entry?.prefixHistory.every((row) => row.listedFrom === "2026-03-12")).toBe(true);
    }
    // The SDN prints the Tron gain truncated; the notice body carries the full address.
    const tron = SANCTIONED_ADDRESS_INDEX.find((row) => row.address === "TFwjPScaJRCbSWVAywE1S1WgaU");
    expect(tron?.listedFromNotice?.documentNumber).toBe("2025-15668");
    expect(SANCTIONED_ADDRESS_INDEX_META.listedFromFromNotice).toBe(15);
    expect(SANCTIONED_ADDRESS_INDEX_META.listedFromEstimated).toBe(0);
    expect(SANCTIONED_ADDRESS_INDEX_META.listedFromRule).toMatch(/notice body/);
    // A new-entity designation keeps its snapshot first-seen and is not notice-dated by this join.
    const amnokgang = SANCTIONED_ADDRESS_INDEX.find(
      (row) => row.address === "0x0330070fd38ec3bb94f58fa55d40368271e9e54a",
    );
    expect(amnokgang).toMatchObject({ listedFrom: "2026-12-26", listedUntil: null });
    expect(amnokgang?.listedFromNotice).toBeUndefined();
    expect(amnokgang?.listedFromEstimated).toBeUndefined();
  });

  it("states the snapshot URL, date, hash and the 13 removed in the generated header", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const source = readFileSync(
      join(import.meta.dirname, "..", "src", "sanctioned-address-index.ts"),
      "utf8",
    );
    expect(source).toContain("Baseline (#2122): the Wayback OFAC SDN snapshot requested for 2024-01-01");
    expect(source).toContain("https://web.archive.org/web/20240101000000id_/");
    expect(source).toContain("served capture 2024-01-17T17:59:59Z");
    expect(source).toContain(
      "sha256 e5b772eca7f7ed6a1dd5d1edc7e27faa6de84e3522f720b603cb207ae4acc070",
    );
    expect(source).toContain("257 addresses / 265 clauses");
    expect(source).toContain("removed rows kept in the index: 13");
    expect(source).toContain("with notice 12, without notice 1");
    expect(source).toContain("LISTED FROM (#2136)");
    expect(source).toContain("Counts in this build: 15 from a notice, 0");
    expect(source).toContain("listedFromEstimated");
  });
});
