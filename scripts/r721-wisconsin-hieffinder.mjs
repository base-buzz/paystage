/**
 * The Wisconsin pilot's parser (#721), built from the columns the state actually publishes.
 *
 * `HeirFinderCD.xlsx` carries 14 sheets whose column order differs sheet to sheet, so R69 parsed each sheet against its own
 * header row. This module is the reusable half of that: given rows already keyed by the published headers — a CSV export of
 * a sheet, or the rows an xlsx reader hands back — it derives the figures the price page publishes:
 *
 *   - **property rows** — every row;
 *   - **distinct owners** — `LastName + FirstName + ZIP`, normalised (the file's own owner key, from its own columns);
 *   - **rows carrying a parseable amount**, their **total**, **median** and **p90**.
 *
 * Two conventions are reported for the percentiles instead of one being assumed: **nearest-rank** (a value that appears in
 * the file) and **linear interpolation**. R69 does not state which it used, so the parser prints both and no page claims a
 * convention it cannot show.
 *
 *   node scripts/r721-wisconsin-hieffinder.mjs --csv <export.csv> [--json]
 *
 * The 66 MB workbook is not in this repo and CI must not download it, so the committed fixture
 * (`scripts/fixtures/r721-wisconsin-sample.csv`) is what proves the arithmetic. Re-running the parser against the real
 * export is an explicit, manual step — the figures published on the price page come from the committed transcription, and
 * this parser is how the next row re-derives them.
 */
import { readFileSync } from "node:fs";

/** The published columns, in the order R69 read them from the file's header row. */
export const PUBLISHED_COLUMNS = [
  "Year",
  "Property ID",
  "LastName",
  "FirstName",
  "MI",
  "Address 1",
  "Address 2",
  "City",
  "State",
  "Zip",
  "Amount",
  "Property Type",
  "Holder",
  "Submitted Date",
];

const normalizeHeader = (header) => header.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The header a sheet must carry before any figure can be derived from it. */
export const REQUIRED_COLUMNS = ["lastname", "firstname", "zip", "amount"];

/** RFC-4180-style parser: quoted fields, doubled quotes, CRLF or LF, a header row. */
export function parseCsv(text) {
  const rows = [];
  let field = "";
  let row = [];
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  if (rows.length === 0) return { columns: [], rows: [] };

  const columns = rows[0].map((header) => header.trim());
  const keys = columns.map(normalizeHeader);
  return {
    columns,
    rows: rows.slice(1).map((cells) => Object.fromEntries(keys.map((key, index) => [key, (cells[index] ?? "").trim()]))),
  };
}

/** `$1,595.00` → 1595; a blank, a dash or a word → null. Never `0` for "unparseable", because those are different facts. */
export function parseAmount(raw) {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw).replace(/[$,\s]/g, "");
  if (cleaned === "" || !/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

const ownerKey = (row) =>
  [row.lastname, row.firstname, row.zip]
    .map((part) => (part ?? "").trim().toUpperCase().replace(/\s+/g, " "))
    .join("|");

const percentile = (sorted, p) => {
  if (sorted.length === 0) throw new Error("percentile: no values — a percentile of nothing is undefined, not 0");
  const rank = Math.ceil(p * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
};

const interpolated = (sorted, p) => {
  if (sorted.length === 0) throw new Error("interpolated: no values — a percentile of nothing is undefined, not 0");
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
};

const round2 = (value) => Math.round(value * 100) / 100;

/**
 * Derive every figure the price page publishes from one sheet's rows. Refuses a missing owner column rather than deriving
 * a distinct-owner count from less than the file's own key.
 */
export function summarize(rows, columns) {
  if (!Array.isArray(rows)) throw new Error("summarize: rows must be an array");
  const missing = REQUIRED_COLUMNS.filter((column) => !Array.isArray(columns) || !columns.includes(column));
  if (missing.length > 0) {
    throw new Error(`summarize: the sheet is missing ${missing.join(", ")} — the owner key and amount come from those columns`);
  }

  const amounts = [];
  const owners = new Set();
  for (const row of rows) {
    owners.add(ownerKey(row));
    const amount = parseAmount(row.amount);
    if (amount !== null) amounts.push(amount);
  }
  amounts.sort((a, b) => a - b);

  return {
    propertyRows: rows.length,
    distinctOwners: owners.size,
    rowsWithAmount: amounts.length,
    rowsWithoutAmount: rows.length - amounts.length,
    totalAmountUsd: round2(amounts.reduce((sum, value) => sum + value, 0)),
    median: {
      nearestRank: amounts.length ? round2(percentile(amounts, 0.5)) : null,
      interpolated: amounts.length ? round2(interpolated(amounts, 0.5)) : null,
    },
    p90: {
      nearestRank: amounts.length ? round2(percentile(amounts, 0.9)) : null,
      interpolated: amounts.length ? round2(interpolated(amounts, 0.9)) : null,
    },
    ownerKey: "LastName + FirstName + ZIP, upper-cased and whitespace-collapsed",
  };
}

/** Read an export and summarise it. Throws on a missing file or missing columns; never returns a made-up zero. */
export function summarizeCsvFile(path) {
  const { columns, rows } = parseCsv(readFileSync(path, "utf8"));
  return { columns, ...summarize(rows, columns.map(normalizeHeader)) };
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  const args = process.argv.slice(2);
  const csvFlag = args.indexOf("--csv");
  if (csvFlag < 0 || !args[csvFlag + 1]) {
    console.error("usage: node scripts/r721-wisconsin-hieffinder.mjs --csv <export.csv> [--json]");
    process.exit(2);
  }
  try {
    const summary = summarizeCsvFile(args[csvFlag + 1]);
    if (args.includes("--json")) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `HeirFinder export · ${summary.propertyRows.toLocaleString("en-US")} rows · ${summary.distinctOwners.toLocaleString("en-US")} distinct owners · ${summary.rowsWithAmount.toLocaleString("en-US")} with an amount · total $${summary.totalAmountUsd.toLocaleString("en-US")} · median $${summary.median.nearestRank} (nearest-rank) / $${summary.median.interpolated} (interpolated) · p90 $${summary.p90.nearestRank} / $${summary.p90.interpolated}`,
      );
    }
  } catch (error) {
    console.error(`r721-wisconsin-hieffinder: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}
