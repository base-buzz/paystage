import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// `properties-query` imports `server-only`; the test is neither a server nor a browser, so stub the marker away.
vi.mock("server-only", () => ({}));

import PropertiesPage from "@/app/(admin)/properties/page";
import { PROPERTIES } from "@/lib/properties-query";
import {
  PROPERTY_FACTS,
  PROPERTY_STATES,
  isIsoCalendarDate,
  validatePropertyFacts,
  type PropertyFact,
} from "@/lib/property-facts";

/**
 * Row #1001: the first-date ledger, and the three things that must fail it.
 *
 * The seven sentences are pinned here as strings, not imported from the page, so a paraphrase in either the ledger or the
 * page fails the test. A non-null date must carry evidence that resolves — a repository path that exists, or a URL that
 * appears in the citation ledger — and the page must render a null date as a blank cell rather than an estimate. The
 * validator is also exercised on fixtures, because today every date is null and a guard nobody can trip is not a guard.
 */

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** The plan's six sentences (`docs/plan/property-value.md`, 2026-12-12, §1) plus the page's seventh row. */
const SENTENCES: Readonly<Record<string, string>> = {
  "paystage.xyz": "a package installed and a guard actually run — not a page view",
  "402board.com":
    "cited by someone outside the project, refreshed every 15 seconds, with the join gap stated on the page",
  "vouchguard.app": "a pass issued, used for a real purchase, and its limit respected",
  "intel402.xyz": "a first paid intelligence call, and a provenance page that resolves to a snapshot",
  "the402pump.fun": "endpoints launched, agents pointed at them, and real settlements behind the leaderboard",
  "mint402.xyz": "the first hosted seller serving a paid record that is not ours",
  // The seventh row the page exports today; the plan counts seven domains but prints six sentences.
  "sift402.com": "a served record resolves to an R2 object and a snapshot_id, visible on one screen",
};

