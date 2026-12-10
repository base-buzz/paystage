import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import AccessBarriersPage from "@/app/access-barriers/page";
import {
  BARRIERS,
  COST_KINDS,
  READ_ON,
  ROWS,
  UNKNOWN_COST,
  UNREAD,
  assertAccessBarriers,
  barrierCensus,
  gapsFor,
  gapsForUnread,
  groupedRows,
  readDates,
  type BarrierRow,
} from "@/lib/access-barriers";

/**
 * #972 — the access-barrier table's guard.
 *
 * The row exists because a barrier is the easiest thing on a data page to guess. So the test does not
 * check that the page "looks right": it checks the data contract on every row, then re-renders the
 * page and checks that the citation for each barrier and each cost is actually in the markup.
 *
 * The negative proofs are the point of the file:
 *  - a contract-only source relabelled `none` must turn red;
 *  - a `none` row whose sentence was removed must turn red;
 *  - a paid plan missing its amount or interval must turn red;
 *  - a source nobody could read must be `not read — <why>`, never `none`.
 */

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const rowById = (id: string): BarrierRow => {
  const found = ROWS.find((row) => row.id === id);
  if (!found) throw new Error(`test fixture: no committed row ${id}`);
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

function renderedRows(html: string): { id: string; html: string }[] {
  return [...html.matchAll(/<tr data-barrier-row="([^"]+)"[\s\S]*?<\/tr>/g)].map((match) => ({
    id: match[1],
    html: match[0],
  }));
}

