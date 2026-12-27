import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GET } from "@/app/lists.json/route";
import { listsPayload } from "@/lib/lists-api";
import { acceptsListsJson, wantsListsJson } from "@/lib/lists-negotiation";
import { listedFromCoverageSentence } from "@/lib/sanctioned-address-coverage";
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

    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("Removed from the OFAC SDN");
    expect(page).toContain("listed on the OFAC SDN until");
    expect(page).toContain("not listed as of");
    expect(page).toContain("listed until, not listed as of");
    expect(page).toContain("no notice found — first seen absent");
  });

  it("carries the per-address notice/snapshot source and the 212/514 coverage (#2143)", () => {
    const coverage = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../../docs/state/sanctions/notice-address-coverage.json"), "utf8"),
    );
    const payload = listsPayload().sanctionedAddresses;
    expect(payload.coverage.readDate).toBe(coverage.readDate);
    expect(payload.coverage.covered).toEqual({
      singular: coverage.covered.singular,
      pluralNew: coverage.covered.pluralNew,
      total: coverage.covered.total,
      of: coverage.covered.of,
      percent: Math.round((coverage.covered.total / coverage.covered.of) * 1000) / 10,
    });
    expect(payload.coverage.uncovered).toBe(coverage.uncovered);
    // Pinned against the committed scan: 212 of 514 (41.2%) notice-dated; 302 snapshot first-seen.
    expect(payload.coverage.covered.total).toBe(212);
    expect(payload.coverage.covered.of).toBe(514);
    expect(payload.coverage.covered.percent.toFixed(1)).toBe("41.2");
    expect(payload.coverage.uncovered).toBe(302);

    const sdn = payload.entries.filter((entry) => entry.list === "ofac-sdn");
    expect(sdn).toHaveLength(514);
    expect(sdn.filter((entry) => entry.listedFromSource === "notice")).toHaveLength(coverage.covered.total);
    expect(sdn.filter((entry) => entry.listedFromSource === "snapshot")).toHaveLength(coverage.uncovered);
    // The 514 OFAC SDN rows are the whole notice-join coverage; EU/UK rows are outside it.
    expect(payload.entries.filter((entry) => entry.listedFromSource === "notice")).toHaveLength(coverage.covered.total);
    expect(payload.entries.filter((entry) => entry.listedFromSource === "snapshot")).toHaveLength(coverage.uncovered);
    const euOnly = payload.entries.find(
      (entry) => entry.address === "0x002471b8a185f9980708d0eaec5b289714f56f8d",
    );
    expect(euOnly).toMatchObject({
      list: "eu-fsf-consolidated",
      listedFromSource: null,
      listedFromNotice: null,
      listedFromEstimated: false,
    });

    const notice = sdn.find((entry) => entry.address === "0x038989cbb1710c72b9920dc4fa529158f463e72c");
    expect(notice).toMatchObject({
      listedFromSource: "notice",
      listedFromEstimated: false,
      listedFromNotice: {
        documentNumber: "2026-10518",
        actionDate: "2026-05-20",
        publicationDate: "2026-05-27",
      },
    });
    const snapshot = sdn.find((entry) => entry.address === "0x0330070fd38ec3bb94f58fa55d40368271e9e54a");
    expect(snapshot).toMatchObject({
      listedFromSource: "snapshot",
      listedFromEstimated: true,
      listedFromNotice: null,
      listedFrom: "2026-12-26",
    });

    // Every OFAC SDN entry agrees with its coverage record: notice rows carry the notice, snapshot rows none.
    for (const match of coverage.matches) {
      const row = sdn.find((entry) => entry.address === match.address);
      expect(row?.listedFromSource, match.address).toBe("notice");
      expect(row?.listedFromEstimated, match.address).toBe(false);
      expect(row?.listedFromNotice, match.address).toEqual({
        documentNumber: match.documentNumber,
        actionDate: match.actionDate,
        publicationDate: match.publicationDate,
      });
    }
    for (const fallback of coverage.snapshotFallbacks) {
      const row = sdn.find((entry) => entry.address === fallback.address);
      expect(row?.listedFromSource, fallback.address).toBe("snapshot");
      expect(row?.listedFromEstimated, fallback.address).toBe(true);
      expect(row?.listedFromNotice, fallback.address).toBeNull();
    }

    // The sentence is derived from the generated coverage metadata (no hand-typed count) and the page prints it.
    expect(listedFromCoverageSentence()).toBe(
      "212 of 514 addresses notice-dated (41.2%); 302 snapshot first-seen (estimated)",
    );
    const page = readFileSync(join(import.meta.dirname, "../src/app/lists/page.tsx"), "utf8");
    expect(page).toContain("listedFromCoverageSentence");
    expect(page).toContain("notice-dated");
    expect(page).toContain("snapshot first-seen (estimated)");
    expect(page).toContain("sanctionedAddressNoticeCoverage");
    expect(page).toContain("listedFromEstimated: true");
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
