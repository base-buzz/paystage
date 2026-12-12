#!/usr/bin/env node
/**
 * Render `apps/intel402/missing-api.html` from the missing-API report (#1049).
 *
 * The report is a JSON document (`/work/ops/docs/state/missing-api.json`, row #662): 106 businesses
 * with valuable public data and no self-serve API, ranked by a **paid-wrapper demand proxy** — never a
 * request log. The page is plain HTML with no build step like the rest of `apps/intel402`, so the only
 * thing that keeps it honest is that it is *rendered from the JSON* and checked back against it.
 *
 *   node scripts/gen-missing-api-page.mjs           # write the page
 *   node scripts/gen-missing-api-page.mjs --check   # exit 1 when the committed page differs from a fresh render
 *
 * The source is outside the repo (the ops volume), so a CI runner cannot see it. `--check` therefore
 * degrades exactly like the other `gen-*.mjs` checks: with no source it prints a skip line and exits 0,
 * because the committed page is all a GitHub checkout has. With a source mounted it re-renders in memory
 * and refuses a page that lags the data, naming the row, the field and the first differing line.
 *
 *   MISSING_API_JSON   source path   (default /work/ops/docs/state/missing-api.json)
 *   MISSING_API_OUT    output path   (default apps/intel402/missing-api.html)
 *
 * Exit 0 written / in step / skipped · 1 out of step or page missing · 2 the source is absent (write)
 * or unreadable/invalid.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SOURCE = "/work/ops/docs/state/missing-api.json";
const DEFAULT_OUT = resolve(ROOT, "apps/intel402/missing-api.html");

const CHECK = process.argv.includes("--check");
const SOURCE = process.env.MISSING_API_JSON ? resolve(process.env.MISSING_API_JSON) : DEFAULT_SOURCE;
const OUT = process.env.MISSING_API_OUT ? resolve(process.env.MISSING_API_OUT) : DEFAULT_OUT;

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

/* ---------------------------------------------------------------------------------------------------------------
 * Rendering. The page is deterministic: same JSON bytes in, same HTML bytes out. There is no "now" in the
 * output — the only date on the page is the report's own `generatedAt`.
 * ------------------------------------------------------------------------------------------------------------- */

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatInt = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

function formatUsd(value) {
  const [whole, cents] = Number(value).toFixed(2).split(".");
  return `$${formatInt(whole)}.${cents}`;
}

/** Every page on the site carries the same head, header and footer; this page joins it unchanged. */
function renderHead({ title, description, canonical }) {
  return `<!doctype html>
<html lang="en">
<head>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <meta name="theme-color" content="#0B1020">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="${escapeHtml(canonical)}">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${escapeHtml(canonical)}">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-inner">
    <a class="brand" href="/" aria-label="intel402 home">intel402<span aria-hidden="true">.</span></a>
    <nav class="site-nav" aria-label="Primary">
      <a href="/seller">Seller</a>
      <a href="/category">Category</a>
      <a href="/cost">Cost</a>
      <a href="/pricing">Pricing</a>
      <a href="/quickstart">Quickstart</a>
      <a href="/method">Method</a>
      <a href="/status">Status</a>
    </nav>
  </div>
</header>`;
}

const FOOTER = `<footer class="site-footer">
  <div class="wrap footer-grid">
    <div class="footer-brand">
      <a class="brand" href="/">intel402<span aria-hidden="true">.</span></a>
      <p>Intelligence about x402 sellers, bought one call at a time. Part of the <a href="https://paystage.xyz">PayStage</a> project.</p>
    </div>
    <div>
      <h2>Routes</h2>
      <ul>
        <li><a href="/seller">Seller · $0.02</a></li>
        <li><a href="/category">Category · $0.03</a></li>
        <li><a href="/cost">Cost · $0.01</a></li>
        <li><a href="/pricing">Pricing</a></li>
      </ul>
    </div>
    <div>
      <h2>Site</h2>
      <ul>
        <li><a href="/quickstart">Quickstart</a></li>
        <li><a href="/method">Method</a></li>
        <li><a href="/status">Status</a></li>
        <li><a href="/">Home</a></li>
      </ul>
    </div>
    <div>
      <h2>Machine &amp; legal</h2>
      <ul>
        <li><a href="/llms.txt">llms.txt</a></li>
        <li><a href="/sitemap.xml">sitemap.xml</a></li>
        <li><a href="/.well-known/security.txt">security.txt</a></li>
        <li><a href="/terms">Terms</a></li>
        <li><a href="/privacy">Privacy</a></li>
      </ul>
    </div>
  </div>
  <div class="wrap footer-base">
    <p data-network-coverage="intel402.prices" data-coverage-kind="base-only">Prices 2¢ / 3¢ / 1¢ per call. Base only (eip155:8453), paid in USDC via x402. No account, no API key.</p>
    <p>© 2026 the project team.</p>
  </div>
</footer>
</body>
</html>
`;

