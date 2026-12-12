import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The page and the plan module import `server-only` through the properties query; the test needs neither a server nor a database.
vi.mock("server-only", () => ({}));

import PlanPage from "@/app/(admin)/plan/page";
import {
  PILLARS,
  PLAN_DOCUMENT_SLUG,
  PLAN_PROPERTIES,
  checkPropertyDrift,
  proseAfterPropertyTable,
} from "@/lib/master-plan";
import { PROPERTIES } from "@/lib/properties-query";

/**
 * `/plan` is the page that is allowed to disagree with nobody: its tables are a typed constant copied from the master plan, and the same
 * module compares its seven properties against `/properties`' seven rows on every render.
 *
 * The test pins the copy it can pin in one place (the module), renders the page with the loop API unset — CI's normal case, where it must
 * render both tables and a caption rather than throw — and then renders it once with a stored document to prove the prose is sliced from below
 * the property table and shipped as `<pre>`.
 */

const ORIGINAL_URL = process.env.LOOP_API_URL;
const ORIGINAL_TOKEN = process.env.LOOP_API_TOKEN;

beforeEach(() => {
  delete process.env.LOOP_API_URL;
  delete process.env.LOOP_API_TOKEN;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (ORIGINAL_URL === undefined) delete process.env.LOOP_API_URL;
  else process.env.LOOP_API_URL = ORIGINAL_URL;
  if (ORIGINAL_TOKEN === undefined) delete process.env.LOOP_API_TOKEN;
  else process.env.LOOP_API_TOKEN = ORIGINAL_TOKEN;
});

async function renderPage(): Promise<string> {
  return renderToStaticMarkup(await PlanPage());
}

describe("the plan's typed constant", () => {
  it("carries the plan's three pillars, verbatim", () => {
    expect(PILLARS.map((pillar) => pillar.name)).toEqual([
      "1 · The index",
      "2 · The game",
      "3 · The data business",
    ]);
    // The copy is the plan's, not a summary: a paraphrase here would be a second copy that drifts.
    expect(PILLARS[0].whatItIs).toBe(
      "402board.com ranks x402 sellers by attributed, de-duplicated on-chain settlements. The number press quotes.",
    );
    expect(PILLARS[0].oneNumber).toBe("4,066 operators · 2,917 settling · 114 businesses · $498k/week");
    expect(PILLARS[0].planFile).toBe("THE-PLAN.md");
    expect(PILLARS[1].whatItIs).toContain("a pump.fun-shaped scoreboard");
    expect(PILLARS[2].whatItIs).toContain("clean derived records");
    expect(PILLARS[2].oneNumber).toBe("$0.05–$0.25 a record, because the moat is access + aggregation + history");
  });

  it("carries all seven properties in the plan's order", () => {
    expect(PLAN_PROPERTIES.map((property) => property.domain)).toEqual([
      "paystage.xyz",
      "vouchguard.app",
      "intel402.xyz",
      "402board.com",
      "the402pump.fun",
      "mint402.xyz",
      "sift402.com",
    ]);
    expect(PLAN_PROPERTIES).toHaveLength(7);
    // Every row has all four cells filled; a blank cell is a fact the page would have to invent over.
    for (const property of PLAN_PROPERTIES) {
      expect(property.state.trim()).not.toBe("");
      expect(property.audience.trim()).not.toBe("");
      expect(property.oneJob.trim()).not.toBe("");
    }
  });

  it("uses the same slug the document API serves", () => {
    expect(PLAN_DOCUMENT_SLUG).toBe("docs/plan/MASTER-PLAN.md");
  });
});

describe("proseAfterPropertyTable", () => {
  const MARKDOWN = [
    "# Plan",
    "",
    "| property | state | audience | its one job |",
    "|---|---|---|---|",
    "| `a.xyz` | live | builders | be the umbrella |",
    "| `b.xyz` | planned | the operator | prospect |",
    "",
    "## The prose below the table",
    "",
    "A sentence that is the plan's narrative.",
  ].join("\n");

  it("returns the prose below the property table, not the table itself", () => {
    const prose = proseAfterPropertyTable(MARKDOWN);
    expect(prose.startsWith("## The prose below the table")).toBe(true);
    expect(prose).toContain("A sentence that is the plan's narrative.");
    expect(prose).not.toContain("| `a.xyz` |");
  });

  it("returns the whole document when the header is absent rather than guessing a cut", () => {
    expect(proseAfterPropertyTable("# Plan\n\nNo table here.")).toBe("# Plan\n\nNo table here.");
  });
});

describe("the drift check (#737)", () => {
  it("agrees for the current plan and the current /properties facts", () => {
    const drift = checkPropertyDrift();
    expect(drift.agrees).toBe(true);
    expect(drift.planCount).toBe(7);
    expect(drift.consoleCount).toBe(PROPERTIES.length);
    expect(drift.planCount).toBe(drift.consoleCount);
    expect(drift.line).toContain("7 properties");
    expect(drift.line).not.toContain("DRIFT");
  });

  it("names both numbers when the counts disagree", () => {
    const drift = checkPropertyDrift(PROPERTIES.slice(0, 6));
    expect(drift.agrees).toBe(false);
    expect(drift.line).toContain("7");
    expect(drift.line).toContain("6");
    expect(drift.line).toMatch(/^DRIFT:/);
  });
});

describe("the page", () => {
  it("renders both tables and a named caption when the loop API is unset", async () => {
    const html = await renderPage();

    // The tables are the constant, so an unconfigured store cannot empty the page.
    expect(html).toContain("The three pillars");
    expect(html).toContain("The properties");
    for (const pillar of PILLARS) expect(html).toContain(pillar.name);
    for (const property of PLAN_PROPERTIES) {
      expect(html).toContain(property.domain);
      expect(html).toContain(`href="/properties#${property.domain}"`);
    }

    // The prose path is named, and no document body is invented in its place.
    expect(html).toContain('data-plan-prose="not-loaded"');
    expect(html).toContain("LOOP_API_URL");
    expect(html).not.toContain('data-document-body="docs/plan/MASTER-PLAN.md">\n');
    expect(html).toContain('data-plan-drift="agrees"');
  });

  it("renders the prose as <pre> when the document store answers", async () => {
    process.env.LOOP_API_URL = "http://loop.test";
    process.env.LOOP_API_TOKEN = "test-token";
    const body = [
      "# Master plan",
      "",
      "| property | state | audience | its one job |",
      "|---|---|---|---|",
      "| `paystage.xyz` | live | builders | the umbrella |",
      "",
      "## The prose the page must show",
      "",
      "The loop is the product.",
    ].join("\n");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          slug: "docs/plan/MASTER-PLAN.md",
          title: "Master plan",
          body,
          updated_at: "2026-12-12T04:00:00.000Z",
          revisions: 3,
        }),
      })),
    );

    const html = await renderPage();
    expect(html).toContain('data-plan-prose="loaded"');
    expect(html).toContain('data-document-body="docs/plan/MASTER-PLAN.md"');
    expect(html).toContain("The prose the page must show");
    expect(html).toContain("The loop is the product.");
    expect(html).toContain("<pre");
    // The table is rendered from the constant and is not duplicated as raw pipe text in the prose.
    expect(html).not.toContain("| `paystage.xyz` | live | builders | the umbrella |");
  });
});
