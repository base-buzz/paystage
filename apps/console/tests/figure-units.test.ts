import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/* The rule lives in `scripts/` next to the generator and the CLI, so the fixtures prove the exact
 * path CI runs rather than a second implementation in the test. */
// @ts-ignore -- untyped Node module shared with scripts/check-figure-units.mjs
import { NOT_ONE_UNIT, UNKNOWN_UNIT_ID, auditUnitColumns, publishedUnit, rowOf, rowsFor, unitIdOf } from "../../../scripts/lib/figure-units.mjs";
// @ts-ignore -- the generator is the oracle for "every registered column emits unitId per row"
import { buildRegister } from "../../../scripts/gen-figure-register.mjs";
// @ts-ignore -- the CLI's own audit, so the /compare/prices arm is the one CI runs
import { auditPriceComparison } from "../../../scripts/check-figure-units.mjs";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const REGISTER_FILE = join(ROOT, "apps/console/src/lib/figure-register.generated.json");
const FIXTURES = join(ROOT, "scripts/fixtures/figure-units");
const CHECK = join(ROOT, "scripts/check-figure-units.mjs");

function runFixture(name: string) {
  return spawnSync(process.execPath, [CHECK, "--fixture", join(FIXTURES, name)], { encoding: "utf8" });
}

function entry(overrides: Record<string, unknown>) {
  return {
    id: "fixture.figure",
    label: "Price",
    population: "one column",
    unit: "USD",
    unitId: "usd",
    rows: [{ key: "row-a", unitId: "usd" }],
    ...overrides,
  };
}

describe("a unit maps to an id, and an unknown unit is published rather than dropped (#1103)", () => {
  it("maps the register's units and the price page's units", () => {
    expect(unitIdOf("USD")).toBe("usd");
    expect(unitIdOf("usdc")).toBe("usdc");
    expect(unitIdOf("count")).toBe("count");
    expect(unitIdOf("share")).toBe("share");
    expect(unitIdOf("per month")).toBe("month");
    expect(unitIdOf("per query — one name screened")).toBe("query");
  });

  it("publishes an unknown unit as 'not published as one unit'", () => {
    expect(unitIdOf("furlongs per fortnight")).toBeNull();
    expect(publishedUnit("furlongs per fortnight")).toEqual({ unitId: UNKNOWN_UNIT_ID, unitLabel: NOT_ONE_UNIT });
    expect(rowOf({ key: "r", unit: "furlongs per fortnight" })).toEqual({
      key: "r",
      unitId: UNKNOWN_UNIT_ID,
      unit: "furlongs per fortnight",
      unitLabel: NOT_ONE_UNIT,
    });
  });

  it("keeps the row when the unit is unknown, instead of returning nothing", () => {
    const rows = rowsFor({ id: "fixture.unknown", unit: "furlongs per fortnight" }, 7);
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("fixture.unknown");
    expect(rows[0].unitId).toBe(UNKNOWN_UNIT_ID);
    expect(rows[0].unitLabel).toBe(NOT_ONE_UNIT);
  });

  it("publishes an unknown unit from the generator, with the original string kept", () => {
    const surface = {
      surface: "fixture",
      page: "/fixture",
      scanFiles: [],
      dataFile: "scripts/fixtures/figure-units/unknown-unit/data.json",
      context: () => ({ window: "fixture window", source: "fixture source" }),
      figures: [
        {
          id: "fixture.unknown.generated",
          field: "price",
          label: "Price in an unclassified unit",
          population: "one price",
          unit: "furlongs per fortnight",
        },
      ],
    };
    const { record } = buildRegister({ surfaces: [surface] });
    const published = record.figures[0];
    expect(published.unit).toBe(NOT_ONE_UNIT);
    expect(published.unitId).toBe(UNKNOWN_UNIT_ID);
    expect(published.unitSource).toBe("furlongs per fortnight");
    expect(published.rows).toEqual([
      expect.objectContaining({ unitId: UNKNOWN_UNIT_ID, unitLabel: NOT_ONE_UNIT }),
    ]);
  });

  it("marks a generated incomparable column and keeps each row's unit", () => {
    const surface = {
      surface: "fixture",
      page: "/fixture",
      scanFiles: [],
      dataFile: "scripts/fixtures/figure-units/unknown-unit/data.json",
      context: () => ({ window: "fixture window", source: "fixture source" }),
      figures: [
        {
          id: "fixture.incomparable.generated",
          field: "price",
          label: "Prices in two units, shown apart",
          population: "one price per unit",
          unit: "USD and USDC",
          incomparable: true,
          rows: () => [{ key: "a", unit: "USD" }, { key: "b", unit: "USDC" }],
        },
      ],
    };
    const { record } = buildRegister({ surfaces: [surface] });
    const published = record.figures[0];
    expect(published.incomparable).toBe(true);
    expect(published.rows.map((row: { unitId: string }) => row.unitId)).toEqual(["usd", "usdc"]);
    expect(published.rows.every((row: { rendersUnit?: boolean }) => row.rendersUnit === true)).toBe(true);
    expect(auditUnitColumns(record.figures)).toEqual([]);
  });

  it("refuses an incomparable column with no rows() function, rather than publishing it as one unit", () => {
    const surface = {
      surface: "fixture",
      page: "/fixture",
      scanFiles: [],
      dataFile: "scripts/fixtures/figure-units/unknown-unit/data.json",
      context: () => ({ window: "fixture window", source: "fixture source" }),
      figures: [
        {
          id: "fixture.incomparable.unrowsed",
          field: "price",
          label: "Prices in two units, no rows",
          population: "one price per unit",
          unit: "USD and USDC",
          incomparable: true,
        },
      ],
    };
    expect(() => buildRegister({ surfaces: [surface] })).toThrow(/incomparable columns need a rows\(\) function/);
  });
});

