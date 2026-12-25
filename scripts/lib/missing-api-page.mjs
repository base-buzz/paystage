/**
 * Renderer and page↔data validator for intel402's missing-API page (#1067).
 *
 * The page's source of truth is `docs/state/missing-api.json` (row #662). This module is deliberately
 * pure: same JSON in, same HTML out, with no clock and no network. The CLI in
 * `bin/emit-missing-api-page.mjs` writes or checks the page; `bin/check-missing-api.mjs` uses
 * `validatePageAgainstData()` to refuse a page whose per-row paths or answer claim more than the JSON
 * records.
 *
 * The row this closes: the page used to say "four probed paths" for every row while 14 of the 106
 * rows record only `/openapi.json` in `detection.openapi` and 20 more are gate-only. A row now
 * renders the paths its own detection records; a row with only `/openapi.json` answers
 * `not found at /openapi.json on <date>` rather than `not found at these paths on <date>`.
 */

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatInt = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pathToken = (path) => `<code>${escapeHtml(path)}</code>`;

/** Canonical probe-path order; a detection field records one of these paths. */
const PROBE_FIELDS = [
  ["api", "/api"],
  ["apiV1", "/api/v1"],
  ["openapi", "/openapi.json"],
  ["swagger", "/swagger.json"],
];

const splitProbeString = (value) => {
  const head = String(value).split(/\s+[—–-]\s+/)[0] ?? String(value);
  return head
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path.startsWith("/"));
};

/**
 * What the probe record actually supports for one row.
 *
 * kind `paths`     — `detection.apiProbe` names paths, or the detection carries probe status fields
 *                     (e.g. `openapi: "404"`) for paths it actually probed.
 * kind `gate`      — `apiProbe` is "not probed (gate)"; the row was not probed.
 * kind `unrecorded`— no probe record at all; the honest string is `not recorded`.
 * kind `other`     — a record exists but is not a path list; show it verbatim.
 */
export function probeRecord(detection) {
  if (!detection) return { kind: "unrecorded", paths: [], text: "not recorded" };
  if (has(detection, "apiProbe")) {
    const raw = detection.apiProbe;
    if (Array.isArray(raw)) {
      const paths = raw.map((path) => String(path).trim()).filter((path) => path.startsWith("/"));
      if (paths.length === 0) return { kind: "unrecorded", paths: [], text: "not recorded" };
      return { kind: "paths", paths, text: paths.join(", ") };
    }
    const value = String(raw ?? "").trim();
    if (value === "") return { kind: "unrecorded", paths: [], text: "not recorded" };
    if (/^not probed/i.test(value)) return { kind: "gate", paths: [], text: value };
    const paths = splitProbeString(value);
    if (paths.length > 0) return { kind: "paths", paths, text: paths.join(", ") };
    return { kind: "other", paths: [], text: value };
  }
  const fields = PROBE_FIELDS.filter(([key]) => has(detection, key)).map(([, path]) => path);
  if (fields.length > 0) return { kind: "paths", paths: fields, text: fields.join(", ") };
  return { kind: "unrecorded", paths: [], text: "not recorded" };
}

/** The date the row was read, from the detection record. */
export function readDateOf(detection) {
  const raw = detection?.freshCheckAt ?? detection?.observedAt;
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return "";
}

/** A 401/403 gate at the page or at a probed path makes the answer `unknown`. */
export function isGated(row, record = probeRecord(row?.detection)) {
  const detection = row?.detection ?? {};
  if (detection.httpStatus === 401 || detection.httpStatus === 403) return true;
  if (detection.gate) return true;
  if (record.kind === "gate") return true;
  return ["api", "apiV1", "openapi", "swagger"].some((key) => {
    const value = detection[key];
    return typeof value === "string" && /^(?:401|403)\b/.test(value.trim());
  });
}

