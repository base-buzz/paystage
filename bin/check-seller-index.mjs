#!/usr/bin/env node
/**
 * The seller index guard (#1356).
 *
 * One Markdown profile per seller under `sellers/<host>.md`, a generated `sellers/INDEX.md`
 * and `sellers/index.json`, and a 402 probe as the merge gate. The profiles are self-declared:
 * this is not a ranking and not a second measured directory — 402board keeps the ranking.
 *
 *   node bin/check-seller-index.mjs                  # schema + index freshness + live probe
 *   node bin/check-seller-index.mjs --write          # regenerate INDEX.md, index.json and the README count lines
 *   node bin/check-seller-index.mjs --no-probe       # schema + index only (not a merge gate)
 *   node bin/check-seller-index.mjs --root <dir>     # use a fixture tree
 *   node bin/check-seller-index.mjs --probe <file>   # offline probe results for --root fixtures
 *
 * `--probe` (or `SELLER_PROBE_FIXTURES`) is a JSON object keyed by host:
 *   { "host.example": { "status": 402 } }
 *   { "dead.example": { "status": 0, "error": "ENOTFOUND" } }
 *
 * The live probe is a read-only GET, with a HEAD fallback, and a five-second timeout. It never
 * signs a payment and never spends money. A host is accepted only when one of its listed
 * endpoints answers 402.
 *
 * Exit 0 clean · 1 a problem · 2 unreadable input.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, "..");

const argv = process.argv.slice(2);
const hasFlag = (flag) => argv.includes(flag);
const optionValue = (flag, fallback = null) => {
  const index = argv.indexOf(flag);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    console.error(`seller-index: ${flag} needs a value`);
    process.exit(2);
  }
  return value;
};

const ROOT = resolve(optionValue("--root", REPO_ROOT));
const WRITE = hasFlag("--write");
const NO_PROBE = hasFlag("--no-probe");
const PROBE_PATH = optionValue("--probe", process.env.SELLER_PROBE_FIXTURES || null);
const SELLERS_DIR = join(ROOT, "sellers");
const INDEX_MD = join(SELLERS_DIR, "INDEX.md");
const INDEX_JSON = join(SELLERS_DIR, "index.json");
const README = join(ROOT, "README.md");
const SELLERS_README = join(SELLERS_DIR, "README.md");

const HOST_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const CATEGORY_RE = /^[a-z][a-z0-9-]*$/;
const PAY_TO_RE = /^0x[0-9a-fA-F]{40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const REQUIRED_KEYS = ["host", "name", "category", "website", "added"];
const OPTIONAL_KEYS = ["docs", "manifest", "payTo"];
const ALLOWED_KEYS = new Set([...REQUIRED_KEYS, ...OPTIONAL_KEYS]);
const MARKER_RE = /<!-- seller-index:start -->[\s\S]*?<!-- seller-index:end -->/;
const PROBE_TIMEOUT_MS = 5_000;

const problems = [];

function fail(message) {
  problems.push(message);
}

function readText(path, label) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    console.error(`seller-index: cannot read ${label} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function checkHttpsUrl(value, label, errors) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") {
      errors.push(`${label} must be an https URL, got ${value}`);
      return null;
    }
    if (url.username || url.password) {
      errors.push(`${label} must not embed credentials`);
      return null;
    }
    return url;
  } catch {
    errors.push(`${label} is not a valid URL: ${value}`);
    return null;
  }
}

function splitTableRow(line) {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  return text.split("|").map((cell) => cell.trim());
}

function parseProfile(file, text) {
  const errors = [];
  const profile = {
    file,
    host: null,
    name: null,
    category: null,
    website: null,
    docs: null,
    manifest: null,
    payTo: null,
    added: null,
    bodyLine: null,
    endpoints: [],
  };

  const normalized = text.replace(/\r\n/g, "\n");
  const frontmatter = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!frontmatter) {
    errors.push("missing frontmatter delimited by --- lines");
    return { profile, errors };
  }

  const meta = {};
  for (const rawLine of frontmatter[1].split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z][A-Za-z0-9_]*):\s*(.*)$/);
    if (!match) {
      errors.push(`frontmatter line is not "key: value": ${line}`);
      continue;
    }
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      if (value.length >= 2) value = value.slice(1, -1);
    }
    if (Object.prototype.hasOwnProperty.call(meta, key)) errors.push(`duplicate frontmatter field "${key}"`);
    meta[key] = value;
  }

  for (const key of Object.keys(meta)) {
    if (!ALLOWED_KEYS.has(key)) errors.push(`unknown frontmatter field "${key}"`);
  }
  for (const key of REQUIRED_KEYS) {
    if (!meta[key]) errors.push(`missing required frontmatter field "${key}"`);
  }
  for (const key of OPTIONAL_KEYS) {
    if (Object.prototype.hasOwnProperty.call(meta, key) && !meta[key]) {
      errors.push(`frontmatter field "${key}" is empty — omit it or write unknown`);
    }
  }

  profile.host = meta.host || null;
  profile.name = meta.name || null;
  profile.category = meta.category || null;
  profile.website = meta.website || null;
  profile.docs = meta.docs || null;
  profile.manifest = meta.manifest || null;
  profile.payTo = meta.payTo || null;
  profile.added = meta.added || null;

  const fileHost = file.slice(0, -3);
  if (!HOST_RE.test(fileHost)) {
    errors.push(`filename "${file}" is not a lowercase host — expected <host>.md`);
  }
  if (profile.host) {
    if (!HOST_RE.test(profile.host)) {
      errors.push(`host "${profile.host}" is not a lowercase host`);
    } else if (fileHost !== profile.host) {
      errors.push(`frontmatter host "${profile.host}" does not match filename "${file}"`);
    }
  }
  if (profile.name && profile.name.length < 2) errors.push('name must be at least two characters');
  if (profile.category && !CATEGORY_RE.test(profile.category)) {
    errors.push(`category "${profile.category}" must be a lowercase slug`);
  }
  if (profile.website) checkHttpsUrl(profile.website, "website", errors);
  if (profile.docs && profile.docs !== "unknown") checkHttpsUrl(profile.docs, "docs", errors);
  if (profile.manifest && profile.manifest !== "unknown") checkHttpsUrl(profile.manifest, "manifest", errors);
  if (profile.payTo && profile.payTo !== "unknown" && !PAY_TO_RE.test(profile.payTo)) {
    errors.push(`payTo "${profile.payTo}" is not an EVM address`);
  }
  if (profile.added && !validDate(profile.added)) {
    errors.push(`added "${profile.added}" is not an ISO date (YYYY-MM-DD)`);
  }

  const body = normalized.slice(frontmatter[0].length);
  const bodyLines = body.split("\n");
  const tableStart = bodyLines.findIndex((line) => line.trim().startsWith("|"));
  if (tableStart === -1) {
    errors.push("no endpoints table found");
    return { profile, errors };
  }

  const before = bodyLines
    .slice(0, tableStart)
    .map((line) => line.trim())
    .filter(Boolean);
  if (before.length !== 1) {
    errors.push(`body must be one line before the endpoints table (found ${before.length})`);
  }
  const bodyLine = before[0] || "";
  profile.bodyLine = bodyLine;
  if (!/self-declared/i.test(bodyLine)) errors.push('body must say "self-declared"');
  if (profile.payTo && PAY_TO_RE.test(profile.payTo)) {
    const measured = `https://402board.com/seller/${profile.payTo.toLowerCase()}`;
    if (!bodyLine.includes(measured)) errors.push(`body must link the measured seller page ${measured}`);
  } else if (!/https:\/\/402board\.com(?:\/|\b)/.test(bodyLine)) {
    errors.push("body must link the measured board https://402board.com/");
  }

  const tableLines = [];
  let cursor = tableStart;
  while (cursor < bodyLines.length && bodyLines[cursor].trim().startsWith("|")) {
    tableLines.push(bodyLines[cursor].trim());
    cursor += 1;
  }
  const after = bodyLines
    .slice(cursor)
    .map((line) => line.trim())
    .filter(Boolean);
  if (after.length > 0) errors.push("unexpected content after the endpoints table");

  if (tableLines.length < 3) {
    errors.push("endpoints table needs a header, a separator and at least one endpoint");
    return { profile, errors };
  }

  const header = splitTableRow(tableLines[0]).map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ""));
  const methodIndex = header.indexOf("method");
  const pathIndex = header.indexOf("path");
  const priceIndex = header.indexOf("price");
  if (methodIndex === -1 || pathIndex === -1 || priceIndex === -1) {
    errors.push("endpoints table needs Method, Path and Price columns");
    return { profile, errors };
  }

  const separator = splitTableRow(tableLines[1]);
  if (separator.length !== header.length || !separator.every((cell) => /^:?-{3,}:?$/.test(cell))) {
    errors.push("endpoints table separator row is malformed");
  }

  const seen = new Set();
  for (const line of tableLines.slice(2)) {
    const cells = splitTableRow(line);
    if (cells.length !== header.length) {
      errors.push(`endpoint row has ${cells.length} cells, expected ${header.length}`);
      continue;
    }
    const method = cells[methodIndex].toUpperCase();
    const path = cells[pathIndex];
    const price = cells[priceIndex];
    if (!METHODS.has(method)) errors.push(`endpoint method "${cells[methodIndex]}" is not an HTTP method`);
    if (!path || !path.startsWith("/") || /\s/.test(path)) errors.push(`endpoint path "${path}" must start with / and have no spaces`);
    if (!price || price.length === 0) errors.push(`endpoint ${method} ${path} has no price`);
    const key = `${method} ${path}`;
    if (seen.has(key)) errors.push(`duplicate endpoint ${key}`);
    seen.add(key);
    profile.endpoints.push({ method, path, price });
  }
  if (profile.endpoints.length === 0) errors.push("endpoints table has no endpoints");

  return { profile, errors };
}

function loadProfiles() {
  if (!existsSync(SELLERS_DIR)) {
    console.error(`seller-index: no sellers/ directory under ${ROOT}`);
    process.exit(2);
  }
  const files = readdirSync(SELLERS_DIR)
    .filter((file) => file.endsWith(".md") && file !== "INDEX.md" && file !== "README.md")
    .sort();
  if (files.length === 0) {
    console.error(`seller-index: no seller profiles under ${SELLERS_DIR}`);
    process.exit(2);
  }

  const profiles = [];
  const allErrors = [];
  for (const file of files) {
    const text = readText(join(SELLERS_DIR, file), `sellers/${file}`);
    const { profile, errors } = parseProfile(file, text);
    profiles.push(profile);
    for (const error of errors) allErrors.push(`sellers/${file}: ${error}`);
  }

  const byHost = new Map();
  for (const profile of profiles) {
    if (!profile.host) continue;
    const key = profile.host.toLowerCase();
    if (byHost.has(key)) {
      allErrors.push(`duplicate host "${profile.host}" in sellers/${byHost.get(key)} and sellers/${profile.file}`);
    } else {
      byHost.set(key, profile.file);
    }
  }

  profiles.sort((a, b) => (a.host || "").localeCompare(b.host || ""));
  return { profiles, errors: allErrors };
}

function totalsOf(profiles) {
  return {
    sellers: profiles.length,
    endpoints: profiles.reduce((sum, profile) => sum + profile.endpoints.length, 0),
  };
}

function escapeCell(value) {
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function renderIndexMd(profiles) {
  const totals = totalsOf(profiles);
  const rows = profiles
    .map((profile) => {
      const measured =
        profile.payTo && PAY_TO_RE.test(profile.payTo)
          ? `[measured](https://402board.com/seller/${profile.payTo.toLowerCase()})`
          : "—";
      return `| [${escapeCell(profile.name)}](${profile.host}.md) | ${profile.host} | ${profile.category} | ${profile.endpoints.length} | [website](${profile.website}) | ${measured} |`;
    })
    .join("\n");
  return `# Seller index

**${totals.sellers} sellers · ${totals.endpoints} endpoints — add yours** — [how to add a seller](README.md).

Self-declared profiles, one Markdown file per host under \`sellers/\`. This is not a ranking and not a second measured directory: [402board.com](https://402board.com/) measures sellers by settlements and keeps the ranking. No placement is paid for.

| Seller | Host | Category | Endpoints | Website | Measured |
| --- | --- | --- | --- | --- | --- |
${rows}

Generated by \`node bin/check-seller-index.mjs --write\` from the profiles above.
`;
}

function renderIndexJson(profiles) {
  const totals = totalsOf(profiles);
  const document = {
    schema: "paystage-seller-index/v1",
    description: "Self-declared seller profiles. Not a ranking; 402board.com measures sellers.",
    sellers: profiles.map((profile) => {
      const row = {
        host: profile.host,
        name: profile.name,
        category: profile.category,
        website: profile.website,
      };
      if (profile.docs) row.docs = profile.docs;
      if (profile.manifest) row.manifest = profile.manifest;
      if (profile.payTo) row.payTo = profile.payTo;
      row.added = profile.added;
      row.profile = `sellers/${profile.host}.md`;
      row.endpointCount = profile.endpoints.length;
      row.endpoints = profile.endpoints.map((endpoint) => ({
        method: endpoint.method,
        path: endpoint.path,
        price: endpoint.price,
      }));
      return row;
    }),
    totals,
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}

function renderRootCountBlock(totals) {
  return [
    "<!-- seller-index:start -->",
    `**Sellers:** ${totals.sellers} sellers · ${totals.endpoints} endpoints — add yours — [one file per seller](sellers/README.md). Self-declared profiles; [402board.com](https://402board.com/?channel=readme) is the measured board.`,
    "<!-- seller-index:end -->",
  ].join("\n");
}

function renderSellersCountBlock(totals) {
  return [
    "<!-- seller-index:start -->",
    `**${totals.sellers} sellers · ${totals.endpoints} endpoints — add yours** — open a PR with one file in this directory.`,
    "<!-- seller-index:end -->",
  ].join("\n");
}

function readReadme(path, label) {
  if (!existsSync(path)) {
    fail(`${label} is missing`);
    return null;
  }
  return readText(path, label);
}

function countBlockProblem(path, label, expected) {
  const text = readReadme(path, label);
  if (text === null) return;
  const match = text.match(MARKER_RE);
  if (!match) {
    fail(`${label} has no seller-index marker block — add <!-- seller-index:start --> … <!-- seller-index:end -->`);
    return;
  }
  if (match[0] !== expected) {
    fail(`${label} seller count is stale — run node bin/check-seller-index.mjs --write`);
  }
}

function replaceMarker(text, block, label) {
  if (!MARKER_RE.test(text)) {
    fail(`${label} has no seller-index marker block — add <!-- seller-index:start --> … <!-- seller-index:end -->`);
    return text;
  }
  return text.replace(MARKER_RE, block);
}

function loadProbeFixtures() {
  if (!PROBE_PATH) return null;
  const path = resolve(process.cwd(), PROBE_PATH);
  if (!existsSync(path)) {
    console.error(`seller-index: no probe fixture at ${path}`);
    process.exit(2);
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`seller-index: unreadable probe fixture ${path} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.error(`seller-index: probe fixture ${path} must be an object keyed by host`);
    process.exit(2);
  }
  return parsed;
}

function probeFromFixture(profile, fixtures) {
  const value = fixtures[profile.host];
  if (value === undefined) {
    return {
      ok: false,
      reason: `expected HTTP 402 from GET/HEAD; no fixture probe result for ${profile.host}`,
    };
  }
  const record = typeof value === "number" ? { status: value } : value;
  const status = typeof record?.status === "number" ? record.status : 0;
  const url = record?.url || `https://${profile.host}${profile.endpoints[0]?.path || "/"}`;
  if (status === 402) {
    return { ok: true, method: record.method || "GET", status: 402, url };
  }
  const detail = record?.error ? String(record.error) : status === 0 ? "no response" : `HTTP ${status}`;
  return {
    ok: false,
    reason: `expected HTTP 402 from GET/HEAD; got ${detail} (${url})`,
  };
}

async function probeAttempt(url, method) {
  try {
    const response = await fetch(url, {
      method,
      redirect: "follow",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { "user-agent": "paystage-seller-index/1.0 (+https://github.com/base-buzz/paystage)" },
    });
    const status = response.status;
    if (status !== 402 && response.body) {
      try {
        await response.body.cancel();
      } catch {
        /* a body that cannot be cancelled is still a closed request */
      }
    }
    return { status, method, url };
  } catch (error) {
    const cause =
      (error && typeof error === "object" && error.cause && (error.cause.code || error.cause.message)) ||
      (error && typeof error === "object" && error.name) ||
      "request failed";
    return { status: 0, method, url, error: String(cause) };
  }
}

