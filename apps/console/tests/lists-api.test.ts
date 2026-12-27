import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/lists.json/route";
import { listsPayload } from "@/lib/lists-api";
import { acceptsListsJson, wantsListsJson } from "@/lib/lists-negotiation";
import { LISTS } from "@/lib/lists.generated";

/**
 * `/lists` is both a page and an API (#1173).
 *
 * The JSON endpoint and the page read the same generated manifest, so the test pins the things a developer would rely
 * on: every list is present with its addresses and per-entry provenance, the deduplicated address set equals the count
 * the page prints, and `Accept: application/json` on `/lists` is wired to the JSON route.
 */
describe("/lists JSON", () => {
  it("serves the same manifest the page renders", async () => {
    const response = await GET(new Request("https://402board.com/lists.json"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("vary")).toBe("Accept, Authorization");

    const body = await response.json();
    expect(body.schema).toBe("paystage-deny-lists/v1");
    expect(body.generatedAt).toBe(LISTS.generatedAt);
    expect(body.counts).toEqual(JSON.parse(JSON.stringify(LISTS.coverage)));
    expect(body.lists.map((list: { id: string }) => list.id)).toEqual([
      "ofac",
      "drainers",
      "nonReceivable",
      "circleBlacklist",
    ]);
  });

  it("includes every enforced address once, equal to the published numerator", () => {
    const payload = listsPayload();
    expect(payload.addresses).toHaveLength(LISTS.coverage.numerator);
    expect(new Set(payload.addresses).size).toBe(payload.addresses.length);
    expect(payload.addresses).toEqual([...payload.addresses].sort());
    for (const address of payload.addresses) expect(address).toMatch(/^0x[0-9a-f]{40}$/);

    const perList = Object.fromEntries(payload.lists.map((list) => [list.id, list.entries.length]));
    expect(perList.ofac).toBe(LISTS.ofac.addresses);
    expect(perList.drainers).toBe(LISTS.drainers.addresses);
    expect(perList.nonReceivable).toBe(LISTS.nonReceivable.addresses);
    expect(payload.lists.find((list) => list.id === "circleBlacklist")!.count).toBe(LISTS.circleBlacklist.addresses);
  });

  it("serves the labelled multi-list address screen with the EU-only rows and the UK duplicate trip (#2107)", () => {
    const payload = listsPayload();
    const index = payload.sanctionedAddresses;
    expect(index.schema).toBe("paystage-sanctioned-addresses/v1");
    expect(index.readDate).toBe("2026-12-27");
    expect(index.asOf).toBe("2026-12-27");
    expect(index.lists.map((list) => list.id)).toEqual([
      "ofac-sdn",
      "eu-fsf-consolidated",
      "uk-sanctions-list",
    ]);
    // Present rows stay the 526 current listings; removed rows are carried separately (#2122).
    expect(index.entries).toHaveLength(526);
    expect(index.removed).toHaveLength(13);

    const eu = index.entries.filter((entry) => entry.list === "eu-fsf-consolidated");
    expect(eu).toHaveLength(9);
    expect(eu.filter((entry) => entry.duplicateOfSdn === false)).toHaveLength(6);
    expect(eu.find((entry) => entry.address === "0x002471b8a185f9980708d0eaec5b289714f56f8d")).toMatchObject({
      label: "EU FSF · EU reuse terms unverified",
      entity: "Garantex",
    });
    expect(eu.find((entry) => entry.address === "bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml")).toBeDefined();
    expect(eu.find((entry) => entry.address === "TNZxGWCwvsHr6JxQxzoeDXV597Yf7Zb7nV")).toMatchObject({
      label: "EU FSF · EU reuse terms unverified",
      duplicateOfSdn: true,
    });

    const uk = index.entries.filter((entry) => entry.list === "uk-sanctions-list");
    expect(uk).toHaveLength(3);
    expect(uk.every((entry) => entry.duplicateOfSdn)).toBe(true);
    expect(uk.every((entry) => entry.label === "UK · OGL likely, unverified")).toBe(true);
    expect(index.lists.find((list) => list.id === "uk-sanctions-list")?.newVsSdn).toBe(0);
    expect(index.un.addresses).toBe(0);

    // The existing enforced set stays the OFAC EVM set: these BTC/TRON rows must not leak into it.
    expect(payload.addresses).not.toContain("bc1qwtz3zv95x2flu4w26kgfepf529z50r2sqc5zml");
    expect(payload.addresses).not.toContain("TNZxGWCwvsHr6JxQxzoeDXV597Yf7Zb7nV");

    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("SANCTIONED_ADDRESS_INDEX");
    expect(page).toContain("screenLabel");
    expect(page).toContain("EU and UK lists — separate, labelled, licence unverified");
    expect(page).toContain("The EU reuse terms are unverified");
  });

  it("serves the 13 removed addresses as listed until, not listed as of, and never current (#2122)", () => {
    const index = listsPayload().sanctionedAddresses;
    expect(index.removed).toHaveLength(13);
    expect(index.removed.filter((row) => row.listedUntil === "2024-01-01")).toHaveLength(13);
    expect(index.removed.filter((row) => row.removedAsOf === "2026-12-27")).toHaveLength(13);
    expect(index.removed.filter((row) => row.listedFrom === "2024-01-01")).toHaveLength(13);

    const tornado = index.removed.find((row) => row.address === "0x12d66f87a04a9e220743712ce6d9bb1b5616b8fc");
    expect(tornado).toMatchObject({
      list: "ofac-sdn",
      entity: "TORNADO CASH",
      listedFrom: "2024-01-01",
      listedUntil: "2024-01-01",
      removedAsOf: "2026-12-27",
    });
    expect(tornado?.notice).toMatchObject({
      documentNumber: "2025-05096",
      actionDate: "2025-03-21",
      publicationDate: "2025-03-26",
    });
    const fayzimatov = index.removed.find((row) => row.address === "17a5bpKvEp1j1Trs4qTbcNZrby53JbaS9C");
    expect(fayzimatov).toMatchObject({
      entity: "FAYZIMATOV, Farrukh Furkatovitch",
      listedUntil: "2024-01-01",
      notice: null,
      removedWithoutNotice: true,
    });

    // A removed address is not in the present entries, so no consumer can read it as a current listing.
    expect(index.entries.some((entry) => entry.address === tornado?.address)).toBe(false);
    expect(index.removed.filter((row) => row.entity === "TORNADO CASH")).toHaveLength(12);
    expect(index.removed.filter((row) => row.entity === "FAYZIMATOV, Farrukh Furkatovitch")).toHaveLength(1);

    // #2130: each removed row carries the removal kind, entity role/status and removal date.
    expect(tornado).toMatchObject({
      removalKind: "entity_delisted",
      entityName: "TORNADO CASH",
      entityRole: "entity",
      currentStatus: "delisted",
      currentRecordId: null,
      removalDate: { kind: "action", value: "2025-03-21" },
      currentStatusAsOf: "2026-12-08",
    });
    expect(fayzimatov).toMatchObject({
      removalKind: "removed_no_notice_found",
      entityName: "FAYZIMATOV, Farrukh Furkatovitch",
      entityRole: "individual",
      currentStatus: "not_found",
      currentRecordId: null,
      removalDate: { kind: "first_seen_absent", value: "2026-12-27" },
      currentStatusAsOf: "2026-12-08",
    });
    expect(index.removalKinds).toEqual({
      currentStatusSource: "docs/state/sanctions/index.json",
      currentStatusAsOf: "2026-12-08",
      counts: {
        entity_delisted: 12,
        address_removed_entity_still_listed: 0,
        removed_no_notice_found: 1,
      },
    });

    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("Removed from the OFAC SDN");
    expect(page).toContain("listed on the OFAC SDN until");
    expect(page).toContain("not listed as of");
    expect(page).toContain("listed until, not listed as of");
    expect(page).toContain("no notice found — first seen absent");
    expect(page).toContain("<th>Removal kind</th>");
    expect(page).toContain("<th>Entity status</th>");
    expect(page).toContain("<th>Removal date</th>");
    expect(page).toContain("entity_delisted: \"Entity delisted\"");
    expect(page).toContain("address_removed_entity_still_listed: \"Address removed, entity still listed\"");
    expect(page).toContain("removed_no_notice_found: \"Removed, no notice found\"");
    expect(page).toContain("entry.removalKind");
    expect(page).toContain("entry.currentStatus");
    expect(page).toContain("entry.removalDate");
    expect(page).toContain("sanctionedIndex.removalKinds?.currentStatusAsOf");
  });

  it("reports corrected addresses separately from removed and shows the corrected copy (#2132)", () => {
    const index = listsPayload().sanctionedAddresses;
    // The 2024 baseline predates the ent_num field and LIFSHITS was corrected in 2022, so this build
    // has 0 corrections; corrected is still its own field, never folded into removed.
    expect(index.correctedCount).toBe(0);
    expect(index.corrected).toEqual([]);
    expect(index.removed).toHaveLength(13);
    expect(index.note).toContain("corrected to <new> on <date>");
    expect(index.note).toContain("reported separately from `removed`");

    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("Corrected addresses — corrected to <new> on <date>");
    expect(page).toContain("correctedSanctionedAddresses");
    expect(page).toContain("entry.correctedTo");
    expect(page).toContain("entry.correctedOn");
    // Corrected rows are excluded from the removed table.
    expect(page).toContain("!entry.correctedTo");
  });

  it("exposes the FR notice dates for the GARANTEX and SIM gains and the estimated/source fields (#2136)", () => {
    const index = listsPayload().sanctionedAddresses;
    expect(index.listedFromFromNotice).toBe(15);
    expect(index.listedFromEstimated).toBe(0);
    expect(index.note).toContain("listedFromNotice");
    expect(index.note).toContain("listedFromEstimated");
    const garantex = index.entries.find(
      (entry) => entry.address === "0x57ec89a0c056163a0314e413320f9b3abe761259",
    );
    expect(garantex).toMatchObject({
      listedFrom: "2025-08-14",
      listedFromSource: "fr-notice",
      listedFromNotice: {
        documentNumber: "2025-15668",
        publicationDate: "2025-08-18",
        actionDate: "2025-08-14",
      },
    });
    const tron = index.entries.find((entry) => entry.address === "TFwjPScaJRCbSWVAywE1S1WgaU");
    expect(tron?.listedFromNotice?.documentNumber).toBe("2025-15668");
    const sim = index.entries.find(
      (entry) => entry.address === "0x747afb5c7a7fc34b547cd0fdebf9b91759c5a52b",
    );
    expect(sim).toMatchObject({
      listedFrom: "2026-03-12",
      listedFromSource: "fr-notice",
      listedFromNotice: {
        documentNumber: "2026-05114",
        publicationDate: "2026-03-17",
        actionDate: "2026-03-12",
      },
    });
    // A new-entity designation is not notice-dated by this join and keeps its snapshot first-seen.
    const amnokgang = index.entries.find(
      (entry) => entry.address === "0x0330070fd38ec3bb94f58fa55d40368271e9e54a",
    );
    expect(amnokgang?.listedFrom).toBe("2026-12-26");
    expect(amnokgang?.listedFromNotice).toBeUndefined();
    expect(amnokgang?.listedFromEstimated).toBeUndefined();
  });

  it("carries the per-entry citation and date on the drainer list", () => {
    const drainers = listsPayload().lists.find((list) => list.id === "drainers")!;
    for (const entry of drainers.entries) {
      expect(entry.address).toMatch(/^0x[0-9a-f]{40}$/);
      if (entry.source !== null) {
        expect(entry.source).toMatch(/^https:\/\//);
        expect(entry.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  it("names the zero address as a placeholder that cannot match a payee (#1709)", () => {
    expect(LISTS.coverage.nonMatchingPlaceholders).toEqual(["0x0000000000000000000000000000000000000000"]);
    expect(LISTS.coverage.placeholderNote).toMatch(/unparsed/i);
    expect(LISTS.coverage.placeholderNote).toMatch(/never matches/i);
    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("coverage.placeholderNote");
  });

  it("says what the lists do not mean", () => {
    expect(listsPayload().caveat).toMatch(/Absence from a list means unknown, not cleared/i);
  });
});

describe("/lists content negotiation", () => {
  it("serves JSON for Accept: application/json and keeps HTML for a browser", () => {
    expect(acceptsListsJson("application/json")).toBe(true);
    expect(acceptsListsJson("application/json; charset=utf-8")).toBe(true);
    expect(acceptsListsJson("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")).toBe(false);
    expect(acceptsListsJson("application/json;q=0.9,text/html;q=0.8")).toBe(true);
    expect(acceptsListsJson("text/html;q=1,application/json;q=0.5")).toBe(false);
    expect(acceptsListsJson(null)).toBe(false);
    expect(acceptsListsJson("*/*")).toBe(false);
  });

  it("also accepts ?format=json on GET and HEAD only", () => {
    expect(wantsListsJson({ pathname: "/lists", method: "GET", accept: null, format: "json" })).toBe(true);
    expect(wantsListsJson({ pathname: "/lists", method: "HEAD", accept: "application/json", format: null })).toBe(true);
    expect(wantsListsJson({ pathname: "/lists", method: "POST", accept: "application/json", format: null })).toBe(false);
    expect(wantsListsJson({ pathname: "/directory", method: "GET", accept: "application/json", format: "json" })).toBe(false);
  });

  it("middleware rewrites /lists to the JSON route", () => {
    const source = readFileSync(join(import.meta.dirname, "../src/middleware.ts"), "utf8");
    expect(source).toContain("wantsListsJson");
    expect(source).toContain('url.pathname = "/lists.json"');
  });
});