/** The row's answer string, derived from its detection (not a blanket phrase). */
export function answerOf(row) {
  const record = probeRecord(row?.detection);
  const date = readDateOf(row?.detection);
  if (isGated(row, record) || record.kind !== "paths") return "unknown";
  if (record.paths.length === 4) return `not found at these paths on ${date}`;
  return `not found at ${record.paths.join(", ")} on ${date}`;
}

export function probeStats(rows) {
  const stats = { paths: 0, four: 0, fewer: 0, gate: 0, unrecorded: 0, other: 0 };
  for (const row of rows) {
    const record = probeRecord(row.detection);
    if (record.kind === "paths") {
      stats.paths += 1;
      if (record.paths.length === 4) stats.four += 1;
      else stats.fewer += 1;
    } else {
      stats[record.kind] += 1;
    }
  }
  return stats;
}

const newestDate = (rows) =>
  rows
    .map((row) => readDateOf(row.detection))
    .filter(Boolean)
    .sort()
    .pop() ?? "";

function renderHead({ description }) {
  return `<!doctype html>
<html lang="en">
<head>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <meta name="theme-color" content="#0B1020">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Missing-API list — intel402</title>
<meta name="description" content="${escapeHtml(description)}">
<link rel="canonical" href="https://intel402.xyz/missing-api">
<meta property="og:title" content="Missing-API list — intel402">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="https://intel402.xyz/missing-api">
<link rel="stylesheet" href="/tokens.css">
<link rel="stylesheet" href="/styles.css">
</head>`;
}

const HEADER = `<body class="missing-api-page">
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
    <button type="button" class="key-cta" data-create-key data-property="intel402.xyz">+ Create Key</button>
  </div>
</header>
<div class="not-live" role="status">
  <div class="wrap"><strong>Live.</strong> The three routes are served at <code>https://api.paystage.xyz/v1/intel402</code>: an unpaid call answers <code>402</code> with a <code>PAYMENT-REQUIRED</code> challenge, and a paid call returns the certificate. <a href="/status">Status</a></div>
</div>`;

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
    <p data-network-coverage="intel402.prices" data-coverage-kind="base-only">Certificate routes: 2¢ / 3¢ / 1¢ per call, Base only (eip155:8453), paid in USDC via x402 — no account or API key for paid calls.</p>
    <p>© 2026 the project team.</p>
  </div>
