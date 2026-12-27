import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_NOTICE_COVERAGE,
  SANCTIONED_ADDRESS_NOTICE_COVERAGE_META,
  sanctionedAddressNoticeCoverage,
  screenSanctionedAddress,
} from "../src/index.js";

/**
 * #2143: the address screen carries where each listed-from date comes from (notice or snapshot) and exposes the
 * measured Federal Register notice coverage: 212 of 514 present OFAC SDN addresses notice-dated (41.2%); 302
 * snapshot first-seen (estimated). The committed coverage JSON is the authority and is read here directly.
 */
const COVERAGE = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "..", "..", "docs", "state", "sanctions", "notice-address-coverage.json"),
    "utf8",
  ),
);

const NOTICE_ADDRESS = "0x038989cbb1710c72b9920dc4fa529158f463e72c"; // 2026-10518, action 2026-05-20
const PLURAL_NOTICE_ADDRESS = "0x098b716b8aaf21512996dc57eb0615e2383e2f96"; // 2022-08323, action 2022-04-14
const SNAPSHOT_ADDRESS = "0x0330070fd38ec3bb94f58fa55d40368271e9e54a";
const EU_ONLY_ADDRESS = "0x002471b8a185f9980708d0eaec5b289714f56f8d";
const REMOVED_ADDRESS = "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc";

describe("address listing-date source coverage (#2143)", () => {
  it("pins the measured 212 of 514 (41.2%) notice-dated and 302 snapshot first-seen against the coverage JSON", () => {
    const { covered, uncovered } = COVERAGE;
    expect(covered.total).toBe(212);
    expect(covered.singular).toBe(127);
    expect(covered.pluralNew).toBe(85);
    expect(covered.of).toBe(514);
    expect(uncovered).toBe(302);

    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.readDate).toBe(COVERAGE.readDate);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.singular).toBe(covered.singular);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.pluralNew).toBe(covered.pluralNew);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.total).toBe(covered.total);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.of).toBe(covered.of);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.uncovered).toBe(uncovered);
    // Percent is derived, never hand-typed: 212 / 514 = 41.2%.
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.percent).toBe(
      Math.round((covered.total / covered.of) * 1000) / 10,
    );
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE_META.covered.percent.toFixed(1)).toBe("41.2");

    // The generated records are exactly the 514 OFAC SDN addresses the coverage JSON names.
    const jsonAddresses = [...COVERAGE.matches, ...COVERAGE.snapshotFallbacks].map((row) => row.address).sort();
    const recordAddresses = SANCTIONED_ADDRESS_NOTICE_COVERAGE.map((row) => row.address).sort();
    expect(recordAddresses).toEqual(jsonAddresses);
    expect(recordAddresses).toHaveLength(covered.of);
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE.filter((row) => row.listedFromSource === "notice")).toHaveLength(
      covered.total,
    );
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE.filter((row) => row.listedFromSource === "snapshot")).toHaveLength(
      uncovered,
    );
    expect(SANCTIONED_ADDRESS_NOTICE_COVERAGE.every((row) => row.listedFromEstimated === (row.listedFromSource === "snapshot"))).toBe(true);

    // Every present OFAC SDN row in the index is one of the 514 covered records.
    const presentSdn = SANCTIONED_ADDRESS_INDEX.filter(
      (entry) => entry.list === "ofac-sdn" && entry.listedUntil === null,
    );
    expect(presentSdn).toHaveLength(covered.of);
    expect(new Set(presentSdn.map((entry) => entry.address))).toEqual(new Set(recordAddresses));
  });

  it("answers a notice-dated address with the document number and action date, not an estimate", () => {
    const answer = screenSanctionedAddress(NOTICE_ADDRESS);
    expect(answer.state).toBe("listed");
    expect(answer.listedFromSource).toBe("notice");
    expect(answer.listedFromEstimated).toBe(false);
    expect(answer.listedFromNotice).toEqual({
      documentNumber: "2026-10518",
      actionDate: "2026-05-20",
      publicationDate: "2026-05-27",
    });

    // A plural-title notice is carried the same way.
    const plural = screenSanctionedAddress(PLURAL_NOTICE_ADDRESS);
    expect(plural.listedFromSource).toBe("notice");
    expect(plural.listedFromEstimated).toBe(false);
    expect(plural.listedFromNotice).toEqual({
      documentNumber: "2022-08323",
      actionDate: "2022-04-14",
      publicationDate: "2022-04-19",
    });
  });

  it("answers a snapshot first-seen address with the estimated flag and no invented notice date", () => {
    const answer = screenSanctionedAddress(SNAPSHOT_ADDRESS);
    expect(answer.state).toBe("listed");
    expect(answer.listedFromSource).toBe("snapshot");
    expect(answer.listedFromEstimated).toBe(true);
    expect(answer.listedFromNotice).toBeNull();
    const record = sanctionedAddressNoticeCoverage(SNAPSHOT_ADDRESS);
    expect(record).toMatchObject({
      listedFromSource: "snapshot",
      listedFromEstimated: true,
      listedFrom: "2026-12-26",
      listedFromNotice: null,
    });

    // EU-only rows are outside the 514 OFAC SDN scan: no source is assigned and no OFAC notice is borrowed.
    const eu = screenSanctionedAddress(EU_ONLY_ADDRESS);
    expect(eu.state).toBe("listed");
    expect(eu.listedFromSource).toBeNull();
    expect(eu.listedFromEstimated).toBe(false);
    expect(eu.listedFromNotice).toBeNull();
    expect(sanctionedAddressNoticeCoverage(EU_ONLY_ADDRESS)).toBeNull();
  });

  it("leaves removed and unknown answers outside the present-address coverage, with no invented source", () => {
    const removed = screenSanctionedAddress(REMOVED_ADDRESS);
    expect(removed.state).toBe("listed_until");
    expect(removed.listedFromSource).toBeNull();
    expect(removed.listedFromNotice).toBeNull();
    expect(removed.listedFromEstimated).toBe(false);

    const unknown = screenSanctionedAddress("0xdead00000000000000000000000000000000beef");
    expect(unknown.state).toBe("not_listed");
    expect(unknown.listedFromSource).toBeNull();
    expect(unknown.listedFromNotice).toBeNull();
    expect(unknown.listedFromEstimated).toBe(false);
    expect(sanctionedAddressNoticeCoverage("0xdead00000000000000000000000000000000beef")).toBeNull();
  });
});
