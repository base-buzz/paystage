import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import listings from "@/lib/listings.generated.json";
import providers from "@/lib/provider-resources.generated.json";
import directory from "@/lib/directory.generated.json";
import {
  DEMAND_CAPTURE,
  DEMAND_GAPS,
  assertDemandGapsPublishable,
  demandGapProblems,
  isHonestClass,
  supplySentence,
  validateDemandGap,
  type DemandGapEntry,
} from "@/lib/demand-gaps";
import { DemandGapCard, DemandGapsSection } from "@/components/board-site/DemandGapsSection";

/**
 * The demand-gap section (#967) is a claim about the market, so these tests are about the claim and not the layout:
 *
 *  1. every published entry carries a class, a quote, a source and two dates;
 *  2. the supply count on the page is recomputed from the catalogue artefacts — a hand-typed zero fails here;
 *  3. the class word renders beside the claim, and stripping it turns the render red;
 *  4. an anecdote relabelled `measured` is refused, and `measured` without a count is refused;
 *  5. the page states that no committed per-request demand capture exists, before the entries.
 */

function recount(rows: Record<string, unknown>[], fields: string[], terms: string[]): number {
  return rows.filter((row) => {
    const text = fields.map((field) => String(row[field] ?? "")).join(" ").toLowerCase();
    return terms.some((term) => text.includes(term.toLowerCase()));
  }).length;
}

const SOURCES: Record<string, { rows: Record<string, unknown>[]; fields: string[] }> = {
  listings: { rows: listings.listings as Record<string, unknown>[], fields: ["host", "name"] },
  providers: { rows: providers.providers as Record<string, unknown>[], fields: ["host", "name", "path"] },
  directory: { rows: directory.rows as Record<string, unknown>[], fields: ["host", "resource"] },
};

function cardMarkup(entry: DemandGapEntry): string {
  return renderToStaticMarkup(createElement(DemandGapCard, { entry }));
}