function describeAttempt(attempt) {
  if (attempt.error) return `${attempt.method} ${attempt.url} failed: ${attempt.error}`;
  return `${attempt.method} ${attempt.url} -> HTTP ${attempt.status}`;
}

async function probeLive(profile) {
  const attempts = [];
  for (const endpoint of profile.endpoints) {
    const url = `https://${profile.host}${endpoint.path}`;
    const get = await probeAttempt(url, "GET");
    if (get.status === 402) {
      return { ok: true, method: "GET", status: 402, url, attempts };
    }
    attempts.push(get);
    if (get.status === 0) continue;
    const head = await probeAttempt(url, "HEAD");
    if (head.status === 402) {
      return { ok: true, method: "HEAD", status: 402, url, attempts };
    }
    attempts.push(head);
  }
  const detail = attempts.length > 0 ? attempts.slice(-4).map(describeAttempt).join("; ") : "no endpoint to probe";
  return {
    ok: false,
    reason: `expected HTTP 402 from GET/HEAD; ${detail}`,
  };
}

async function main() {
  const { profiles, errors } = loadProfiles();
  for (const error of errors) fail(error);

  const totals = totalsOf(profiles);
  const expectedMd = renderIndexMd(profiles);
  const expectedJson = renderIndexJson(profiles);
  const rootBlock = renderRootCountBlock(totals);
  const sellersBlock = renderSellersCountBlock(totals);

  if (WRITE) {
    if (problems.length > 0) {
      console.error(`seller-index: refusing to write — ${problems.length} profile problem(s)`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    writeFileSync(INDEX_MD, expectedMd);
    writeFileSync(INDEX_JSON, expectedJson);
    const rootText = readReadme(README, "README.md");
    if (rootText !== null) writeFileSync(README, replaceMarker(rootText, rootBlock, "README.md"));
    const sellersText = readReadme(SELLERS_README, "sellers/README.md");
    if (sellersText !== null) writeFileSync(SELLERS_README, replaceMarker(sellersText, sellersBlock, "sellers/README.md"));
    if (problems.length > 0) {
      console.error(`seller-index: wrote INDEX.md and index.json, but ${problems.length} README problem(s) remain`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    console.log(
      `seller-index: wrote sellers/INDEX.md and sellers/index.json — ${totals.sellers} sellers · ${totals.endpoints} endpoints; README count line current`,
    );
    return;
  }

  if (!existsSync(INDEX_MD)) {
    fail("sellers/INDEX.md is missing — run node bin/check-seller-index.mjs --write");
  } else if (readText(INDEX_MD, "sellers/INDEX.md") !== expectedMd) {
    fail("sellers/INDEX.md is stale — run node bin/check-seller-index.mjs --write");
  }
  if (!existsSync(INDEX_JSON)) {
    fail("sellers/index.json is missing — run node bin/check-seller-index.mjs --write");
  } else if (readText(INDEX_JSON, "sellers/index.json") !== expectedJson) {
    fail("sellers/index.json is stale — run node bin/check-seller-index.mjs --write");
  }
  countBlockProblem(README, "README.md", rootBlock);
  countBlockProblem(SELLERS_README, "sellers/README.md", sellersBlock);

  const fixtures = NO_PROBE ? null : loadProbeFixtures();
  let probed = 0;
  if (!NO_PROBE) {
    const results = await Promise.all(
      profiles.map(async (profile) => ({
        profile,
        result: fixtures ? probeFromFixture(profile, fixtures) : await probeLive(profile),
      })),
    );
    for (const { profile, result } of results) {
      if (result.ok) {
        probed += 1;
        console.log(`  ok  ${profile.host} — ${result.method} ${result.url} -> HTTP 402`);
      } else {
        fail(`${profile.host}: refused — ${result.reason}`);
      }
    }
  }

  if (problems.length > 0) {
    console.error(`seller-index: FAIL (${problems.length})`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  const probeText = NO_PROBE
    ? "probe skipped (--no-probe; not a merge gate)"
    : fixtures
      ? `${probed}/${profiles.length} hosts answer HTTP 402 (fixture probe)`
      : `${probed}/${profiles.length} hosts answer HTTP 402`;
  console.log(
    `seller-index: ok — ${totals.sellers} sellers · ${totals.endpoints} endpoints; INDEX.md and index.json current; ${probeText}`,
  );
}

await main();