/** The proxy wording, read from the data rather than typed twice. */
function proxyWording(rows) {
  return [...new Set(rows.map((row) => String(row.demand.proxy)))].join(" · ");
}

function renderPage(report) {
  const rows = report.rows;
  const generatedAt = String(report.generatedAt);
  const sourceRow = String(report.row);
  const proxy = proxyWording(rows);
  const unit = [...new Set(rows.map((row) => String(row.demand.hitsUnit)))].join(" · ");
  const question = report.question ? String(report.question) : "";
  const definition = report.demandSource?.proxy?.definition ? String(report.demandSource.proxy.definition) : "";
  const perRequestLog = report.demandSource?.perRequestLog ? String(report.demandSource.perRequestLog) : "";

  const title = "Missing API — intel402";
  const description = `${rows.length} businesses with valuable public data and no self-serve API, ranked by domain paid-wrapper demand. Report generated ${generatedAt} from row ${sourceRow}.`;
  const lead = question
    ? escapeHtml(question)
    : `${rows.length} businesses with valuable public data and no self-serve API, ranked by a paid-wrapper demand proxy.`;

  const rowLines = rows.map((row) => {
    const landing = new URL(String(row.landing));
    const landingHost = landing.hostname.replace(/^www\./, "");
    return (
      `        <tr data-rank="${Number(row.rank)}" data-host="${escapeHtml(row.host)}">` +
      `<td data-field="rank" class="num">${Number(row.rank)}</td>` +
      `<td data-field="host"><strong>${escapeHtml(row.host)}</strong><br><span class="muted">${escapeHtml(row.name)}</span></td>` +
      `<td data-field="category">${escapeHtml(row.category)}</td>` +
      `<td data-field="dataset">${escapeHtml(row.dataset)}</td>` +
      `<td data-field="ease" class="num">${escapeHtml(row.ease)}</td>` +
      `<td data-field="demand" class="num">${formatInt(row.demand.hits)} <span class="muted">${escapeHtml(row.demand.hitsUnit)}</span><br><span class="muted">upper bound ${formatUsd(row.demand.upperBoundUsd7d)} / 7d</span></td>` +
      `<td data-field="landing"><a href="${escapeHtml(row.landing)}" rel="noopener">${escapeHtml(landingHost)}</a></td>` +
      `</tr>`
    );
  });

  const caveatLines = report.caveats.map((caveat) => `    <li>${escapeHtml(caveat)}</li>`);

  return `${renderHead({ title, description, canonical: "https://intel402.xyz/missing-api" })}
<main id="main" class="wrap">
<section class="page-head">
  <p class="eyebrow">Missing API</p>
  <h1>${rows.length} businesses with valuable public data and no self-serve API.</h1>
  <p class="lead">${lead}</p>
</section>

<div class="stat-strip">
  <span>Report generated <strong>${escapeHtml(generatedAt)}</strong></span>
  <span>Source row <strong>${escapeHtml(sourceRow)}</strong></span>
  <span><strong>${rows.length}</strong> rows</span>
  <span>Demand proxy <strong>${escapeHtml(proxy)}</strong></span>
</div>

<h2>What the numbers are</h2>
<p>The demand figure is <strong>${escapeHtml(proxy)}</strong>. It is a paid-wrapper estimate: for the candidate data domain, the number of distinct agents that paid an x402 seller serving that same domain, with the whole-seller 7-day USDC income as an upper bound. It is <strong>not</strong> a request log and it is not a count of requests to these businesses.</p>
<p>The unit is <code>${escapeHtml(unit)}</code>.${definition ? ` ${escapeHtml(definition)}` : ""}</p>
<p>No per-request demand log exists${perRequestLog ? ` (<code>${escapeHtml(perRequestLog)}</code>)` : ""}. A zero means no paid wrapper was observed for that domain; it is not evidence that no agent wants the data, and a low rank is not a judgement of a registry's value.</p>
<p>This page is rendered from <code>docs/state/missing-api.json</code> by <code>scripts/gen-missing-api-page.mjs</code>; it is not hand-edited. The report's own date is <code>${escapeHtml(generatedAt)}</code>, its source row is <code>${escapeHtml(sourceRow)}</code>, and its <code>--check</code> fails when these bytes differ from a fresh render of that JSON. The live intel402 API is at <code>https://api.paystage.xyz/v1/intel402</code>.</p>

<h2>Caveats, verbatim from the report</h2>
<ul>
${caveatLines.join("\n")}
</ul>

<h2>All ${rows.length} rows</h2>
<div class="table-wrap">
<table>
  <thead><tr><th>#</th><th>Host / name</th><th>Category</th><th>Dataset</th><th>Ease</th><th>Demand · ${escapeHtml(proxy)}</th><th>Landing</th></tr></thead>
  <tbody>
${rowLines.join("\n")}
  </tbody>
</table>
</div>
<p class="muted">Each demand cell carries the figure and its unit (<code>${escapeHtml(unit)}</code>); the upper bound is the whole-seller 7-day USDC income, which double-counts shared sellers. The landing link opens the marketplace page the report recorded, not an API.</p>
</main>
${FOOTER}`;
}

