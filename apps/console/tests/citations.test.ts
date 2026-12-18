import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import CitationsPage from "../src/app/board-site/citations/page";
import { CitationsView } from "../src/components/board-site/CitationsView";
import {
  CITATIONS,
  assertCitations,
  citationIssues,
  citationSummary,
  citationTarget,
  type Citation,
} from "../src/lib/citations";

/**
 * #1007 — the citations page is the evidence behind 402board's success sentence.
 *
 * The page is only worth publishing if an incomplete citation cannot reach it and a count cannot disagree with the
 * rows beside it. Both are asserted here against rendered markup, not against the source.
 */
const citedOnTheBoard: Citation = {
  citingUrl: "https://example.org/x402-notes",
  dateRead: "2026-12-14",
  quote: "402board is the only public scoreboard that links every ranked seller to its settlement.",
  pointsAt: "/",
};

const citedOnASellerCard: Citation = {
  citingUrl: "https://research.example.com/agent-payments",
  dateRead: "2026-12-13",
  quote: "The seller card on 402board shows the join gap without pretending it has been closed.",
  pointsAt: "/seller/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
};

function render(citations: readonly Citation[]): string {
  return renderToStaticMarkup(createElement(CitationsView, { citations }));
}

function renderedRows(html: string): number {
  return (html.match(/data-citation-row\b/g) ?? []).length;
}

function displayedCount(html: string): number | null {
  const match = /data-citation-count="(\d+)"/.exec(html);
  return match ? Number(match[1]) : null;
}

describe("the committed citation ledger", () => {
  it("is valid, and is empty until an outside citation has actually been read", () => {
    expect(CITATIONS).toEqual([]);
    expect(citationIssues(CITATIONS)).toEqual([]);
    expect(() => assertCitations(CITATIONS)).not.toThrow();
  });

  it("prints no count when empty, and says the success sentence is not yet true", () => {
    const html = renderToStaticMarkup(createElement(CitationsPage));

    expect(html).toContain("no external citation recorded");
    expect(html).toContain("is not yet true");
    expect(html).toContain("cited by someone outside the project");
    expect(displayedCount(html)).toBeNull();
    expect(renderedRows(html)).toBe(0);
    // The house rule from the done-when: emptiness is not a score, so "0 citations" must never be rendered.
    expect(html).not.toMatch(/\b0\s+citations?\b/i);
  });
});

describe("an incomplete citation cannot be published", () => {
  it("fails a citation with no URL", () => {
    const broken = { ...citedOnTheBoard, citingUrl: "" };
    expect(citationIssues([broken]).join("\n")).toMatch(/citing URL/);
    expect(() => assertCitations([broken])).toThrow(/citing URL/);
    expect(() => render([broken])).toThrow(/citing URL/);
  });

  it("fails a citation with no read date", () => {
    const broken = { ...citedOnTheBoard, dateRead: "" };
    expect(citationIssues([broken]).join("\n")).toMatch(/read date/);
    expect(() => assertCitations([broken])).toThrow(/read date/);
    expect(() => render([broken])).toThrow(/read date/);
  });

  it("fails a citation with no exact sentence quoted", () => {
    const broken = { ...citedOnTheBoard, quote: "   " };
    expect(citationIssues([broken]).join("\n")).toMatch(/sentence quoted/);
    expect(() => assertCitations([broken])).toThrow(/sentence quoted/);
    expect(() => render([broken])).toThrow(/sentence quoted/);
  });

  it("fails a citation that points at no board page", () => {
    const broken = { ...citedOnTheBoard, pointsAt: "/not-a-board-page" };
    expect(citationIssues([broken]).join("\n")).toMatch(/not a board page/);
    expect(() => render([broken])).toThrow(/not a board page/);
  });

  it("refuses the project's own pages as external citations", () => {
    const broken = { ...citedOnTheBoard, citingUrl: "https://402board.com/method" };
    expect(citationIssues([broken]).join("\n")).toMatch(/inside the project/);
  });

  it("rejects a date that is not a real calendar day", () => {
    const broken = { ...citedOnTheBoard, dateRead: "2026-02-31" };
    expect(citationIssues([broken]).join("\n")).toMatch(/read date/);
  });

  it("rejects a read date in the future", () => {
    const broken = { ...citedOnTheBoard, dateRead: "2999-01-01" };
    expect(citationIssues([broken], "2026-12-14").join("\n")).toMatch(/after 2026-12-14/);
    expect(() => assertCitations([broken])).toThrow(/read date after/);
  });
});

describe("a populated ledger", () => {
  it("lists the URL, the date read, the exact sentence and the board destination of every citation", () => {
    const html = render([citedOnTheBoard, citedOnASellerCard]);

    expect(renderedRows(html)).toBe(2);
    expect(html).toContain(citedOnTheBoard.citingUrl);
    expect(html).toContain(`<time dateTime="${citedOnTheBoard.dateRead}">${citedOnTheBoard.dateRead}</time>`);
    expect(html).toContain(citedOnTheBoard.quote);
    expect(html).toContain(citedOnASellerCard.citingUrl);
    expect(html).toContain(citedOnASellerCard.quote);
    expect(html).toContain('href="/seller/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"');
    expect(html).toContain("the seller card for 0x833589fcd6edb6e08f4c7c32d4f71b54bda02913");
  });

  it("shows a count equal to the rows it renders", () => {
    for (const citations of [[citedOnTheBoard], [citedOnTheBoard, citedOnASellerCard]]) {
      const html = render(citations);
      const shown = displayedCount(html);
      expect(shown).not.toBeNull();
      expect(shown).toBe(citations.length);
      expect(shown).toBe(renderedRows(html));
    }
    expect(citationSummary([citedOnTheBoard])).toBe("1 external citation");
    expect(citationSummary([citedOnTheBoard, citedOnASellerCard])).toBe("2 external citations");
  });

  it("resolves a declared page and a seller card, and nothing invented", () => {
    expect(citationTarget("/")).toEqual({ href: "/", label: "the board" });
    expect(citationTarget("/method#rule")).toEqual({ href: "/method", label: "How attribution works" });
    expect(citationTarget("/seller/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")?.href).toBe(
      "/seller/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(citationTarget("/not-a-board-page")).toBeNull();
  });
});
