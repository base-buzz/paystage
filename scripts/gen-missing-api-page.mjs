#!/usr/bin/env node
/**
 * Render `apps/intel402/missing-api.html` from the missing-API report (#1018, #1067).
 *
 * The report is a JSON document (`/work/ops/docs/state/missing-api.json`, row #662): 106 businesses
 * with valuable public data and no self-serve API, ranked by a **paid-wrapper demand proxy** — never
 * a request log. The page is plain HTML with no build step, so the only thing that keeps it honest is
 * that it is rendered from the JSON and checked back against it.
 *
 *   node scripts/gen-missing-api-page.mjs           # write apps/intel402/missing-api.html (+ console copy)
 *   node scripts/gen-missing-api-page.mjs --check   # exit 1 when the committed page differs from a fresh render
 *
 * The source is outside the repo (the ops volume), so a CI runner cannot see it. `--check` therefore
 * skips with exit 0 when the source is absent; with a source mounted it re-renders in memory and
 * refuses a page that lags the data, naming the row, the field and the first differing line.
 *
 * Per-row probe truth (#1067): a row renders the paths its own `detection` records — four paths when
 * `apiProbe` names four, `/openapi.json` when only `detection.openapi` was recorded, `not probed
 * (gate)` behind a 401/403 gate, and `not recorded` when there is no probe record. A one-path row
 * answers `not found at /openapi.json on <date>`, never `at these paths`.
 *
 *   MISSING_API_JSON         source path   (default /work/ops/docs/state/missing-api.json)
 *   MISSING_API_OUT          output path   (default apps/intel402/missing-api.html)
 *   MISSING_API_CONSOLE_OUT  console copy  (default apps/console/public/intel402-static/missing-api.html)
 *
 * Exit 0 written / in step / skipped · 1 out of step or page missing · 2 the source is absent (write)
 * or unreadable/invalid.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { renderPage, reportDrift, validateReport } from "./lib/missing-api-page.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE = "/work/ops/docs/state/missing-api.json";
const DEFAULT_OUT = join(ROOT, "apps/intel402/missing-api.html");
const DEFAULT_CONSOLE_OUT = join(ROOT, "apps/console/public/intel402-static/missing-api.html");

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(name);
const valueOf = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};

const MODE = hasFlag("--write") ? "write" : hasFlag("--check") ? "check" : "write";
const JSON_OUT = hasFlag("--json");
const SOURCE_ARG = valueOf("--source") ?? process.env.MISSING_API_JSON;
const SOURCE = resolve(SOURCE_ARG ?? DEFAULT_SOURCE);
const OUT_ARG = valueOf("--out") ?? process.env.MISSING_API_OUT;
const OUT = resolve(OUT_ARG ?? DEFAULT_OUT);
const CONSOLE_OUT = resolve(valueOf("--console-out") ?? process.env.MISSING_API_CONSOLE_OUT ?? DEFAULT_CONSOLE_OUT);
const ALSO_CONSOLE = !OUT_ARG && !hasFlag("--no-console");

const emit = (payload, code) => {
  if (JSON_OUT) console.log(JSON.stringify(payload));
  process.exit(code);
};

function fail(code, error, extra = {}) {
  if (JSON_OUT) console.log(JSON.stringify({ ok: false, mode: MODE, source: SOURCE, out: OUT, error, ...extra }));
  else console.error(`missing-api-page: ${error}`);
  process.exit(code);
}

if (hasFlag("--help") || hasFlag("-h")) {
  console.log(
    "usage: node scripts/gen-missing-api-page.mjs [--write|--check] [--json] [--source <json>] [--out <html>] [--console-out <html>]\n" +
      "  --write  render the page from the JSON (default; also updates the console copy unless --out is given)\n" +
      "  --check  exit 1 when the committed page differs from a fresh render; skips (exit 0) when no source is mounted\n" +
      "  --json   print a machine-readable result instead of prose\n",
  );
  process.exit(0);
}

if (!existsSync(SOURCE)) {
  if (MODE === "check") {
    if (JSON_OUT) emit({ ok: true, mode: "check", skipped: true, source: SOURCE, out: OUT, reason: "no source JSON mounted" }, 0);
    console.log(`missing-api-page: skipped — no source JSON at ${SOURCE}`);
    process.exit(0);
  }
  fail(2, `no source JSON at ${SOURCE} — pass --source or set MISSING_API_JSON`);
}

let report;
try {
  report = JSON.parse(readFileSync(SOURCE, "utf8"));
} catch (error) {
  fail(2, `${SOURCE} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
}

const problems = validateReport(report);
if (problems.length > 0) {
  if (!JSON_OUT) {
    for (const problem of problems.slice(0, 20)) console.error(`  FAIL  ${problem}`);
    if (problems.length > 20) console.error(`  … and ${problems.length - 20} more`);
  }
  fail(2, `${SOURCE} does not have the shape the page renders (${problemCount(problems)} problem(s))`, { problems });
}

const html = renderPage(report);
const summary = {
  rows: report.rows.length,
  generatedAt: report.generatedAt,
  sourceRow: report.row,
  bytes: Buffer.byteLength(html),
};

const targets = [OUT];
if (ALSO_CONSOLE) targets.push(CONSOLE_OUT);

if (MODE === "check") {
  for (const target of targets) {
    if (!existsSync(target)) {
      if (target === CONSOLE_OUT && !ALSO_CONSOLE) continue;
      fail(1, `the page is missing at ${target} — run \`node scripts/gen-missing-api-page.mjs\``, summary);
    }
    let committed;
    try {
      committed = readFileSync(target, "utf8");
    } catch (error) {
      fail(2, `cannot read the committed page at ${target} (${error instanceof Error ? error.message : String(error)})`, summary);
    }
    if (committed === html) continue;
    const drift = reportDrift(html, committed);
    if (JSON_OUT) {
      emit(
        {
          ok: false,
          mode: "check",
          source: SOURCE,
          out: target,
          ...summary,
          firstDifferingLine: drift.firstDifferingLine,
          row: drift.row,
          field: drift.field,
          pageLine: drift.committedLine,
          renderedLine: drift.expectedLine,
        },
        1,
      );
    }
    console.error(`missing-api-page: ${target} has drifted from the JSON — run \`node scripts/gen-missing-api-page.mjs --write\`.`);
    console.error(`  first differing line: ${drift.firstDifferingLine}`);
    console.error(`  row: ${drift.row ?? "not inside the rows table"}`);
    console.error(`  field: ${drift.field ?? "not a row cell (head, prose, caveat or footer)"}`);
    if (drift.field) {
      console.error(`  page has:  ${drift.pageCell === undefined ? "(no such cell)" : clip(`<td data-label="${drift.field}">${drift.pageCell}</td>`)}`);
      console.error(`  json gives: ${drift.jsonCell === undefined ? "(no such cell)" : clip(`<td data-label="${drift.field}">${drift.jsonCell}</td>`)}`);
    } else {
      console.error(`  page has:  ${drift.committedLine ?? "(end of file)"}`);
      console.error(`  json gives: ${drift.expectedLine ?? "(end of file)"}`);
    }
    if (drift.expectedLines !== drift.committedLines) {
      console.error(`  line count: page ${drift.committedLines}, rendered ${drift.expectedLines}`);
    }
    process.exit(1);
  }
  if (JSON_OUT) emit({ ok: true, mode: "check", source: SOURCE, out: OUT, ...summary }, 0);
  console.log(`missing-api-page: in step — ${summary.rows} rows, generated ${summary.generatedAt}, row ${summary.sourceRow}, ${summary.bytes} bytes`);
  process.exit(0);
}

for (const target of targets) {
  mkdirSync(dirname(target), { recursive: true });
  try {
    writeFileSync(target, html);
  } catch (error) {
    fail(2, `cannot write the page at ${target} (${error instanceof Error ? error.message : String(error)})`, summary);
  }
}
if (JSON_OUT) emit({ ok: true, mode: "write", source: SOURCE, out: OUT, ...summary }, 0);
console.log(`missing-api-page: wrote ${targets.length === 1 ? OUT : `${OUT} (and console copy)`} — ${summary.rows} rows, generated ${summary.generatedAt}, row ${summary.sourceRow}, ${summary.bytes} bytes`);

function clip(line, max = 220) {
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
function problemCount(list) {
  return list.length;
}
