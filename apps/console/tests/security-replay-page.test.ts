import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * **#979 — the security page may only state what a named test proves.**
 *
 * The page (`SECURITY.md`, the repo's security page and the target of the console's
 * `SECURITY.md` links) describes the payment replay check. Two ways that copy can rot:
 *
 *   1. a statement is deleted or softened, and the page still reads as a guarantee; or
 *   2. the statement survives but the test it names has been renamed, so the citation
 *      points at nothing.
 *
 * This test pins both. It reads the page (not a fixture), asserts each of the six
 * statements is present with its value, parses the claim -> file -> test-name table,
 * and opens the named test file to prove the case is still there.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const PAGE = join(ROOT, "SECURITY.md");

/** The heading the section must keep. Renaming it is a page change this test should see. */
const HEADING = "## Payment replay protection (hosted paid path)";

/** The six statements, each with the values that make it checkable rather than decorative. */
const STATEMENTS: Array<{ name: string; needles: string[] }> = [
  {
    name: "key",
    needles: ["sha256(payment-signature)", "never the header itself"],
  },
  {
    name: "window",
    needles: ["24h", "ttl", "24 hours"],
  },
  {
    name: "scope",
    needles: ["per-isolate memory", "not covered", "across a restart", "another instance"],
  },
  {
    name: "repeat",
    needles: ["byte-identical", "x-paystage-replay: 1"],
  },
  {
    name: "fail-closed",
    needles: ["fail", "503", "before any settlement"],
  },
  {
    name: "side-effectful-upfront",
    needles: ["upfront", "before the handler", "before the resource executes"],
  },
];

/**
 * The table rows that must exist, by claim label, and the case each one cites.
 *
 * Scope has two rows on purpose: the page must state both the covered case and the
 * uncovered one. One row with only "per-isolate" would let the limit be dropped while
 * the table still looked complete.
 */
const EXPECTED_ROWS: Array<{ claim: string; file: string; test: string }> = [
  {
    claim: "key: hash of `PAYMENT-SIGNATURE`, never the header",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "logs only a SHA-256 prefix, never the raw PAYMENT-SIGNATURE",
  },
  {
    claim: "window: `24h` TTL",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "the replay window is 24h: an expired outcome is not served",
  },
  {
    claim: "scope: the same instance is covered",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "two identical signatures settle exactly once, and the repeat is byte-identical and marked",
  },
  {
    claim: "scope: a restart or another instance is not covered",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "per-isolate memory: a second instance settles again because the record is not shared",
  },
  {
    claim: "repeat: byte-identical body and `x-paystage-replay: 1`",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "two identical signatures settle exactly once, and the repeat is byte-identical and marked",
  },
  {
    claim: "fail-closed: `503` before settlement",
    file: "apps/hosted/tests/payment-replay.test.ts",
    test: "fails closed when the replay store cannot be read: 503 and no settlement",
  },
  {
    claim: "side-effectful routes settle before the resource",
    file: "apps/hosted/tests/paid-side-effects.test.ts",
    test: "cross-isolate replay cannot write a second evidence bundle when settlement is refused first",
  },
  {
    claim: "validation runs before upfront settlement",
    file: "apps/hosted/tests/paid-side-effects.test.ts",
    test: "rejects a malformed signed evaluate request before any settlement, on the canonical path and alias",
  },
];

interface Row {
  claim: string;
  file: string;
  test: string;
}

function readPage(): string {
  expect(existsSync(PAGE), `security page is missing: ${PAGE}`).toBe(true);
  return readFileSync(PAGE, "utf8");
}

/** The section alone, so a statement elsewhere on the page cannot satisfy this test. */
function replaySection(page: string): string {
  const start = page.indexOf(HEADING);
  expect(start, `security page no longer has the heading: ${HEADING}`).toBeGreaterThanOrEqual(0);
  const next = page.indexOf("\n## ", start + HEADING.length);
  const section = next === -1 ? page.slice(start) : page.slice(start, next);
  expect(section.trim().length).toBeGreaterThan(0);
  return section;
}

/** Parse `| claim | \`file\` | \`test name\` |` rows from the section. */
function parseTable(section: string): Row[] {
  const rows: Row[] = [];
  for (const line of section.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
    if (cells.length !== 3) continue;
    if (cells[0] === "Claim" || cells[0].startsWith("---")) continue;
    const fileCell = cells[1].match(/`([^`]+)`/);
    const testCell = cells[2].match(/`([^`]+)`/);
    if (!fileCell || !testCell) continue;
    rows.push({ claim: cells[0], file: fileCell[1], test: testCell[1] });
  }
  return rows;
}

describe("security page: payment replay statements and their tests (#979)", () => {
  it("keeps the section and all six statements, with their values", () => {
    const section = replaySection(readPage()).toLowerCase();
    for (const statement of STATEMENTS) {
      for (const needle of statement.needles) {
        expect(
          section,
          `the ${statement.name} statement is missing "${needle}" from SECURITY.md`,
        ).toContain(needle.toLowerCase());
      }
    }
  });

  it("keeps the claim -> test table, and every cited test name still exists in its file", () => {
    const rows = parseTable(replaySection(readPage()));
    expect(rows.length, "the claim -> proof table has no parsable rows").toBeGreaterThanOrEqual(
      EXPECTED_ROWS.length,
    );

    for (const expected of EXPECTED_ROWS) {
      const row = rows.find((candidate) => candidate.claim === expected.claim);
      expect(row, `missing table row for claim: ${expected.claim}`).toBeDefined();
      expect(row!.file, `wrong test file for claim: ${expected.claim}`).toBe(expected.file);
      expect(row!.test, `wrong test name for claim: ${expected.claim}`).toBe(expected.test);
    }

    for (const row of rows) {
      const testFile = resolve(ROOT, row.file);
      expect(existsSync(testFile), `cited test file does not exist: ${row.file}`).toBe(true);
      const source = readFileSync(testFile, "utf8");
      const quoted = [
        `it("${row.test}"`,
        `it('${row.test}'`,
        `test("${row.test}"`,
        `test('${row.test}'`,
      ];
      expect(
        quoted.some((needle) => source.includes(needle)),
        `SECURITY.md cites "${row.test}" in ${row.file}, but that test name is not in the file`,
      ).toBe(true);
    }
  });

  it("states the per-isolate limit as a limit, not only as coverage", () => {
    const section = replaySection(readPage()).toLowerCase();
    // The covered case and the uncovered case must both be stated. A page that says only
    // "per-isolate memory" without the uncovered half reads as a stronger guarantee.
    expect(section).toContain("same app instance");
    expect(section).toContain("not covered");
    expect(section).toContain("restart");
    expect(section).toContain("another instance");
  });
});