describe("the committed demand-gap snapshot", () => {
  it("publishes exactly three capabilities and none of them has a missing class, source, date or quote", () => {
    expect(DEMAND_GAPS.entries).toHaveLength(3);
    expect(demandGapProblems()).toEqual([]);
    for (const entry of DEMAND_GAPS.entries) {
      expect(["measured", "quoted", "anecdotal"]).toContain(entry.evidenceClass);
      expect(entry.evidence.trim().length).toBeGreaterThan(20);
      expect(entry.source).toMatch(/^https?:\/\//);
      expect(entry.sourceDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.readDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(entry.readDate >= entry.sourceDate).toBe(true);
    }
  });

  it("states that no committed per-request demand capture exists, with the events read and its date", () => {
    expect(DEMAND_CAPTURE.headline).toBe("We have no committed per-request demand capture.");
    expect(DEMAND_CAPTURE.statement).toContain("22,754");
    expect(DEMAND_CAPTURE.statement).toContain("22,749");
    expect(DEMAND_CAPTURE.statement).toContain("#921");
    expect(DEMAND_CAPTURE.measured.source).toContain("r155");
    expect(DEMAND_CAPTURE.measured.date).toBe("2026-12-06");
    expect(DEMAND_GAPS.method.limitation).toContain("not proof");
  });

  it("recomputes every supply zero from the committed catalogue artefacts, so a typed count cannot drift", () => {
    for (const entry of DEMAND_GAPS.entries) {
      for (const scan of entry.supply) {
        const source = SOURCES[scan.id];
        expect(source, `${entry.id}: unknown population ${scan.id}`).toBeDefined();
        expect(scan.matched, `${entry.id}/${scan.id}: committed count`).toBe(recount(source.rows, source.fields, entry.supplyTerms));
        expect(scan.total).toBe(source.rows.length);
        expect(scan.matched).toBe(0);
      }
    }
  });

  it("names the population, its capture date and its limitation in the supply sentence", () => {
    for (const entry of DEMAND_GAPS.entries) {
      const sentence = supplySentence(entry);
      expect(sentence).toContain("No ");
      expect(sentence).toContain("0 of");
      expect(sentence).toContain("captured ");
      expect(sentence).toContain("host listings");
      expect(sentence).toContain("directory census");
    }
  });
});

describe("the rendered section", () => {
  it("renders the class word beside the claim, with the source and both dates, on every card", () => {
    const html = renderToStaticMarkup(createElement(DemandGapsSection));
    expect(html).toContain("We have no committed per-request demand capture.");
    expect(html.indexOf("data-demand-capture")).toBeLessThan(html.indexOf("data-demand-gap="));
    // Public copy names the note, not the host path: the path stays in the committed artefact for auditors.
    expect(html).toContain("ops research note r155");
    expect(html).not.toContain("/work/ops");

    for (const entry of DEMAND_GAPS.entries) {
      const card = cardMarkup(entry);
      const quoteEnd = card.indexOf("</blockquote>");
      const labelAt = card.indexOf(`data-evidence-class="${entry.evidenceClass}"`);
      expect(quoteEnd).toBeGreaterThan(0);
      expect(labelAt).toBeGreaterThan(quoteEnd);
      expect(card).toContain(`>${entry.evidenceClass}`);
      expect(card).toContain(entry.source);
      expect(card).toContain(entry.sourceDate);
      expect(card).toContain(entry.readDate);
      expect(card).toContain(entry.capability);
      expect(card).toContain(supplySentence(entry));
    }
  });

  it("fails the render when the evidence class is stripped from a fixture", () => {
    const fixture = { ...DEMAND_GAPS.entries[0] } as Partial<DemandGapEntry>;
    delete fixture.evidenceClass;
    expect(validateDemandGap(fixture)).toContain("refund-failed-call: evidenceClass undefined is not one of measured | quoted | anecdotal");

    const html = cardMarkup(fixture as DemandGapEntry);
    // The card does not invent a label: the unlabelled fixture renders an empty badge and no class attribute, which is
    // the red mark. React omits an attribute whose value is undefined, so the absence is the assertion.
    expect(html).not.toContain("data-evidence-class=");
    expect(html).toContain('title="Evidence class: undefined.');
    expect(html).toContain("</span> <span data-demand-source");
  });

  it("does not let an anecdote wear a measured label: measured needs a count, anecdotal may not carry one", () => {
    const anecdotal = { ...DEMAND_GAPS.entries[0], evidenceClass: "anecdotal" as const };
    expect(isHonestClass(anecdotal)).toBe(true);
    expect(validateDemandGap(anecdotal)).toEqual([]);
    const anecdotalHtml = cardMarkup(anecdotal);
    expect(anecdotalHtml).toContain('data-evidence-class="anecdotal"');
    expect(anecdotalHtml).toMatch(/<\/blockquote>[\s\S]*data-evidence-class="anecdotal"/);

    const relabelled = { ...DEMAND_GAPS.entries[0], evidenceClass: "measured" as const };
    expect(isHonestClass(relabelled)).toBe(false);
    expect(validateDemandGap(relabelled)).toContain("refund-failed-call: evidenceClass is measured but no measuredCount is carried");

    const counted = { ...relabelled, measuredCount: 5 };
    expect(isHonestClass(counted)).toBe(true);
    expect(validateDemandGap(counted)).toEqual([]);

    const downgraded = { ...counted, evidenceClass: "anecdotal" as const };
    expect(validateDemandGap(downgraded)).toContain(
      "refund-failed-call: evidenceClass is anecdotal but a measuredCount is carried; label it measured or drop the count",
    );
  });

  it("refuses to publish the section at all when an entry loses its evidence class", () => {
    const stripped = { ...DEMAND_GAPS.entries[0] } as Partial<DemandGapEntry>;
    delete stripped.evidenceClass;
    const broken = { ...DEMAND_GAPS, entries: [stripped as DemandGapEntry, ...DEMAND_GAPS.entries.slice(1)] };
    expect(() => assertDemandGapsPublishable(broken)).toThrow(/refusing to publish/);
    expect(() => assertDemandGapsPublishable(broken)).toThrow(/evidenceClass undefined/);
  });

  it("refuses an entry whose source is a bare assertion rather than a URL or a committed path", () => {
    const fixture = { ...DEMAND_GAPS.entries[0], source: "someone said so" };
    expect(validateDemandGap(fixture)).toContain(
      'refund-failed-call: source "someone said so" is neither an http(s) URL nor a committed artefact path',
    );
  });
});
