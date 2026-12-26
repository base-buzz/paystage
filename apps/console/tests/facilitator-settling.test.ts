import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { FacilitatorSettlingPanel } from "@/components/FacilitatorSettlingPanel";
import DISCLOSURE from "@/lib/facilitator-disclosure.json";
import ATTRIBUTION from "@/lib/facilitator-attribution.generated.json";
import {
  CDP_FEE_PAYER_SENTENCE,
  NO_OBSERVED_SETTLEMENT,
  SETTLING_LABELS,
  attributionCapture,
  committedSettlingAddresses,
  facilitatorSettlingRows,
  settlingCounts,
  settlerActivity,
  settlerActivityFor,
  settlingProblems,
  type FacilitatorSettlingRow,
} from "@/lib/facilitator-settling";

/**
 * #961 — the settling-address guard.
 *
 * Renders the board section, parses every row by its `data-` attributes, and fails when:
 *  - a facilitator row has no label;
 *  - an `observed` row names an address absent from the committed attribution artefact;
 *  - an `unattributed` row renders any address at all (the sentence must be
 *    `unattributed — no settlement observed` instead).
 *
 * The negative fixtures at the bottom prove the guard catches each defect, so a future edit that
 * drops a label or accepts a guessed address fails here rather than on the deployed board.
 */

const SRC = new URL("../src/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

interface RenderedRow {
  facilitator: string;
  label: string;
  body: string;
}

function renderedRows(markup: string): RenderedRow[] {
  const rows: RenderedRow[] = [];
  for (const match of markup.matchAll(/<tr\b[^>]*data-facilitator="([^"]+)"[^>]*>([\s\S]*?)<\/tr>/g)) {
    const tag = match[0].slice(0, match[0].indexOf(">"));
    const label = /data-settling-label="([^"]*)"/.exec(tag)?.[1] ?? "";
    /* An attribute absent from the markup is different from an empty one: both are a missing label here. */
    rows.push({ facilitator: match[1], label, body: match[2] });
  }
  return rows;
}

function addressValues(body: string): string[] {
  return [...body.matchAll(/data-settling-address="([^"]+)"/g)].map((match) => match[1].toLowerCase());
}

const COMMITTED = committedSettlingAddresses();
const CAPTURE = attributionCapture();

describe("the board renders a labelled settling address for every facilitator (#961)", () => {
  const markup = renderToStaticMarkup(createElement(FacilitatorSettlingPanel));
  const rows = renderedRows(markup);

  it("renders one row per facilitator in the committed disclosure artefact", () => {
    expect(rows).toHaveLength(DISCLOSURE.rows.length);
    expect(rows.map((row) => row.facilitator).sort()).toEqual(DISCLOSURE.rows.map((row) => row.name).sort());
  });

  it("labels every row, and only with a label from the shared module", () => {
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.label, `${row.facilitator} has no settling label`).not.toBe("");
      expect([SETTLING_LABELS.observed, SETTLING_LABELS.unattributed]).toContain(row.label);
    }
  });

  it("prints only committed addresses on observed rows", () => {
    const observed = rows.filter((row) => row.label === SETTLING_LABELS.observed);
    expect(observed.length).toBeGreaterThan(0);
    for (const row of observed) {
      const addresses = addressValues(row.body);
      expect(addresses.length, `${row.facilitator} is observed but renders no address`).toBeGreaterThan(0);
      for (const address of addresses) {
        expect(COMMITTED.has(address), `${row.facilitator} renders ${address}, absent from the source artefact`).toBe(true);
      }
    }
  });

  it("prints no address at all on an unattributed row, only the exact sentence", () => {
    const unattributed = rows.filter((row) => row.label === SETTLING_LABELS.unattributed);
    expect(unattributed.length).toBeGreaterThan(0);
    for (const row of unattributed) {
      expect(addressValues(row.body), `${row.facilitator} is unattributed but renders an address`).toEqual([]);
      expect(row.body).toContain(NO_OBSERVED_SETTLEMENT);
      /* No bare 20-byte hex anywhere in the row, including prose: an unattributed row cannot smuggle one in. */
      expect(row.body.toLowerCase()).not.toMatch(/0x[0-9a-f]{40}/);
    }
  });

  it("matches the committed counts: 3 observed, 3 unattributed of 6", () => {
    const counts = settlingCounts(facilitatorSettlingRows());
    expect(counts).toEqual({ observed: 3, unattributed: 3, total: 6 });
    expect(rows.filter((row) => row.label === SETTLING_LABELS.observed)).toHaveLength(counts.observed);
    expect(rows.filter((row) => row.label === SETTLING_LABELS.unattributed)).toHaveLength(counts.unattributed);
  });

  it("names the capture and its window so the label can be re-checked", () => {
    expect(CAPTURE.path).toBe("apps/console/src/lib/facilitator-attribution.generated.json");
    expect(CAPTURE.readOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(CAPTURE.from).toBeTruthy();
    expect(CAPTURE.to).toBeTruthy();
    expect(CAPTURE.mapPath).toBe("data/exclusions/facilitator-addresses.json");
    expect(markup).toContain(CAPTURE.readOn);
  });
});