</footer>
<script src="/key-cta.js" defer></script>
</body>
</html>
`;

export function renderPage(report) {
  const rows = report.rows ?? [];
  const total = rows.length;
  const generatedAt = String(report.generatedAt ?? "");
  const sourceRow = String(report.row ?? "");
  const proxy = report.demandSource?.proxy ?? {};
  const proxyName = String(proxy.name ?? "");
  const proxyDefinition = String(proxy.definition ?? "");
  const proxyWindow = String(proxy.window ?? "");
  const perRequestLog = String(report.demandSource?.perRequestLog ?? "");
  const candidateSources = report.method?.candidateSources ?? [];
  const detectionText = String(report.method?.detection ?? "");
  const ranking = String(report.method?.ranking ?? "");
  const answers = rows.map((row) => answerOf(row));
  const unknownCount = answers.filter((answer) => answer === "unknown").length;
  const notFoundCount = total - unknownCount;
  const zeroDemandCount = rows.filter((row) => Number(row.demand?.hits) === 0).length;
  const gateStatusCount = rows.filter((row) => row.detection?.httpStatus === 401 || row.detection?.httpStatus === 403).length;
  const probes = probeStats(rows);
  const newest = newestDate(rows);

  const description =
    `All ${total} public-data candidates, the paths each row's detection records, the date each was read, ` +
    `and whether an API was found. Gate rows are unknown, never an absence.`;

  const rowLines = rows.map((row) => {
    const record = probeRecord(row.detection);
    const answer = answerOf(row);
    const date = readDateOf(row.detection);
    const status = String(row.detection?.httpStatus ?? "");
    const title = row.detection?.gate ? ` title="${escapeHtml(row.detection.gate)}"` : "";
    const probeHtml =
      record.kind === "paths"
        ? record.paths.map(pathToken).join(" ")
        : record.kind === "gate"
          ? `<span class="muted">not probed (gate)</span>`
          : record.kind === "unrecorded"
            ? `<span class="muted">not recorded</span>`
            : `<span class="muted">${escapeHtml(record.text)}</span>`;
    const answerHtml =
      answer === "unknown"
        ? `<strong>unknown</strong>`
        : record.paths.length === 4
          ? `<span class="muted">not found at these paths on <span class="nowrap">${escapeHtml(date)}</span></span>`
          : `<span class="muted">not found at ${record.paths.map(pathToken).join(", ")} on <span class="nowrap">${escapeHtml(date)}</span></span>`;
    return (
      `        <tr class="missing-api-row" data-rank="${Number(row.rank)}" data-host="${escapeHtml(row.host)}" ` +
      `data-status="${escapeHtml(status)}" data-read-date="${escapeHtml(date)}" data-answer="${escapeHtml(answer)}" ` +
      `data-demand="${escapeHtml(String(row.demand?.hits ?? 0))}"${title}>\n` +
      `          <td data-label="#" class="num">${Number(row.rank)}</td>\n` +
      `          <td data-label="Host"><a href="${escapeHtml(row.landing)}">${escapeHtml(row.host)}</a></td>\n` +
      `          <td data-label="Dataset">${escapeHtml(row.dataset)}</td>\n` +
      `          <td data-label="Paths probed">${probeHtml}</td>\n` +
      `          <td data-label="Date read"><time datetime="${escapeHtml(date)}">${escapeHtml(date)}</time></td>\n` +
      `          <td data-label="Answer">${answerHtml}</td>\n` +
      `          <td data-label="Domain-payer proxy" class="num">${escapeHtml(formatInt(row.demand?.hits ?? 0))}</td>\n` +
      `        </tr>`
    );
  });

  const sourceItems = candidateSources
    .map((source) => `      <li>${escapeHtml(String(source))}</li>`)
    .join("\n");
  const limitItems = (proxy.limits ?? [])
    .map((limit) => `      <li>${escapeHtml(String(limit))}</li>`)
    .join("\n");
  const caveatItems = (report.caveats ?? [])
    .map((caveat) => `      <li>${escapeHtml(String(caveat))}</li>`)
    .join("\n");

  return `${renderHead({ description })}
${HEADER}
<main id="main" class="wrap">
<section class="page-head">
  <p class="eyebrow">Missing-API list</p>
  <h1>${total} public datasets, the paths recorded for each, and the date we read each one.</h1>
  <p class="lead">Every row below names the host, the dataset, the paths probed (or why none were), the date the probe was read, and one answer: <code>found</code>, <code>not found at &lt;paths&gt; on &lt;date&gt;</code>, or <code>unknown</code>. ${unknownCount} of ${total} rows are <code>unknown</code> because the host answered 401/403 at the page or at a probed path — a gate is not evidence of absence.</p>
</section>

<div class="note">
  <p><strong>This is a dated list, not a live check.</strong> The newest detection is <time datetime="${escapeHtml(newest)}">${escapeHtml(newest)}</time>. The page is regenerated from <code>docs/state/missing-api.json</code> by <code>scripts/gen-missing-api-page.mjs</code>; <code>--check</code> fails when the page and the data disagree, so a stale or hand-edited page fails instead of quietly looking current.</p>
</div>

<h2>How to read an answer</h2>
<ul>
  <li><code>found</code> — a probe returned a JSON API description or response at one of the paths that row records. No row in this snapshot is <code>found</code>.</li>
  <li><code>not found at &lt;paths&gt; on &lt;date&gt;</code> — none of the paths that row's detection records returned JSON on that date. Four-path rows say <code>not found at these paths on &lt;date&gt;</code>; a row that recorded only <code>/openapi.json</code> says <code>not found at /openapi.json on &lt;date&gt;</code>. This is a statement about the recorded paths, not about the whole host.</li>
  <li><code>unknown</code> — the host or one of the probed paths answered 401 or 403, or the row was behind a gate and not probed. A gate says the page was not read; it says nothing about whether an API exists.</li>
</ul>

<h2>Method</h2>
<p><strong>Candidate sources.</strong></p>
<ul>
${sourceItems}
</ul>
<p><strong>Detection.</strong> ${escapeHtml(detectionText)} The probe paths rendered per row are the paths that row's own detection record names (<code>detection.apiProbe</code>, or <code>detection.openapi</code> when that is the only path recorded). A row records only the paths its probe actually ran.</p>
<p><strong>Ranking.</strong> ${escapeHtml(ranking)}</p>
<p><strong>Demand column.</strong> The column labelled <strong>domain-payer proxy</strong> is not a request count. ${escapeHtml(proxyDefinition)}</p>
<p>The window is ${escapeHtml(proxyWindow)}, and the value is a proxy (not a request count). <code>demand.hits</code> is an alias for <code>demand.domainPayers7d</code>; it is a proxy hit, never a request count.</p>
<p><strong>Proxy limits.</strong></p>
<ul>
${limitItems}
</ul>
<p>A <code>0</code> is printed as <code>0</code>: no paid wrapper was observed in that window. It is not a judgement that nobody wants the data.</p>

<h2>Caveats</h2>
<ol>
${caveatItems}
</ol>

<h2>The ${total} rows</h2>
<p>${notFoundCount} rows are a dated <code>not found</code> answer, ${unknownCount} are <code>unknown</code>, and ${zeroDemandCount} rows score <code>0</code> on the domain-payer proxy. Of the ${total} rows, ${probes.paths} record probe paths (${probes.four} with all four, ${probes.fewer} with fewer), ${probes.gate} gate-only (not probed), and ${probes.unrecorded} with no probe record (not recorded). A low rank or a zero is not a statement about the value of the dataset.</p>
<div class="table-wrap">
<table class="missing-api-table">
  <colgroup>
    <col class="col-rank">
    <col class="col-host">
    <col class="col-dataset">
    <col class="col-paths">
    <col class="col-date">
    <col class="col-answer">
    <col class="col-demand">
  </colgroup>
  <thead>
    <tr>
      <th class="num" scope="col">#</th>
      <th scope="col">Host</th>
      <th scope="col">Dataset</th>
      <th scope="col">Paths probed</th>
      <th scope="col">Date read</th>
      <th scope="col">Answer</th>
      <th class="num" scope="col">Domain-payer proxy<br><span class="muted">distinct paying agents / 7d</span></th>
    </tr>
  </thead>
  <tbody>
${rowLines.join("\n")}
  </tbody>
</table>
</div>
<p class="small">Source: <code>docs/state/missing-api.json</code>, row ${escapeHtml(sourceRow)}, generated ${escapeHtml(generatedAt)}. Read the <a href="/method">method</a> for how intel402 treats a dated measurement.</p>
</main>
${FOOTER}`;
}