function withFact(overrides: Partial<PropertyFact>): PropertyFact {
  return { ...PROPERTY_FACTS[0], ...overrides };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const ORIGINAL_URL = process.env.LOOP_API_URL;
const ORIGINAL_TOKEN = process.env.LOOP_API_TOKEN;

beforeEach(() => {
  delete process.env.LOOP_API_URL;
  delete process.env.LOOP_API_TOKEN;
});

afterEach(() => {
  if (ORIGINAL_URL === undefined) delete process.env.LOOP_API_URL;
  else process.env.LOOP_API_URL = ORIGINAL_URL;
  if (ORIGINAL_TOKEN === undefined) delete process.env.LOOP_API_TOKEN;
  else process.env.LOOP_API_TOKEN = ORIGINAL_TOKEN;
});

describe("the first-date ledger", () => {
  it("carries all seven properties in the page's order", () => {
    expect(PROPERTY_FACTS.map((fact) => fact.property)).toEqual(PROPERTIES.map((property) => property.domain));
    expect(PROPERTY_FACTS).toHaveLength(7);
  });

  it("copies every success sentence verbatim, and the page exports the same string", () => {
    expect(Object.keys(SENTENCES)).toHaveLength(PROPERTY_FACTS.length);
    for (const fact of PROPERTY_FACTS) {
      expect(fact.successSentence).toBe(SENTENCES[fact.property]);
      const pageRow = PROPERTIES.find((property) => property.domain === fact.property);
      expect(pageRow, `${fact.property} is missing from the page export`).toBeDefined();
      expect(pageRow?.successSentence).toBe(fact.successSentence);
    }
  });

  it("uses only the plan's four states", () => {
    expect(PROPERTY_STATES).toEqual(["live", "live-but-promise-broken", "registered-no-site", "planned"]);
    for (const fact of PROPERTY_FACTS) {
      expect(PROPERTY_STATES).toContain(fact.state);
      expect(PROPERTIES.find((property) => property.domain === fact.property)?.state).toBe(fact.state);
    }
  });

  it("flags only mint402 as a revenue sentence", () => {
    expect(PROPERTY_FACTS.filter((fact) => fact.revenueFlag).map((fact) => fact.property)).toEqual([
      "mint402.xyz",
    ]);
    expect(PROPERTIES.filter((property) => property.revenue).map((property) => property.domain)).toEqual([
      "mint402.xyz",
    ]);
  });

  it("has a null or a real ISO date, and every date it does have carries evidence", () => {
    for (const fact of PROPERTY_FACTS) {
      if (fact.firstDate !== null) expect(isIsoCalendarDate(fact.firstDate)).toBe(true);
      if (fact.firstDate === null) expect(fact.evidence).toBeUndefined();
      else expect(fact.evidence, `${fact.property} has a date but no evidence`).toBeTruthy();
    }
    // Today none of the seven sentences has come true. Seven blanks and no estimate is the honest state; a date
    // added without an artefact fails the sentence above.
    expect(PROPERTY_FACTS.filter((fact) => fact.firstDate !== null)).toHaveLength(0);
  });

  it("validates cleanly against the repository and the citation ledger", async () => {
    expect(await validatePropertyFacts(PROPERTY_FACTS, { repoRoot: ROOT })).toEqual([]);
  });
});

describe("the evidence guard", () => {
  it("rejects a non-null date with no evidence", async () => {
    const problems = await validatePropertyFacts(
      [withFact({ firstDate: "2026-12-01", evidence: undefined })],
      { repoRoot: ROOT },
    );
    expect(problems).toEqual(["paystage.xyz: firstDate 2026-12-01 has no evidence"]);
  });

  it("rejects a date that is not a real calendar day", async () => {
    const problems = await validatePropertyFacts(
      [withFact({ firstDate: "2026-02-30", evidence: "apps/console/package.json" })],
      { repoRoot: ROOT },
    );
    expect(problems[0]).toContain("is not an ISO calendar date");
  });

  it("rejects a state outside the four honest values", async () => {
    const problems = await validatePropertyFacts(
      [withFact({ state: "unknown" as PropertyFact["state"] })],
      { repoRoot: ROOT },
    );
    expect(problems).toEqual(['paystage.xyz: state "unknown" is not one of the four values']);
  });

  it("accepts a repository path that exists, and rejects one that does not", async () => {
    expect(
      await validatePropertyFacts([withFact({ firstDate: "2026-12-01", evidence: "apps/console/package.json" })], {
        repoRoot: ROOT,
      }),
    ).toEqual([]);

    const problems = await validatePropertyFacts(
      [withFact({ firstDate: "2026-12-01", evidence: "apps/console/does-not-exist.json" })],
      { repoRoot: ROOT },
    );
    expect(problems).toEqual([
      "paystage.xyz: evidence path apps/console/does-not-exist.json does not exist under " + ROOT,
    ]);
  });

  it("accepts a URL that appears in the citation ledger, and rejects one that does not", async () => {
    const directory = mkdtempSync(join(tmpdir(), "property-facts-"));
    const ledgerPath = join(directory, "artefact-ledger.jsonl");
    try {
      writeFileSync(
        ledgerPath,
        `${JSON.stringify({ at: "2026-12-12T00:00:00.000Z", path: "https://example.test/proof", status: "kept" })}\n`,
      );

      expect(
        await validatePropertyFacts(
          [withFact({ firstDate: "2026-12-12", evidence: "https://example.test/proof" })],
          { repoRoot: ROOT, ledgerPath },
        ),
      ).toEqual([]);

      const problems = await validatePropertyFacts(
        [withFact({ firstDate: "2026-12-12", evidence: "https://example.test/absent" })],
        { repoRoot: ROOT, ledgerPath },
      );
      expect(problems).toEqual([
        `paystage.xyz: evidence URL https://example.test/absent does not appear in the citation ledger ${ledgerPath}`,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("fails a URL whose citation ledger is missing rather than passing it unchecked", async () => {
    const directory = mkdtempSync(join(tmpdir(), "property-facts-"));
    const missing = join(directory, "artefact-ledger.jsonl");
    try {
      const problems = await validatePropertyFacts(
        [withFact({ firstDate: "2026-12-12", evidence: "https://example.test/proof" })],
        { repoRoot: ROOT, ledgerPath: missing },
      );
      expect(problems).toEqual([
        `paystage.xyz: evidence URL https://example.test/proof cannot be checked: no citation ledger at ${missing}`,
      ]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("rejects evidence on a null date, because it would describe a date the ledger does not state", async () => {
    const problems = await validatePropertyFacts(
      [withFact({ firstDate: null, evidence: "apps/console/package.json" })],
      { repoRoot: ROOT },
    );
    expect(problems).toEqual([
      'paystage.xyz: evidence "apps/console/package.json" is set on a null firstDate',
    ]);
  });
});

describe("the /properties page", () => {
  it("renders a blank first-date cell for every null date, never an estimate", async () => {
    const html = renderToStaticMarkup(await PropertiesPage());

    for (const fact of PROPERTY_FACTS) {
      const row = html.match(
        new RegExp(
          `<tr id="${escapeRegExp(fact.property)}" data-property="${escapeRegExp(fact.property)}">[\\s\\S]*?</tr>`,
        ),
      );
      expect(row, `${fact.property} row is missing`).not.toBeNull();
      const cells = row?.[0].match(/<td[^>]*>[\s\S]*?<\/td>/g) ?? [];
      expect(cells, `${fact.property} should have seven cells`).toHaveLength(7);
      const firstDateCell = cells[3]?.match(/^<td[^>]*>([\s\S]*?)<\/td>$/);
      expect(firstDateCell, `${fact.property} should have a first-date cell`).not.toBeNull();
      // Property, state, sentence, first date — the fourth cell is the blank the column must show.
      expect(firstDateCell?.[1]).toBe("");
    }

    expect(html).not.toMatch(/estimated|estimate/iu);
  });

  it("gives every mobile cell the header's own data-label, so a phone card is never unlabelled", async () => {
    const html = renderToStaticMarkup(await PropertiesPage());
    const headers = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map((match) =>
      match[1].replace(/<[^>]+>/g, "").trim(),
    );
    expect(headers).toEqual([
      "Property",
      "State",
      "Success sentence",
      "First date",
      "Revenue",
      "Rows closed (30d)",
      "Cost",
    ]);

    for (const fact of PROPERTY_FACTS) {
      const row = html.match(
        new RegExp(
          `<tr id="${escapeRegExp(fact.property)}" data-property="${escapeRegExp(fact.property)}">[\\s\\S]*?</tr>`,
        ),
      );
      expect(row, `${fact.property} row is missing`).not.toBeNull();
      const labels = [...(row?.[0].matchAll(/<td[^>]*data-label="([^"]*)"/g) ?? [])].map((match) => match[1]);
      expect(labels, `${fact.property} cells should carry the header labels`).toEqual(headers);
    }
  });
});