describe("the committed access-barrier table", () => {
  it("passes the build gate and covers the verticals we sell into", () => {
    expect(() => assertAccessBarriers()).not.toThrow();
    const verticals = groupedRows().map((group) => group.vertical);
    expect(verticals).toContain("legal-entity lookup");
    expect(verticals).toContain("unclaimed property");
    expect(verticals).toContain("court documents");
    expect(ROWS.length).toBeGreaterThanOrEqual(6);
  });

  it("carries a URL, an exact sentence and a read date on every barrier and every cost", () => {
    for (const row of ROWS) {
      expect(row.evidence.length, `${row.id} has no evidence`).toBeGreaterThan(0);
      expect(row.cost.text.trim(), `${row.id} has no cost text`).not.toBe("");
      for (const evidence of row.evidence) {
        expect(evidence.url, `${row.id} evidence has no URL`).toMatch(/^https?:\/\//);
        expect(evidence.quote.trim(), `${row.id} evidence has no sentence`).not.toBe("");
        expect(evidence.readOn, `${row.id} evidence has no read date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
      expect(readDates(row).length, `${row.id} has no read date`).toBeGreaterThan(0);
    }
    expect(gapsForUnread(UNREAD[0])).toEqual([]);
  });

  it("prints every barrier in the census, including the one no row uses", () => {
    const census = barrierCensus();
    expect(census.map((entry) => entry.barrier)).toEqual(BARRIERS);
    const approval = census.find((entry) => entry.barrier === "manual approval");
    expect(approval?.rows).toBe(0);
  });

  it("states every cost kind as its own fact, not as a zero", () => {
    expect(COST_KINDS).toEqual(["free", "free-with-registration", "paid-plan", "unknown", "contract-only"]);
    const courtListener = rowById("courtlistener-commercial-court-documents");
    expect(courtListener.cost.kind).toBe("contract-only");
    expect(courtListener.cost.text).toBe(UNKNOWN_COST);
    expect(courtListener.cost.text).not.toBe("0");
  });
});

describe("the guard fails a citation-free row", () => {
  it("fails when a barrier loses its source URL", () => {
    const row = rowById("gleif-legal-entity");
    delete (row.evidence[0] as { url?: string }).url;
    const gaps = gapsFor(row);
    expect(gaps).toContain("evidence #1: no source URL");
    expect(() => assertAccessBarriers([row])).toThrow(/gleif-legal-entity: evidence #1: no source URL/);
  });

  it("fails when a barrier loses its quoted sentence", () => {
    const row = rowById("companies-house-legal-entity");
    row.evidence[0].quote = "";
    expect(gapsFor(row)).toContain("evidence #1: no quoted sentence");
  });

  it("fails when a barrier loses its read date", () => {
    const row = rowById("wisconsin-unclaimed");
    row.evidence[0].readOn = "";
    expect(gapsFor(row)).toContain("evidence #1: no read date");
  });

  it("fails when the cost loses its text", () => {
    const row = rowById("pacer-court-documents");
    row.cost.text = "";
    expect(gapsFor(row)).toContain("cost: no text");
  });
});

describe("the none proof, and the negative proof this row exists for", () => {
  it("fails when a none row has no sentence proving no approval is needed", () => {
    const row = rowById("gleif-legal-entity");
    row.evidence = row.evidence.map((evidence) => ({ ...evidence, proves: "free-cost" as const }));
    const gaps = gapsFor(row);
    expect(gaps).toContain("none: no quoted sentence proving no approval is needed");
    expect(() => assertAccessBarriers([row])).toThrow(/none: no quoted sentence proving no approval is needed/);
  });

  it("fails when the no-approval sentence does not state the access condition", () => {
    const row = rowById("wisconsin-unclaimed");
    row.evidence[0].quote = "The register is published annually.";
    expect(gapsFor(row)).toContain(
      'none: the sentence does not state that no approval is needed — "The register is published annually."',
    );
  });

  it("NEGATIVE PROOF: relabelling the contract-only CourtListener row as none turns the build red", () => {
    const row = rowById("courtlistener-commercial-court-documents");
    row.barrier = "none";
    const gaps = gapsFor(row);
    expect(gaps).toContain("none: no quoted sentence proving no approval is needed");
    expect(gaps).toContain('none: cost kind must be "free", got "contract-only"');
    expect(() => assertAccessBarriers([row])).toThrow(/courtlistener-commercial-court-documents: none: no quoted sentence proving no approval is needed/);
  });
});

describe("paid plans must state an amount and an interval", () => {
  it("fails when a paid plan loses its amount", () => {
    const row = rowById("opencorporates-legal-entity");
    row.cost.amount = "";
    expect(gapsFor(row)).toContain("paid plan: no amount");
  });

  it("fails when a paid plan loses its interval", () => {
    const row = rowById("pacer-court-documents");
    row.cost.interval = "";
    expect(gapsFor(row)).toContain("paid plan: no interval");
  });

  it("fails when a paid plan's amount carries no number", () => {
    const row = rowById("docket-alarm-court-documents");
    row.cost.amount = "per document";
    expect(gapsFor(row)).toContain("paid plan: no amount");
  });
});

describe("the states the table must be able to render", () => {
  it("renders manual approval as unknown — not stated, and refuses a number there", () => {
    const fixture: BarrierRow = {
      id: "fixture-manual-approval",
      vertical: "fixture vertical",
      source: "Fixture register",
      barrier: "manual approval",
      cost: { kind: "unknown", text: UNKNOWN_COST, detail: "Access is granted after written approval; no price is published." },
      evidence: [
        {
          url: "https://example.gov/access",
          quote: "Access is granted after written approval by the registrar.",
          readOn: "2026-12-10",
          proves: "approval-unknown",
        },
      ],
    };
    expect(gapsFor(fixture)).toEqual([]);
    expect(() => assertAccessBarriers([fixture], [])).not.toThrow();
    fixture.cost.text = "free";
    expect(gapsFor(fixture)).toContain('manual approval: cost must read "unknown — not stated", got "free"');
  });

  it("refuses a none row with no evidence, which is the no-established-path failure", () => {
    const fixture: BarrierRow = {
      id: "fixture-unread-as-none",
      vertical: "fixture vertical",
      source: "A source nobody read",
      barrier: "none",
      cost: { kind: "free", text: "free" },
      evidence: [],
    };
    const gaps = gapsFor(fixture);
    expect(gaps).toContain("no evidence");
    expect(gaps).toContain("none: no quoted sentence proving no approval is needed");
    expect(() => assertAccessBarriers([fixture], [])).toThrow(/fixture-unread-as-none: no evidence/);
  });

  it("requires an unread source to say not read — why, not to borrow a barrier", () => {
    const unread = clone(UNREAD[0]);
    unread.reason = "bespoke pricing";
    expect(gapsForUnread(unread).join("; ")).toMatch(/not read —/);
    expect(() => assertAccessBarriers(ROWS, [unread])).toThrow(/reason must begin "not read — <why>"/);
  });
});

describe("the rendered page", () => {
  const html = renderToStaticMarkup(createElement(AccessBarriersPage));
  const text = textOf(html);

  it("renders one row per committed source, each with a barrier badge and a cost kind", () => {
    const rows = renderedRows(html);
    expect(rows.map((row) => row.id)).toEqual(ROWS.map((row) => row.id));
    for (const rendered of rows) {
      expect(rendered.html).toMatch(/data-barrier="/);
      expect(rendered.html).toMatch(/data-cost-kind="/);
    }
  });

  it("renders the URL, exact sentence and read date for every row", () => {
    for (const row of ROWS) {
      for (const evidence of row.evidence) {
        expect(html, `${row.id} is missing its source URL ${evidence.url}`).toContain(evidence.url);
        expect(text, `${row.id} is missing its sentence "${evidence.quote}"`).toContain(evidence.quote);
      }
      for (const date of readDates(row)) {
        expect(text, `${row.id} is missing read date ${date}`).toContain(date);
      }
    }
  });

  it("renders the barrier census, including a zero for manual approval", () => {
    for (const entry of barrierCensus()) {
      expect(html).toContain(`data-barrier-census="${entry.barrier}"`);
      expect(html).toContain(`data-barrier-count="${entry.rows}"`);
    }
    expect(html).toContain('data-barrier-count="0"');
  });

  it("renders unknown — not stated for the contract-only row and never a zero price", () => {
    expect(text).toContain("unknown — not stated");
    const courtListener = renderedRows(html).find((row) => row.id === "courtlistener-commercial-court-documents");
    expect(courtListener?.html).toContain("unknown — not stated");
    expect(courtListener?.html).not.toMatch(/\$0(?:\.00)?\b/);
  });

  it("renders the registration route for the free-but-registered row", () => {
    const companiesHouse = renderedRows(html).find((row) => row.id === "companies-house-legal-entity");
    expect(companiesHouse?.html).toContain("registration route");
    expect(companiesHouse?.html).toContain("https://developer.company-information.service.gov.uk/how-to-create-an-application");
  });

  it("renders the amount and interval for every paid plan", () => {
    for (const row of ROWS.filter((entry) => entry.barrier === "paid plan")) {
      const rendered = renderedRows(html).find((entry) => entry.id === row.id);
      expect(rendered?.html).toContain(`amount: ${row.cost.amount}`);
      expect(rendered?.html).toContain(`interval: ${row.cost.interval}`);
    }
  });

  it("renders the not-read source with its reason, not as none", () => {
    expect(text).toContain("OpenCorporates enterprise / bulk data");
    expect(text).toContain("not read —");
    expect(text).toContain(READ_ON);
  });
});
