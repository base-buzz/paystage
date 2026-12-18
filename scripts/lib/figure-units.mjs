/**
 * Units, unit ids and the mixed-unit refusal (#1103).
 *
 * #966 made `/compare/prices` structural: every price carries a `unitId`, `unitGroup()` refuses a
 * member whose unit differs from its column, and `groups()` is the page's only path to rows. #1101's
 * figures register carries one `unit` per *entry*, so a column whose *rows* mix units under one
 * entry would still pass. This module is the shared rule that closes that hole:
 *
 *  - the generator emits a `unitId` for every row of every registered column (`rowsFor`);
 *  - a column with two or more distinct `unitId`s is a defect unless it is declared
 *    `incomparable: true`;
 *  - an `incomparable` column may hold mixed units only when every row renders its own unit;
 *  - a unit we cannot map is never dropped: it is published as "not published as one unit".
 *
 * The check (`scripts/check-figure-units.mjs`) and the test suite import these functions, so the
 * rule is exercised in one place instead of being re-implemented by the CLI.
 */

/** The id used when a unit cannot be mapped; it is a unit id, not a missing value. */
export const UNKNOWN_UNIT_ID = "unknown";

/** The sentence an unmapped unit is published as. Never a blank, never a dropped row. */
export const NOT_ONE_UNIT = "not published as one unit";

/**
 * Display unit → machine id. The display strings are the ones the register and the price
 * comparison already publish; `unitId` is what equality is tested on.
 */
const UNIT_IDS = new Map([
  ["usd", "usd"],
  ["usdc", "usdc"],
  ["count", "count"],
  ["share", "share"],
  ["bytes", "bytes"],
  ["per document", "document"],
  ["document", "document"],
  ["per resolved entity", "entity"],
  ["entity", "entity"],
  ["per query — one name screened", "query"],
  ["per query - one name screened", "query"],
  ["query", "query"],
  ["per page", "page"],
  ["page", "page"],
  ["per month", "month"],
  ["month", "month"],
  ["per user per month", "user-month"],
  ["user-month", "user-month"],
]);

/** `"USD"` → `"usd"`; an unmapped unit → `null` (the caller must publish `NOT_ONE_UNIT`). */
export function unitIdOf(unit) {
  if (typeof unit !== "string") return null;
  return UNIT_IDS.get(unit.trim().toLowerCase()) ?? null;
}

/**
 * The unit a row publishes. A known unit keeps its display text and gets an id; an unknown one is
 * published as `NOT_ONE_UNIT` with `UNKNOWN_UNIT_ID`, so the row survives the mapping.
 */
export function publishedUnit(unit) {
  const unitId = unitIdOf(unit);
  if (unitId) return { unitId, unitLabel: unit.trim() };
  return { unitId: UNKNOWN_UNIT_ID, unitLabel: NOT_ONE_UNIT };
}

/**
 * One row of one registered column. `key` names the row, `unitId` is what the column is checked
 * on, and `rendersUnit` is set only for an `incomparable` column, whose rows must each show their
 * unit. An unknown unit carries `unitLabel: NOT_ONE_UNIT`; the row is returned either way.
 */
export function rowOf({ key, unit, incomparable = false }) {
  const hasUnit = typeof unit === "string" && unit.trim() !== "";
  const published = publishedUnit(hasUnit ? unit : undefined);
  const row = { key, unitId: published.unitId };
  if (hasUnit) row.unit = unit.trim();
  if (published.unitId === UNKNOWN_UNIT_ID) row.unitLabel = published.unitLabel;
  if (incomparable) row.rendersUnit = hasUnit;
  return row;
}

/**
 * The rows a figure entry carries. A definition may supply its own `rows()` (a function over the
 * resolved value or the data file); otherwise the column itself is the one row, which is what a
 * scalar published figure is. Every row goes through `rowOf`, so no row can omit its unitId.
 */
export function rowsFor(figure, value) {
  const raw = typeof figure.rows === "function" ? figure.rows(value) : [{ key: figure.id, value }];
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error(`figure-register: ${figure.id}: rows must be a non-empty array`);
  }
  return raw.map((row, index) => {
    const source = row ?? {};
    const unit =
      typeof figure.rowUnit === "function" ? figure.rowUnit(source) : (source.unit ?? figure.unit);
    return rowOf({
      key: source.key ?? `${figure.id}#${index + 1}`,
      unit,
      incomparable: figure.incomparable === true,
    });
  });
}

/**
 * The whole rule, as problems. `entries` are register entries with `rows`; empty means green.
 *
 * This is exported so `check-figure-units.mjs` and `apps/console/tests/figure-units.test.ts` run the
 * same code. It does not throw: the CLI decides the exit code, and the fixture proves it.
 */
export function auditUnitColumns(entries) {
  const problems = [];
  for (const entry of entries) {
    const id = entry?.id ?? entry?.label ?? "unnamed column";
    if (typeof entry?.unit !== "string" || entry.unit.trim() === "") {
      problems.push(`${id}: no unit — every registered column carries the unit its rows are published in`);
    }
    if (!Array.isArray(entry?.rows) || entry.rows.length === 0) {
      problems.push(`${id}: no rows — a column with no rows cannot prove its unit`);
      continue;
    }

    const unitIds = new Set();
    entry.rows.forEach((row, index) => {
      const where = `${id}: row ${index + 1}`;
      if (typeof row?.unitId !== "string" || row.unitId.trim() === "") {
        problems.push(`${where} has no unitId — a unit may not be dropped`);
        return;
      }
      unitIds.add(row.unitId);
      if (row.unitId === UNKNOWN_UNIT_ID && row.unitLabel !== NOT_ONE_UNIT) {
        problems.push(`${where} has an unknown unit that is not published as "${NOT_ONE_UNIT}"`);
      }
    });

    if (unitIds.size > 1 && entry.incomparable !== true) {
      problems.push(
        `${id}: ${unitIds.size} units in one column (${[...unitIds].sort().join(", ")}) — ` +
          `a mixed-unit column must be marked incomparable: true and render each row's unit`,
      );
    }

    if (entry.incomparable === true) {
      entry.rows.forEach((row, index) => {
        const where = `${id}: incomparable row ${index + 1}`;
        const unitText = typeof row?.unit === "string" ? row.unit.trim() : "";
        if (unitText === "" || row?.rendersUnit !== true) {
          problems.push(`${where} does not render its unit`);
        }
      });
    }
  }
  return problems;
}

/** Rows across a register whose unit is published as `NOT_ONE_UNIT`. */
export function unknownUnitRows(entries) {
  return entries.flatMap((entry) => (entry.rows ?? []).filter((row) => row?.unitId === UNKNOWN_UNIT_ID));
}
