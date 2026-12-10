import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AccessBarriersPage from "@/app/access-barriers/page";
import { MarketTable } from "@/components/board-site/MarketSections";
import { NO_APPROVAL_SENTENCE, ROWS } from "@/lib/access-barriers";
import type { MarketView } from "@/lib/board-model";
import {
  LICENCES,
  assertMarketLicences,
  gapsForLicence,
  licenceCensus,
  licenceForBarrier,
  licenceForHost,
  licenceRecords,
  type LicenceRecord,
} from "@/lib/market-licence";

/**
 * #973 — the licence/approval column and the cannot-serve markers.
 *
 * The test does not check that the column "looks right". It checks the four rules the row exists for:
 *  - every rendered market row carries a value from the fixed vocabulary;
 *  - every `none` is backed by a quoted sentence showing no approval is needed;
 *  - a `not resellable` or `contract only` row carries its marker in words;
 *  - a row with no barrier entry is `not read`, never `none`.
 *
 * The negative proof is the point of the file: marking a `not resellable` row as servable must throw.
 */

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const recordById = (id: string): LicenceRecord => {
  const found = licenceRecords().find((record) => record.id === id);
  if (!found) throw new Error(`test fixture: no licence record ${id}`);
  return clone(found);
};

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ");
}

function renderedAccessRows(html: string): { id: string; html: string }[] {
  return [...html.matchAll(/<tr data-barrier-row="([^"]+)"[\s\S]*?<\/tr>/g)].map((match) => ({
    id: match[1],
    html: match[0],
  }));
}

function renderedMarketRows(html: string): { host: string; html: string }[] {
  return [...html.matchAll(/<td[^>]*data-licence-cell="([^"]+)"[\s\S]*?<\/td>/g)].map((match) => ({
    host: match[1],
    html: match[0],
  }));
}

/** A four-row market view: one unmatched host and the three licence states the column must render. */
const MARKET = {
  now: Date.parse("2026-12-10T00:00:00Z"),
  source: {
    source: "x402 Observatory",
    capturedOn: "2026-12-01",
    generatedAt: "2026-11-30T22:00:37.633Z",
    windowDays: 7,
    definition: "test fixture",
  },
  summary: {
    marketSellers: 4,
    ranked: 4,
    withKnownPayee: 0,
    withoutPayee: 4,
    indexSettlements7d: 0,
    indexAttributed7d: 0,
    indexDropped7d: 0,
    truncated: false,
    settledLastHour: 0,
    hot: [],
  },
  rows: [
    {
      rank: 1,
      host: "ax1-new.vercel.app",
      name: "AX1 Console",
      settlements7d: 1314138,
      payers7d: 3202,
      income7dUsd: 24831.12,
      networks: ["eip155:8453"],
      base: true,
      checkedAt: "2026-11-20T07:16:52.728Z",
      provenance: ["observatory"],
      payees: [],
      indexed: null,
    },
    {
      rank: 2,
      host: "gleif.org",
      name: "GLEIF",
      settlements7d: 0,
      payers7d: 0,
      income7dUsd: 0,
      networks: [],
      base: false,
      checkedAt: null,
      provenance: [],
      payees: [],
      indexed: null,
    },
    {
      rank: 3,
      host: "pacer.uscourts.gov",
      name: "PACER",
      settlements7d: 0,
      payers7d: 0,
      income7dUsd: 0,
      networks: [],
      base: false,
      checkedAt: null,
      provenance: [],
      payees: [],
      indexed: null,
    },
    {
      rank: 4,
      host: "courtlistener.com",
      name: "CourtListener",
      settlements7d: 0,
      payers7d: 0,
      income7dUsd: 0,
      networks: [],
      base: false,
      checkedAt: null,
      provenance: [],
      payees: [],
      indexed: null,
    },
  ],
} as unknown as MarketView;