export function validateReport(report) {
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
    for (const field of ["host", "dataset", "landing", "detection"]) {
      if (row[field] === undefined || row[field] === null || row[field] === "") problems.push(`${label}.${field} is missing`);
    }
    if (typeof row.landing === "string") {
      try {
        const url = new URL(row.landing);
        if (url.protocol !== "https:" && url.protocol !== "http:") problems.push(`${label}.landing is not an http(s) URL`);
      } catch {
        problems.push(`${label}.landing is not a parseable URL`);
      }
    }
    if (row.detection !== null && typeof row.detection === "object") {
      if (typeof row.detection.httpStatus !== "number") problems.push(`${label}.detection.httpStatus is missing`);
      if (!readDateOf(row.detection)) problems.push(`${label}.detection has no read date`);
    }
    const demand = row.demand;
    if (demand === null || typeof demand !== "object") {
      problems.push(`${label}.demand is missing`);
      continue;
    }
    if (!Number.isFinite(demand.hits)) problems.push(`${label}.demand.hits is not a number`);
  }
  return problems;
}

const unescapeHtml = (value) =>
  String(value)
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");

export const textOf = (html) =>
  unescapeHtml(String(html).replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

export function claimedPaths(text) {
  const paths = [];
  for (const match of String(text).matchAll(/(?:^|[\s,(])(\/[a-z0-9][a-z0-9._~!$&'()*+,;=:@%/-]*)/gi)) {
    const path = match[1].replace(/[.,;:]+$/, "");
    if (path && !paths.includes(path)) paths.push(path);
  }
  return paths;
}

/** Rows as the page renders them: data attributes plus the per-row Paths probed cell. */
export function parsePageRows(page) {
  const rows = [];
  for (const match of String(page).matchAll(/<tr class="missing-api-row"([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const attrs = match[1];
    const body = match[2];
    const attr = (name) => {
      const found = new RegExp(`${name}="([^"]*)"`).exec(attrs);
      return found ? unescapeHtml(found[1]) : null;
    };
    const probeCell = /<td data-label="Paths probed"[^>]*>([\s\S]*?)<\/td>/.exec(body);
    const hostCell = /<td data-label="Host"><a [^>]*>([\s\S]*?)<\/a><\/td>/.exec(body);
    rows.push({
      rank: Number(attr("data-rank")),
      host: attr("data-host") ?? (hostCell ? textOf(hostCell[1]) : null),
      status: attr("data-status"),
      readDate: attr("data-read-date"),
      answer: attr("data-answer"),
      demand: attr("data-demand"),
      title: attr("title"),
      probe: probeCell ? textOf(probeCell[1]) : null,
    });
  }
  return rows;
}

/**
 * Validate a rendered page against the report. Returns a list of human-readable problems.
 * Checks the row set, each row's status/date/demand/answer, and that the probe cell names exactly
 * the paths the JSON records (or says not probed / not recorded when it records none).
 */
export function validatePageAgainstData(page, report) {
  const problems = [];
  const pageRows = parsePageRows(page);
  const expected = new Map((report.rows ?? []).map((row) => [`${row.rank}\u0000${row.host}`, row]));
  const seen = new Set();

  for (const row of pageRows) {
    const key = `${row.rank}\u0000${row.host}`;
    if (!expected.has(key)) problems.push(`row #${row.rank} (${row.host}) is on the page but not in the JSON`);
    if (seen.has(key)) problems.push(`row #${row.rank} (${row.host}) is rendered more than once`);
    seen.add(key);

    const data = expected.get(key);
    if (!data) continue;
    const detection = data.detection ?? {};
    const record = probeRecord(detection);
    const label = `row #${data.rank} (${data.host})`;

    if (row.probe === null) {
      problems.push(`${label}: page has no Paths probed cell`);
      continue;
    }
    if (row.status !== String(detection.httpStatus)) {
      problems.push(`${label}: data-status is ${row.status ?? "missing"} but JSON httpStatus is ${detection.httpStatus}`);
    }
    const date = readDateOf(detection);
    if (row.readDate !== date) {
      problems.push(`${label}: data-read-date is ${row.readDate ?? "missing"} but JSON date is ${date}`);
    }
    const answer = answerOf(data);
    if (row.answer !== answer) {
      problems.push(`${label}: data-answer is "${row.answer ?? "missing"}" but the JSON gives "${answer}"`);
    }
    if (row.demand !== String(data.demand?.hits)) {
      problems.push(`${label}: data-demand is ${row.demand ?? "missing"} but JSON hits is ${data.demand?.hits}`);
    }

    const paths = claimedPaths(row.probe);

    if (record.kind === "unrecorded") {
      if (!/not recorded/i.test(row.probe)) problems.push(`${label}: no probe record in JSON, so the page must say "not recorded" (page: ${row.probe})`);
      if (paths.length > 0) problems.push(`${label}: page claims paths (${paths.join(", ")}) but the JSON records no probe`);
      continue;
    }
    if (record.kind === "gate") {
      if (!/not probed/i.test(row.probe)) problems.push(`${label}: apiProbe is gate-only, so the page must say "not probed" (page: ${row.probe})`);
      if (paths.length > 0) problems.push(`${label}: page claims paths (${paths.join(", ")}) but the JSON records a gate, not a probe`);
      continue;
    }
    if (record.kind === "paths") {
      const expectedSet = [...new Set(record.paths)].sort();
      const pageSet = [...new Set(paths)].sort();
      if (pageSet.length !== expectedSet.length || pageSet.some((path, index) => path !== expectedSet[index])) {
        problems.push(`${label}: page claims paths [${pageSet.join(", ")}] but the JSON records [${expectedSet.join(", ")}]`);
      }
      if (record.paths.length < 4 && /\bat these paths\b/i.test(row.answer ?? "")) {
        problems.push(`${label}: JSON records ${record.paths.length} probed path(s), so the answer cannot say "at these paths"`);
      }
      continue;
    }
    if (record.kind === "other") {
      if (!row.probe.toLowerCase().includes(record.text.toLowerCase())) problems.push(`${label}: page probe cell does not repeat the recorded probe "${record.text}"`);
    }
  }

  for (const row of expected.values()) {
    if (!seen.has(`${row.rank}\u0000${row.host}`)) problems.push(`row #${row.rank} (${row.host}) is in the JSON but not on the page`);
  }
  const allFour = (report.rows ?? []).length > 0 && (report.rows ?? []).every((row) => probeRecord(row.detection).paths.length === 4);
  if (!allFour && /four\s+(?:probed\s+)?paths/i.test(String(page))) {
    problems.push('the page claims "four probed paths" but not every JSON row records four paths');
  }
  return problems;
}

const clip = (line, max = 220) => (line.length > max ? `${line.slice(0, max)}…` : line);

const cellsOf = (line) =>
  [...line.matchAll(/<td data-label="([^"]+)"[^>]*>([\s\S]*?)<\/td>/g)].map((match) => [match[1], match[2]]);

function rowMarkerOf(lines, at) {
  for (let index = Math.min(at, lines.length - 1); index >= 0; index -= 1) {
    const match = /<tr class="missing-api-row"[^>]*data-rank="(\d+)"[^>]*data-host="([^"]*)"/.exec(lines[index]);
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
  const attrsOf = (line) => [...line.matchAll(/(data-[a-z-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]);
  const expectedAttrs = attrsOf(expectedLine);
  const committedAttrs = attrsOf(committedLine);
  for (let index = 0; index < Math.max(expectedAttrs.length, committedAttrs.length); index += 1) {
    const expectedAttr = expectedAttrs[index];
    const committedAttr = committedAttrs[index];
    if (!expectedAttr || !committedAttr) return expectedAttr?.[0] ?? committedAttr?.[0] ?? null;
    if (expectedAttr[0] !== committedAttr[0] || expectedAttr[1] !== committedAttr[1]) return expectedAttr[0];
  }
  return null;
}

export function reportDrift(expected, committed) {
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
  const result = {
    firstDifferingLine: index + 1,
    row: row ? `#${row.rank} (${row.host})` : null,
    field: field ?? null,
    expectedLine: expectedLine === undefined ? null : clip(expectedLine),
    committedLine: committedLine === undefined ? null : clip(committedLine),
    expectedLines: expectedLines.length,
    committedLines: committedLines.length,
  };
  if (field) {
    const cellFor = (line, name) => cellsOf(line).find(([cellName]) => cellName === name)?.[1];
    result.pageCell = cellFor(committedLine, field);
    result.jsonCell = cellFor(expectedLine, field);
  }
  return result;
}