describe("the generator emits unitId per row for every registered column (#1103)", () => {
  it("re-derives the committed register and every column has unit plus rows with unitId", () => {
    const built = buildRegister();
    expect(built.text).toBe(readFileSync(REGISTER_FILE, "utf8"));
    expect(built.record.figures.length).toBeGreaterThan(0);
    for (const figure of built.record.figures) {
      expect(typeof figure.unit, `${figure.id} has no unit`).toBe("string");
      expect(figure.unit.trim(), `${figure.id} has a blank unit`).not.toBe("");
      expect(Array.isArray(figure.rows), `${figure.id} has no rows`).toBe(true);
      expect(figure.rows.length, `${figure.id} has no rows`).toBeGreaterThan(0);
      for (const row of figure.rows) {
        expect(typeof row.unitId, `${figure.id}/${row.key} has no unitId`).toBe("string");
        expect(row.unitId.trim(), `${figure.id}/${row.key} has a blank unitId`).not.toBe("");
      }
    }
  });

  it("carries optional incomparable and per-row units through, and no mixed column passes without it", () => {
    const incomparable = {
      id: "fixture.incomparable",
      unit: "USD and USDC",
      incomparable: true,
      rows: () => [{ key: "a", unit: "USD" }, { key: "b", unit: "USDC" }],
    };
    const rows = rowsFor(incomparable, null);
    expect(rows).toEqual([
      { key: "a", unitId: "usd", unit: "USD", rendersUnit: true },
      { key: "b", unitId: "usdc", unit: "USDC", rendersUnit: true },
    ]);
    expect(
      auditUnitColumns([entry({ id: "ok", incomparable: true, rows })]),
    ).toEqual([]);
    expect(auditUnitColumns([entry({ id: "mixed", rows })])).toEqual([
      expect.stringContaining("2 units in one column (usd, usdc)"),
    ]);
  });
});

describe("the mixed-unit rule fails and passes at the CLI with fixture exit codes (#1103)", () => {
  it("exits 10 on a column carrying usd and usdc without incomparable", () => {
    const result = runFixture("mixed-usd-usdc");
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("2 units in one column (usd, usdc)");
  });

  it("exits 0 on a declared incomparable column whose rows each render a unit", () => {
    const result = runFixture("incomparable-per-row");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("2 row(s)");
  });

  it("exits 10 when an incomparable row does not render its unit", () => {
    const result = runFixture("incomparable-missing-unit");
    expect(result.status).toBe(10);
    expect(result.stderr).toContain("incomparable row 2 does not render its unit");
  });

  it("exits 0 for an unknown unit and publishes it as 'not published as one unit'", () => {
    const result = runFixture("unknown-unit");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("1 row(s) not published as one unit");
  });
});

describe("/compare/prices stays green under the same rule (#1103)", () => {
  it("the committed price comparison has one unit per product column and a rendered unit on every incomparable row", () => {
    const inputs = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/price-comparison.json"), "utf8"));
    expect(auditPriceComparison(inputs)).toEqual([]);
  });

  it("fails a product whose vendor price is in another unit", () => {
    const inputs = {
      products: [
        {
          id: "court-documents",
          unitId: "document",
          our: { unitId: "document" },
          vendors: [
            { id: "a", unitId: "document" },
            { id: "b", unitId: "month" },
          ],
        },
      ],
      incomparable: [],
    };
    expect(auditPriceComparison(inputs)).toEqual([expect.stringContaining("2 unit(s) in one product column")]);
  });
});

describe("the real tree passes the whole rule (#1103)", () => {
  it("has no mixed column without incomparable and no unrendered incomparable row", () => {
    const register = JSON.parse(readFileSync(REGISTER_FILE, "utf8"));
    expect(auditUnitColumns(register.figures)).toEqual([]);
  });
});