describe("the map names which settler addresses still send (#1777)", () => {
  it("marks 20 of Coinbase's 40 measured sending and keeps the other 20 on the map", () => {
    const rows = settlerActivity();
    const coinbase = rows.find((row) => row.operator === "Coinbase")!;
    expect(coinbase.live).toBe(20);
    expect(coinbase.idle).toBe(20);
    expect(coinbase.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    /* The idle half is a superset member, not a deletion: every mapped address still resolves. */
    const idle = ATTRIBUTION.facilitatorMap.entries.filter((entry) => settlerActivityFor(entry.address) === "idle");
    expect(idle).toHaveLength(20);
    for (const entry of idle) expect(committedSettlingAddresses().has(entry.address.toLowerCase())).toBe(true);
  });

  it("renders the fee as the seller's cost and the live subset beside the addresses", () => {
    /* React escapes an apostrophe in static markup; compare the text, not the entity. */
    const markup = renderToStaticMarkup(createElement(FacilitatorSettlingPanel)).replaceAll("&#x27;", "'");
    expect(markup).toContain(CDP_FEE_PAYER_SENTENCE);
    expect(markup).toContain("never added to the route price");
    expect(markup).toMatch(/Coinbase: 20 of 40 measured sending, 20 idle/);
    expect(markup).toContain('data-settler-activity-state="idle"');
    expect(markup).toContain('data-settler-activity-state="live"');
  });
});

describe("the guard fails on a stripped label or a guessed address (#961)", () => {
  const base = facilitatorSettlingRows();
  const observed = base.find((row) => row.label === SETTLING_LABELS.observed)!;
  const unattributed = base.find((row) => row.label === SETTLING_LABELS.unattributed)!;

  const clone = (): FacilitatorSettlingRow[] => base.map((row) => ({ ...row, addresses: [...row.addresses] }));

  it("rejects a row whose label was stripped", () => {
    const broken = clone();
    // Simulate a surface that dropped the label attribute/text.
    (broken[0] as { label: string }).label = "";
    expect(settlingProblems(broken).join(" ")).toMatch(/no label/);
  });

  it("rejects an observed row with no address", () => {
    const broken = clone();
    const row = broken.find((entry) => entry.facilitator === observed.facilitator)!;
    row.addresses = [];
    expect(settlingProblems(broken).join(" ")).toMatch(/observed but names no settling address/);
  });

  it("rejects an observed row with an address absent from the committed artefact", () => {
    const broken = clone();
    const row = broken.find((entry) => entry.facilitator === observed.facilitator)!;
    row.addresses = [{ operator: row.facilitator, address: "0xdeaddeaddeaddeaddeaddeaddeaddeaddeaddead", source: "https://example.invalid", readOn: "2026-12-10" }];
    expect(settlingProblems(broken).join(" ")).toMatch(/absent from the committed source artefact/);
  });

  it("rejects an unattributed row that renders any address", () => {
    const broken = clone();
    const row = broken.find((entry) => entry.facilitator === unattributed.facilitator)!;
    row.addresses = [observed.addresses[0]];
    expect(settlingProblems(broken).join(" ")).toMatch(/unattributed but renders an address/);
  });

  it("rejects an unattributed row whose capture recorded settlements", () => {
    const broken = clone();
    const row = broken.find((entry) => entry.facilitator === unattributed.facilitator)!;
    row.evidence = { ...row.evidence, transfers: 1 };
    expect(settlingProblems(broken).join(" ")).toMatch(/unattributed although/);
  });
});

describe("every facilitator surface uses the shared label module (#961)", () => {
  const panel = read("components/FacilitatorSettlingPanel.tsx");
  const disclosure = read("components/FacilitatorDisclosurePanel.tsx");
  const board = read("app/board/page.tsx");
  // #1093 moved the board-site market tab's sections into MarketSections' MarketTabContent.
  const boardSite = read("components/board-site/MarketSections.tsx");

  it("has no second facilitator address table outside the shared module", () => {
    for (const [name, source] of [
      ["FacilitatorSettlingPanel", panel],
      ["FacilitatorDisclosurePanel", disclosure],
    ] as const) {
      expect(source).toMatch(/@\/lib\/facilitator-settling/);
      expect(source).not.toMatch(/"observed"/);
      expect(source).not.toMatch(/"unattributed"/);
    }
  });

  it("renders the section on both board routes", () => {
    expect(board).toMatch(/<FacilitatorSettlingPanel/);
    expect(boardSite).toMatch(/<FacilitatorSettlingPanel/);
  });
});