/* ---------------------------------------------------------------------------------------------------------------
 * Validation. A missing field would otherwise render as "undefined" and publish a broken row; refuse instead.
 * ------------------------------------------------------------------------------------------------------------- */

function validateReport(report) {
  const problems = [];
  if (report === null || typeof report !== "object" || Array.isArray(report)) return ["the report is not a JSON object"];
  if (typeof report.generatedAt !== "string" || !Number.isFinite(Date.parse(report.generatedAt))) {
    problems.push("generatedAt is missing or not a parseable date");
  }
  if (typeof report.row !== "string" && typeof report.row !== "number") problems.push("row is missing");
  if (!Array.isArray(report.rows) || report.rows.length === 0) problems.push("rows is missing or empty");
  if (!Array.isArray(report.caveats)) problems.push("caveats is missing");
  for (const [index, row] of (report.rows ?? []).entries()) {
    const label = `rows[${index}]`;
    if (row === null || typeof row !== "object") {
      problems.push(`${label} is not an object`);
      continue;
    }
    if (!Number.isInteger(row.rank)) problems.push(`${label}.rank is not an integer`);
    for (const field of ["host", "name", "category", "dataset", "ease", "landing"]) {
      if (typeof row[field] !== "string" || row[field].length === 0) problems.push(`${label}.${field} is missing or empty`);
    }
    if (typeof row.landing === "string") {
      try {
        const url = new URL(row.landing);
        if (url.protocol !== "https:" && url.protocol !== "http:") problems.push(`${label}.landing is not an http(s) URL`);
      } catch {
        problems.push(`${label}.landing is not a parseable URL`);
      }
    }
    const demand = row.demand;
    if (demand === null || typeof demand !== "object") {
      problems.push(`${label}.demand is missing`);
      continue;
    }
    if (!Number.isFinite(demand.hits)) problems.push(`${label}.demand.hits is not a number`);
    if (typeof demand.hitsUnit !== "string" || demand.hitsUnit.length === 0) problems.push(`${label}.demand.hitsUnit is missing`);
    if (typeof demand.proxy !== "string" || demand.proxy.length === 0) problems.push(`${label}.demand.proxy is missing`);
    if (!Number.isFinite(demand.upperBoundUsd7d)) problems.push(`${label}.demand.upperBoundUsd7d is not a number`);
  }
  return problems;
}

/* ---------------------------------------------------------------------------------------------------------------
 * Drift report. The row/field/lines are named so the failure says what to re-render, not just "differs".
 * ------------------------------------------------------------------------------------------------------------- */

const clip = (line, max = 220) => (line.length > max ? `${line.slice(0, max)}…` : line);

const cellsOf = (line) => [...line.matchAll(/<td data-field="([a-z]+)"[^>]*>([\s\S]*?)<\/td>/g)].map((match) => [match[1], match[2]]);

function rowMarkerOf(lines, at) {
  for (let index = Math.min(at, lines.length - 1); index >= 0; index -= 1) {
    const match = /<tr data-rank="(\d+)" data-host="([^"]*)"/.exec(lines[index]);
    if (match) return { rank: match[1], host: match[2] };
  }
  return null;
}

