import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import IdeaPage from "@/app/(admin)/backlog/[idea]/page";
import SourcesPage from "@/app/(admin)/backlog/sources/page";
import {
  IDEAS,
  SOURCES,
  dataProblems,
  ideaProblems,
  isTamMeasured,
  splitCompetitors,
  type Competitor,
} from "@/lib/business-ideas";

/**
 * The per-idea-pages row (#927) asks for four sections on every idea page, a null TAM that never
 * renders as a number, a sources table where every source carries a date, and no competitor without
 * its stated source. These tests pin exactly those four things against the committed data layer, so a
 * later edit that turns "not measured" into a placeholder number or drops a source link goes red.
 */

async function renderIdea(slug: string): Promise<string> {
  const element = await IdeaPage({ params: Promise.resolve({ idea: slug }) });
  return renderToStaticMarkup(element);
}

function section(html: string, id: string): string {
  const match = new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(html);
  if (!match) throw new Error(`no #${id} section in the rendered page`);
  return match[0];
}

/** Text as a reader sees it: React escapes apostrophes and quotes in the markup. */
function plain(html: string): string {
  return html.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

describe("every idea page renders the four sections", () => {
  for (const idea of IDEAS) {
    it(`${idea.slug} renders progress, TAM, competitors and data`, async () => {
      const html = await renderIdea(idea.slug);
      for (const heading of ["Progress", "TAM", "Competitors", "Data"]) {
        expect(html).toContain(`<h2>${heading}</h2>`);
      }
      expect(plain(section(html, "progress"))).toContain(idea.progress.status);
      expect(plain(section(html, "tam"))).toContain(idea.tam.basis);
      expect(section(html, "data")).toContain("Provenance");
    });
  }
});

describe("a null TAM renders “not measured” and never a number", () => {
  const unmeasured = IDEAS.filter((idea) => idea.tam.value === null);

  it("has at least one unmeasured TAM to test", () => {
    expect(unmeasured.length).toBeGreaterThan(0);
  });

  for (const idea of unmeasured) {
    it(`${idea.slug} says not measured, shows its basis and no dollar figure`, async () => {
      expect(isTamMeasured(idea.tam)).toBe(false);
      const tam = plain(section(await renderIdea(idea.slug), "tam"));
      expect(tam).toContain("not measured");
      expect(tam).not.toMatch(/\$\s?\d/);
      expect(tam).toContain(`Basis dated ${idea.tam.date}`);
      expect(tam).toContain(idea.tam.basis);
    });
  }
});

describe("the sources table renders every source with its date", () => {
  it("lists every source in the committed register, each with a checked date", () => {
    const html = renderToStaticMarkup(createElement(SourcesPage));
    expect(SOURCES.length).toBeGreaterThan(0);
    for (const source of SOURCES) {
      expect(html).toContain(source.name);
      expect(html).toContain(`<time dateTime="${source.checkedAt}">${source.checkedAt}</time>`);
    }
    // a source whose URL is unknown must say so, not show a guessed link
    const noUrl = SOURCES.filter((source) => source.url === null);
    expect(noUrl.length).toBeGreaterThan(0);
    for (const source of noUrl) expect(html).toContain("URL not recorded");
  });

  it("renders a row per source", () => {
    const html = renderToStaticMarkup(createElement(SourcesPage));
    const rows = html.match(/<tr id="/g) ?? [];
    expect(rows).toHaveLength(SOURCES.length);
  });
});

describe("no idea page renders a competitor without its source", () => {
  it("every committed competitor has an https source, a read date and a known source id", () => {
    expect(dataProblems()).toEqual([]);
    for (const idea of IDEAS) {
      for (const competitor of idea.competitors) {
        expect(competitor.source).toMatch(/^https:\/\//);
        expect(competitor.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      }
    }
  });

  for (const idea of IDEAS.filter((idea) => idea.competitors.length > 0)) {
    it(`${idea.slug} renders each competitor's stated source and link`, async () => {
      const html = await renderIdea(idea.slug);
      const competitors = section(html, "competitors");
      for (const competitor of idea.competitors) {
        expect(competitors).toContain(competitor.name);
        expect(competitors).toContain(competitor.source as string);
      }
    });
  }

  it("drops an unsourced competitor instead of rendering it, and reports the omission", () => {
    const unsourced: Competitor = {
      name: "Unnamed vendor",
      note: "a claim with no page behind it",
      statedSource: null,
      source: null,
      sourceId: "pacer-pricing",
      checkedAt: "2026-12-05",
    };
    const { shown, omitted } = splitCompetitors([unsourced]);
    expect(shown).toEqual([]);
    expect(omitted).toEqual(["Unnamed vendor"]);

    const problems = ideaProblems({
      ...IDEAS[0],
      competitors: [unsourced],
    });
    expect(problems.join("\n")).toContain("has no https source");
  });
});

describe("the data layer itself is honest", () => {
  it("has no structural problems: every null has a reason and every reference resolves", () => {
    expect(dataProblems()).toEqual([]);
  });

  it("gives every TAM a basis and a date, measured or not", () => {
    for (const idea of IDEAS) {
      expect(idea.tam.basis.trim()).not.toBe("");
      expect(idea.tam.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("an unmeasured data field carries a reason", () => {
    for (const idea of IDEAS) {
      if (idea.data.size === null) expect(idea.data.sizeReason?.trim()).toBeTruthy();
      if (idea.data.licence === null) expect(idea.data.licenceReason?.trim()).toBeTruthy();
    }
  });
});

describe("the backlog index links to every idea page", () => {
  it("renders one link per committed idea", async () => {
    vi.resetModules();
    vi.doMock("@/lib/backlog-rows", () => ({
      readBacklogRows: async () => ({ ok: true as const, rows: [] }),
    }));
    const { default: BacklogPage } = await import("@/app/(admin)/backlog/page");
    const html = renderToStaticMarkup(await BacklogPage());
    for (const idea of IDEAS) {
      expect(html).toContain(`href="/backlog/${idea.slug}"`);
    }
    vi.doUnmock("@/lib/backlog-rows");
  });
});
