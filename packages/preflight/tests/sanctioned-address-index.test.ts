import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  SANCTIONED_ADDRESSES,
  SANCTIONED_ADDRESS_INDEX,
  SANCTIONED_ADDRESS_INDEX_META,
  matchSanctionedAddress,
  normaliseListedAddress,
} from "../src/index.js";

const EU_ETH = "0x002471b8a185f9980708d0eaec5b289714f56f8d";
const EU_BTC = "bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml";
const EU_TRON = "TNZxGWCwvsHr6JxQxzoeDXV597Yf7Zb7nV";
const EU_TRON_SPACED = "TNZxGWCwvsHr6JxQxzoeDXV5 97Yf7Zb7nV";
const UK_ETH = "0x7ff9cfad3877f21d41da833e2f775db0569ee3d9";
const UK_BTC = "3Lpoy53K625zVeE47ZasiG5jGkAxJ27kh1";

// Present rows only: the index also keeps removed rows (listedUntil !== null) for the third screen state (#2122).
const entries = (list: string) =>
  SANCTIONED_ADDRESS_INDEX.filter((entry) => entry.list === list && entry.listedUntil === null);

describe("EU / UK / UN addresses on the multi-list screen (#2107)", () => {
  it("returns the EU addresses, including the Garantex ETH and BTC ones that are not in the SDN", () => {
    expect(entries("eu-fsf-consolidated")).toHaveLength(9);
    expect(new Set(entries("eu-fsf-consolidated").map((entry) => entry.entity))).toEqual(
      new Set(["Garantex", "Grinex"]),
    );
    expect(matchSanctionedAddress(EU_ETH)).toEqual([
      expect.objectContaining({ list: "eu-fsf-consolidated", entity: "Garantex", chains: ["ETH"] }),
    ]);
    expect(matchSanctionedAddress(EU_BTC)).toEqual([
      expect.objectContaining({ list: "eu-fsf-consolidated", entity: "Garantex", chains: ["BTC"] }),
    ]);
    expect(matchSanctionedAddress(EU_ETH).some((entry) => entry.list === "ofac-sdn")).toBe(false);
  });

  it("joins the Tron address the EU prints with whitespace before matching", () => {
    expect(normaliseListedAddress(EU_TRON_SPACED)).toBe(EU_TRON);
    expect(normaliseListedAddress(EU_TRON)).toBe(EU_TRON);
    const matched = matchSanctionedAddress(EU_TRON_SPACED);
    expect(matched.map((entry) => entry.list).sort()).toEqual(["eu-fsf-consolidated", "ofac-sdn"]);
    const eu = matched.find((entry) => entry.list === "eu-fsf-consolidated");
    expect(eu).toMatchObject({ address: EU_TRON, entity: "Grinex", chains: ["TRX"], duplicateOfSdn: true });
  });

  it("counts 6 of the 9 EU addresses as EU-only and 3 as already in the SDN", () => {
    const eu = entries("eu-fsf-consolidated");
    expect(eu.filter((entry) => entry.duplicateOfSdn === false)).toHaveLength(6);
    expect(eu.filter((entry) => entry.duplicateOfSdn)).toHaveLength(3);
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["eu-fsf-consolidated"]).toMatchObject({
      addresses: 9,
      entities: ["Garantex", "Grinex"],
      newVsSdn: 6,
      duplicatesOfSdn: 3,
    });
  });

  it("flags all 3 UK addresses as duplicates of the SDN (0 new)", () => {
    const uk = entries("uk-sanctions-list");
    expect(uk).toHaveLength(3);
    expect(uk.every((entry) => entry.duplicateOfSdn)).toBe(true);
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["uk-sanctions-list"]).toMatchObject({
      addresses: 3,
      newVsSdn: 0,
      duplicatesOfSdn: 3,
    });
    // Matching the UK ETH address returns the SDN entry too; the UK entry itself is labelled UK, not OFAC.
    const matched = matchSanctionedAddress(UK_ETH);
    expect(matched.map((entry) => entry.list)).toEqual(["ofac-sdn", "uk-sanctions-list"]);
    expect(matched.find((entry) => entry.list === "uk-sanctions-list")?.licence).toBe("OGL — unverified");
    expect(matchSanctionedAddress(UK_BTC).some((entry) => entry.list === "uk-sanctions-list")).toBe(true);
  });

  it("records that the UN list contributes 0 addresses", () => {
    expect(SANCTIONED_ADDRESS_INDEX_META.un.addresses).toBe(0);
    expect(SANCTIONED_ADDRESS_INDEX_META.un.note).toMatch(/surname|Wallet Sidi/i);
    expect(SANCTIONED_ADDRESS_INDEX_META.totals.unAddresses).toBe(0);
  });

  it("labels each entry with its list and unverified EU/UK licence", () => {
    for (const entry of entries("eu-fsf-consolidated")) {
      expect(entry.licence).toBe("EU reuse terms — unverified");
    }
    for (const entry of entries("uk-sanctions-list")) expect(entry.licence).toBe("OGL — unverified");
    for (const entry of entries("ofac-sdn")) expect(entry.licence).toBe("public domain (US gov)");
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["eu-fsf-consolidated"].screenLabel).toBe(
      "EU FSF · EU reuse terms unverified",
    );
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["uk-sanctions-list"].screenLabel).toBe(
      "UK · OGL likely, unverified",
    );
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["ofac-sdn"].screenLabel).toBe("OFAC SDN · public domain");
    expect(SANCTIONED_ADDRESS_INDEX_META.licenceNote).toMatch(/UNVERIFIED/i);
  });

  it("keeps the existing SANCTIONED_ADDRESSES EVM-only set separate", () => {
    // The generated OFAC index carries 521 clauses / 514 distinct addresses across chains. The enforced
    // set is the EVM-only set, and none of the EU BTC/TRON addresses may be added to it.
    expect(SANCTIONED_ADDRESS_INDEX_META.lists["ofac-sdn"]).toMatchObject({
      clauses: 521,
      addresses: 514,
      entries: 114,
    });
    expect(entries("ofac-sdn")).toHaveLength(514);
    for (const address of SANCTIONED_ADDRESSES) expect(address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(SANCTIONED_ADDRESSES.has(EU_ETH)).toBe(false);
    expect(SANCTIONED_ADDRESSES.has(EU_BTC)).toBe(false);
    expect(SANCTIONED_ADDRESSES.has(EU_TRON)).toBe(false);
  });

  it("states the sources, dates, licences and the verified 9 / 6 in the generated header", () => {
    const source = readFileSync(
      join(import.meta.dirname, "..", "src", "sanctioned-address-index.ts"),
      "utf8",
    );
    expect(source).toContain("https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content");
    expect(source).toContain("https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv");
    expect(source).toContain("generationDate 2026-12-16");
    expect(source).toContain("list date 2026-12-23");
    expect(source).toContain("read 2026-12-27");
    expect(source).toContain("EU reuse terms — unverified");
    expect(source).toContain("6 of 9 EU-only");
    expect(source).toContain("R951 claimed 10 EU addresses");
  });
});