function firstDifferingField(expectedLine, committedLine) {
  const expectedCells = cellsOf(expectedLine);
  const committedCells = cellsOf(committedLine);
  for (let index = 0; index < Math.max(expectedCells.length, committedCells.length); index += 1) {
    const expectedCell = expectedCells[index];
    const committedCell = committedCells[index];
    if (!expectedCell || !committedCell) return expectedCell?.[0] ?? committedCell?.[0] ?? null;
    if (expectedCell[0] !== committedCell[0] || expectedCell[1] !== committedCell[1]) return expectedCell[0];
  }
  return null;
}

function reportDrift(expected, committed) {
  const expectedLines = expected.split("\n");
  const committedLines = committed.split("\n");
  let index = 0;
  while (index < expectedLines.length && index < committedLines.length && expectedLines[index] === committedLines[index]) {
    index += 1;
  }
  const expectedLine = expectedLines[index];
  const committedLine = committedLines[index];
  const row = rowMarkerOf(expectedLines, index) ?? rowMarkerOf(committedLines, index);
  const field = expectedLine && committedLine ? firstDifferingField(expectedLine, committedLine) : null;

  console.error("missing-api-page: the committed page has drifted from the JSON — run `node scripts/gen-missing-api-page.mjs`.");
  console.error(`  first differing line: ${index + 1}`);
  console.error(`  row: ${row ? `#${row.rank} (${row.host})` : "not inside the rows table"}`);
  console.error(`  field: ${field ?? "not a row cell (head, prose, caveat or footer)"}`);
  if (field) {
    const cellFor = (line, name) => cellsOf(line).find(([cellName]) => cellName === name)?.[1];
    const pageCell = cellFor(committedLine, field);
    const jsonCell = cellFor(expectedLine, field);
    console.error(`  page has:  ${pageCell === undefined ? "(no such cell)" : clip(`<td data-field="${field}">${pageCell}</td>`)}`);
    console.error(`  json gives: ${jsonCell === undefined ? "(no such cell)" : clip(`<td data-field="${field}">${jsonCell}</td>`)}`);
  } else {
    console.error(`  page has:  ${committedLine === undefined ? "(end of file)" : clip(committedLine)}`);
    console.error(`  json gives: ${expectedLine === undefined ? "(end of file)" : clip(expectedLine)}`);
  }
  if (expectedLines.length !== committedLines.length) {
    console.error(`  line count: page ${committedLines.length}, rendered ${expectedLines.length}`);
  }
}

/* ---------------------------------------------------------------------------------------------------------------
 * Main.
 * ------------------------------------------------------------------------------------------------------------- */

if (!existsSync(SOURCE)) {
  if (CHECK) {
    // Same degradation rule as the other gen-*.mjs checks: the report lives on the ops volume and a GitHub
    // checkout has no such volume. The committed page stands; the line says why nothing was compared.
    console.log(`missing-api-page: skip — no source JSON at ${SOURCE}; the ops volume is not mounted, so the committed page stands`);
    process.exit(0);
  }
  fail(2, `missing-api-page: no source JSON at ${SOURCE} — set MISSING_API_JSON or mount the ops volume`);
}

let report;
try {
  report = JSON.parse(readFileSync(SOURCE, "utf8"));
} catch (error) {
  fail(2, `missing-api-page: ${SOURCE} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
}

const problems = validateReport(report);
if (problems.length > 0) {
  for (const problem of problems.slice(0, 20)) console.error(`  FAIL  ${problem}`);
  if (problems.length > 20) console.error(`  … and ${problems.length - 20} more`);
  fail(2, `missing-api-page: ${SOURCE} does not have the shape the page renders (${problems.length} problem(s))`);
}

const html = renderPage(report);

if (CHECK) {
  if (!existsSync(OUT)) {
    fail(1, `missing-api-page: the page is missing at ${OUT} — run \`node scripts/gen-missing-api-page.mjs\``);
  }
  const committed = readFileSync(OUT, "utf8");
  if (committed !== html) {
    reportDrift(html, committed);
    process.exit(1);
  }
  console.log(
    `missing-api-page: in step — ${report.rows.length} rows, generated ${report.generatedAt}, row ${report.row}, ${html.length} bytes`,
  );
  process.exit(0);
}

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, html);
console.log(
  `missing-api-page: wrote ${OUT} — ${report.rows.length} rows, generated ${report.generatedAt}, row ${report.row}, ${html.length} bytes`,
);
