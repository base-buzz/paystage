import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import MethodPage from "@/app/board-site/method/page";
import {
  DIRECTORY_UNIT_TABLE,
  findComparativeFiguresWithoutUnit,
  validateDirectoryUnitTable,
  type DirectoryUnitRow,
  type DirectoryUnitTable,
} from "@/lib/directory-units";

/**
 * #1087 — the method page may compare directories only with their units attached.
 *
 * The page is rendered from the committed table, so this test is the guard R121 asked for: every row names its
 * published unit, the page it was read from and the date it was read; the rendered text contains no comparative
 * figure without a unit; and two deliberately broken fixtures prove the checks fail rather than pass by default.
 */
vi.mock("@/lib/board", () => ({
  readBoard: async () => ({ ok: false, reason: "test-unreadable", query: "select=test" }),
  unavailableReason: (reason: string) => `test-${reason}`,
}));

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function tableWith(overrides: Partial<DirectoryUnitRow>): DirectoryUnitTable {
  const row = DIRECTORY_UNIT_TABLE.rows.find((entry) => entry.id === "agent402")!;
  return { ...DIRECTORY_UNIT_TABLE, rows: [{ ...row, ...overrides }] };
}

const rendered = async (): Promise<string> => renderToStaticMarkup(await MethodPage());

describe("the directory unit table on /method", () => {
  it("renders one row per directory with its unit, source URL and date read", async () => {
    const html = await rendered();
    const text = textOf(html);

    expect(DIRECTORY_UNIT_TABLE.rows).toHaveLength(4);
    expect(DIRECTORY_UNIT_TABLE.rows.map((row) => row.id)).toEqual(["parsedata", "agent402", "2s", "us"]);
    expect((html.match(/data-directory-unit-row=/g) ?? []).length).toBe(DIRECTORY_UNIT_TABLE.rows.length);

    for (const row of DIRECTORY_UNIT_TABLE.rows) {
      expect(text).toContain(row.directory);
      expect(text).toContain(row.publishedUnit);
      expect(text).toContain(row.sourceUrl);
      expect(text).toContain(`read ${row.dateRead}`);
      expect(text).toContain(row.counts);
      expect(html).toContain(`href="${row.sourceUrl}"`);
    }
  });

  it("passes its own row check, so the real table is not exempt from the fixture rule", () => {
    expect(validateDirectoryUnitTable(DIRECTORY_UNIT_TABLE)).toEqual([]);
  });

  it("says in prose that the four numbers are not a leaderboard", async () => {
    const text = textOf(await rendered());
    expect(text).toContain("This is not a leaderboard");
    expect(text).toContain("no two of them count the same thing");
  });

  it("renders no comparative figure without its unit", async () => {
    expect(findComparativeFiguresWithoutUnit(textOf(await rendered()))).toEqual([]);
  });

  it("fails a row with no unit, no source URL or no date read", () => {
    expect(validateDirectoryUnitTable(tableWith({ publishedUnit: "" })).join("\n")).toMatch(/published unit is missing/i);
    expect(validateDirectoryUnitTable(tableWith({ sourceUrl: "" })).join("\n")).toMatch(/source URL is missing/i);
    expect(validateDirectoryUnitTable(tableWith({ dateRead: "" })).join("\n")).toMatch(/date read is missing/i);
    expect(validateDirectoryUnitTable(tableWith({ counts: "" })).join("\n")).toMatch(/counts sentence is missing/i);
  });

  it("fails a pasted number that has no unit, and passes the same comparison with units", () => {
    const pasted = "agent402 publishes 665 versus 2s publishing 575.";
    expect(findComparativeFiguresWithoutUnit(pasted)).toHaveLength(2);

    const labelled = "agent402 publishes 665 tools versus 2s publishing 575+ endpoints.";
    expect(findComparativeFiguresWithoutUnit(labelled)).toEqual([]);
  });

  it("does not mistake a ratio clause with 'more than one' for a comparison of figures", () => {
    const ratio = "Groups are over-grouped (115 of 407 hold more than one payee, R326).";
    expect(findComparativeFiguresWithoutUnit(ratio)).toEqual([]);
  });
});
