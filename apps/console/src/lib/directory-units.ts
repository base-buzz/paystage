import generated from "@/lib/directory-units.generated.json";

/**
 * The directory unit table (#1087).
 *
 * Four directories publish four different numbers, and none of the four is the same unit. The table on `/method`
 * exists because a sentence of the form "they list X, we list Y" is a category error when X counts tools, Y counts
 * endpoints, and our own count is host listings. Every row carries the unit, the page it was read from, the date it
 * was read, and one sentence on what the number does and does not count.
 *
 * The guards below are the falsifier R121 asked for. They run in `apps/console/tests/directory-units.test.ts`:
 *
 *  - `validateDirectoryUnitTable()` fails a row with no unit, no source URL, no date read, or no counts sentence;
 *  - `findComparativeFiguresWithoutUnit()` fails rendered text that compares numbers without naming their unit;
 *  - the test renders `/method` and requires both to pass on the real page, then feeds both a deliberately broken
 *    fixture so the check cannot pass by never being exercised.
 */

export interface DirectoryUnitRow {
  id: string;
  directory: string;
  homepage: string;
  publishedUnit: string;
  figure: string;
  sourceUrl: string;
  dateRead: string;
  counts: string;
}

export interface DirectoryUnitTable {
  schema: string;
  capturedOn: string;
  note: string;
  rows: DirectoryUnitRow[];
}

export const DIRECTORY_UNIT_TABLE = generated as DirectoryUnitTable;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_URL = /^https:\/\/[^\s]+$/;
const UNIT_NOUN =
  /\b(?:sellers?|providers?|hosts?|payees?|merchants?|tools?|endpoints?|apis?|listings?|catalogue items?|data sources?)\b/i;
const COUNTS_VERB = /\b(?:not|no|never)\b/i;

function isNonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Validate the table as data. Returns one message per defect, so a test can name every bad row rather than the first.
 */
export function validateDirectoryUnitTable(table: DirectoryUnitTable): string[] {
  const issues: string[] = [];
  if (!isNonEmpty(table.schema)) issues.push("table: schema is missing");
  if (!isNonEmpty(table.capturedOn) || !ISO_DATE.test(table.capturedOn)) issues.push("table: capturedOn is not an ISO date");
  if (!Array.isArray(table.rows) || table.rows.length === 0) {
    issues.push("table: no rows");
    return issues;
  }

  const ids = new Set<string>();
  for (const row of table.rows) {
    const label = isNonEmpty(row?.id) ? row.id : "unnamed row";
    if (!isNonEmpty(row?.id)) issues.push(`${label}: id is missing`);
    else if (ids.has(row.id)) issues.push(`${label}: duplicate id`);
    else ids.add(row.id);

    if (!isNonEmpty(row?.directory)) issues.push(`${label}: directory name is missing`);
    if (!isNonEmpty(row?.publishedUnit)) issues.push(`${label}: published unit is missing`);
    if (!isNonEmpty(row?.figure)) issues.push(`${label}: published figure is missing`);
    if (!isNonEmpty(row?.sourceUrl) || !HTTPS_URL.test(row.sourceUrl)) {
      issues.push(`${label}: source URL is missing or is not an https URL`);
    }
    if (!isNonEmpty(row?.dateRead) || !ISO_DATE.test(row.dateRead)) {
      issues.push(`${label}: date read is missing or is not an ISO date`);
    }
    if (!isNonEmpty(row?.counts) || row.counts.trim().length < 40) {
      issues.push(`${label}: counts sentence is missing or too short to say what the number counts`);
    } else if (!COUNTS_VERB.test(row.counts)) {
      issues.push(`${label}: counts sentence does not say what the number does not count`);
    }

    // A figure with a digit must carry its unit in the same row; a unit-less number is the defect this table exists
    // to prevent, even when it sits in a data file rather than in prose.
    if (isNonEmpty(row?.figure) && /\d/.test(row.figure) && isNonEmpty(row?.publishedUnit)) {
      const unitHead = row.publishedUnit.split(/[\s/(]/)[0];
      if (unitHead && !new RegExp(`\\b${escapeRegExp(unitHead)}`, "i").test(`${row.figure} ${row.counts}`)) {
        issues.push(`${label}: figure "${row.figure}" does not carry its unit "${row.publishedUnit}"`);
      }
    }
  }
  return issues;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const COMPARISON =
  /\b(?:more|fewer|less|larger|bigger|higher|lower)\s+than\b|\bthan\b|\bversus\b|\bvs\.?\b|\bcompared\s+(?:with|to)\b|\boutnumbers?\b/gi;

const FIGURE_TOKEN = /\d{1,3}(?:,\d{3})+(?:\+)?|\d{2,}(?:\+)?/;

/** The figure immediately beside a comparator, ignoring spaces and punctuation, if there is one. */
function besideComparator(before: string, after: string): boolean {
  const left = before.replace(/[\s,;:()\[\]]+$/, "");
  if (/(?:^|[^\w$.-])\d(?:(?:\d|,)*)(?:\+)?$/.test(left)) return true;
  const right = after.replace(/^[\s,;:()\[\]]+/, "");
  return new RegExp(`^(${FIGURE_TOKEN.source})(?![\\w-])`).test(right);
}

/**
 * Find numbers inside a comparison that do not name what they count.
 *
 * A comparison is a clause with a comparator (`more than`, `versus`, `compared with`, bare `than`). Inside a clause
 * that actually compares figures, every figure has to be followed within three words by a unit noun (a number next
 * to the noun it counts). A pair of bare figures with no unit fails, and so does a figure whose unit sits more than
 * three words away.
 *
 * A comparator only counts when a figure sits immediately beside it, so the idiomatic `115 of 407 hold more than
 * one payee` (a ratio, and an adjective phrase rather than a comparison of figures) is not policed. The scanner
 * deliberately does not police numbers outside comparisons either: a date, a block height, a price or a per-row
 * subset (`5,848 of the 5,855`) is not a comparative claim.
 */
export function findComparativeFiguresWithoutUnit(text: string): string[] {
  const findings: string[] = [];
  for (const clause of text.split(/[.;!?]\s*/)) {
    const comparators = [...clause.matchAll(COMPARISON)];
    const comparesFigures = comparators.some((match) =>
      besideComparator(clause.slice(0, match.index ?? 0), clause.slice((match.index ?? 0) + match[0].length)),
    );
    if (!comparesFigures) continue;
    const numbers = clause.matchAll(/(^|[^\w$.-])(\d{1,3}(?:,\d{3})+(?:\+)?|\d{2,}(?:\+)?)(?![\w-])/g);
    for (const match of numbers) {
      const value = match[2];
      const at = (match.index ?? 0) + match[1].length;
      const after = clause
        .slice(at + value.length)
        .replace(/^[\s,;:.)\]]+/, "")
        .slice(0, 48);
      const words = after.match(/[A-Za-z][A-Za-z-]*/g)?.slice(0, 3) ?? [];
      if (!words.some((word) => UNIT_NOUN.test(word))) {
        findings.push(`${value} in "${clause.trim()}"`);
      }
    }
  }
  return findings;
}