describe("the licence vocabulary", () => {
  it("gives every committed barrier row exactly one value from the six", () => {
    const records = licenceRecords();
    expect(records.length).toBe(ROWS.length);
    for (const record of records) {
      expect(LICENCES, `${record.id} value`).toContain(record.value);
      expect(() => assertMarketLicences([record]), record.id).not.toThrow();
    }
  });

  it("counts 2 none, 1 registration, 1 paid plan, 1 contract only, 2 not resellable, 0 not read", () => {
    const counts = Object.fromEntries(licenceCensus(licenceRecords()).map((entry) => [entry.value, entry.rows]));
    expect(counts).toEqual({
      none: 2,
      registration: 1,
      "paid plan": 1,
      "contract only": 1,
      "not resellable": 2,
      "not read": 0,
    });
  });

  it("marks exactly the three rows we cannot serve, in words", () => {
    const blocked = licenceRecords().filter((record) => record.blocked);
    expect(blocked.map((record) => record.id).sort()).toEqual([
      "courtlistener-commercial-court-documents",
      "docket-alarm-court-documents",
      "pacer-court-documents",
    ]);
    const court = recordById("courtlistener-commercial-court-documents");
    expect(court.value).toBe("contract only");
    expect(court.marker).toBe("cannot serve — contract required");
    for (const id of ["pacer-court-documents", "docket-alarm-court-documents"]) {
      expect(recordById(id).value).toBe("not resellable");
      expect(recordById(id).marker).toBe("cannot serve — resale blocked");
    }
  });

  it("backs every none with a quoted sentence, and refuses a none without one", () => {
    for (const record of licenceRecords().filter((entry) => entry.value === "none")) {
      expect(record.source, `${record.id} has no source`).not.toBeNull();
      expect(NO_APPROVAL_SENTENCE.test(record.source!.quote), `${record.id} quote`).toBe(true);
      expect(record.source!.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const broken: LicenceRecord = {
      ...recordById("gleif-legal-entity"),
      source: { ...recordById("gleif-legal-entity").source!, quote: "£225 per month" },
    };
    expect(gapsForLicence(broken).join(" ")).toContain("does not show that no approval is needed");
    expect(() => assertMarketLicences([broken])).toThrow(/none: the quoted sentence/);
  });
});

describe("the join and the not-read fallback", () => {
  it("joins a host to its barrier row, and never guesses", () => {
    expect(licenceForHost("gleif.org").value).toBe("none");
    expect(licenceForHost("www.gleif.org").value).toBe("none");
    expect(licenceForHost("pacer.uscourts.gov").value).toBe("not resellable");
    expect(licenceForHost("courtlistener.com").value).toBe("contract only");
  });

  it("returns not read for a host with no barrier entry, never none", () => {
    const record = licenceForHost("ax1-new.vercel.app");
    expect(record.value).toBe("not read");
    expect(record.source).toBeNull();
    expect(record.blocked).toBe(false);
    expect(record.marker).toBeNull();
    expect(record.basis).toContain("not read");
    expect(() => assertMarketLicences([record])).not.toThrow();
  });
});

describe("the rendered market table on /board-site", () => {
  const html = renderToStaticMarkup(createElement(MarketTable, { market: MARKET }));
  const rows = renderedMarketRows(html);

  it("renders the licence column head", () => {
    expect(html).toContain("Licence / approval");
  });

  it("gives every rendered market row a vocabulary value — no row renders without one", () => {
    expect(rows.length).toBe(4);
    for (const row of rows) {
      const match = row.html.match(/data-licence="([^"]+)"/);
      expect(match, `${row.host} has no data-licence`).not.toBeNull();
      expect(LICENCES, `${row.host} value ${match?.[1]}`).toContain(match?.[1]);
    }
  });

  it("renders the unmatched as not read, never none", () => {
    const ax1 = rows.find((row) => row.host === "ax1-new.vercel.app");
    expect(ax1?.html).toContain('data-licence="not read"');
    expect(ax1?.html).not.toContain('data-licence="none"');
    expect(textOf(ax1!.html)).toContain("not read");
  });

  it("marks the blocked rows in words", () => {
    const pacer = rows.find((row) => row.host === "pacer.uscourts.gov");
    const court = rows.find((row) => row.host === "courtlistener.com");
    expect(textOf(pacer!.html)).toContain("cannot serve — resale blocked");
    expect(textOf(court!.html)).toContain("cannot serve — contract required");
  });
});

describe("the rendered barrier table on /access-barriers", () => {
  const html = renderToStaticMarkup(createElement(AccessBarriersPage));
  const rows = renderedAccessRows(html);

  it("gives every rendered row a licence value and its source/date", () => {
    expect(rows.length).toBe(ROWS.length);
    for (const row of rows) {
      const match = row.html.match(/data-licence="([^"]+)"/);
      expect(match, `${row.id} has no licence value`).not.toBeNull();
      expect(LICENCES, `${row.id} value ${match?.[1]}`).toContain(match?.[1]);
      const value = match![1];
      if (value !== "not read") {
        expect(row.html, `${row.id} has no source link`).toMatch(/lp-licence-source/);
        expect(row.html, `${row.id} has no read date`).toMatch(/read \d{4}-\d{2}-\d{2}/);
      }
    }
  });

  it("marks every blocked row with its text marker", () => {
    const blocked = rows.filter((row) => /data-licence-blocked="true"/.test(row.html));
    expect(blocked.length).toBe(3);
    for (const row of blocked) {
      const text = textOf(row.html);
      expect(text, `${row.id} marker`).toMatch(/cannot serve — (resale blocked|contract required)/);
    }
    expect(textOf(rows.find((row) => row.id === "pacer-court-documents")!.html)).toContain(
      "cannot serve — resale blocked",
    );
    expect(textOf(rows.find((row) => row.id === "courtlistener-commercial-court-documents")!.html)).toContain(
      "cannot serve — contract required",
    );
  });
});

describe("the negative proof this row exists for", () => {
  it("fails when a not-resellable row is rendered as servable", () => {
    const pacer = recordById("pacer-court-documents");
    expect(pacer.value).toBe("not resellable");
    const servable: LicenceRecord = { ...pacer, blocked: false, marker: null };
    expect(gapsForLicence(servable).join(" ")).toContain("not resellable: rendered as servable");
    expect(() => assertMarketLicences([servable])).toThrow(/rendered as servable/);
  });

  it("fails when a contract-only row loses its contract marker", () => {
    const court = recordById("courtlistener-commercial-court-documents");
    const servable: LicenceRecord = { ...court, blocked: false, marker: null };
    expect(() => assertMarketLicences([servable])).toThrow(/contract only: rendered as servable/);
  });

  it("fails when a row with no barrier entry claims none", () => {
    const unknown = licenceForHost("no-such-host.example");
    expect(unknown.value).toBe("not read");
    const guessed: LicenceRecord = { ...unknown, value: "none", source: null, blocked: false, marker: null };
    expect(gapsForLicence(guessed).join(" ")).toContain("a row with no barrier entry cannot claim a licence value");
    expect(() => assertMarketLicences([guessed])).toThrow(/no barrier entry cannot claim/);
  });
});
