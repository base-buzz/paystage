/**
 * The registry half of `/state-of-x402`, derived from one census file (#1063).
 *
 * The page used to carry four string literals and a typed `69.3%` while promising every number came from
 * `ops/docs/state/census/2026-11.json`. That file is not in the ops tree (the census volume holds `latest.json` and
 * `2026-12.json`), and every row in that census has `version: null`. So the derivation is explicit about what the
 * source can and cannot answer:
 *
 *   rows      every row in `servers[]` (the census calls each row a server);
 *   servers   the census's own `totals.servers` when present — `rows - duplicates`;
 *   remote    rows whose `remote` is an http(s) URL;
 *   safety    rows whose description contains one of the stated keywords;
 *   versions  the census's `version` field, which is null in the 2026-12-01 snapshot;
 *   operators the census's registrable-domain rule, recomputed so the stated number is checked.
 *
 * Nothing here accepts a hand-written summary of totals: the counts come from the rows, and the checker
 * (`scripts/check-issue-figures.mjs`) recomputes the percentage and the arithmetic from this record.
 */
import { createHash } from "node:crypto";

/** The vocabulary the page's method paragraph names. Keep the list here so the count and the copy cannot drift. */
export const SAFETY_VOCABULARY = [
  "preflight",
  "guard",
  "policy",
  "spend control",
  "spend limit",
  "allowlist",
  "allow-list",
];

/** The census producer's operator rule, kept as one list so the count is reproducible. */
export const MULTI_TENANT_SUFFIXES = [
  "workers.dev",
  "pages.dev",
  "vercel.app",
  "netlify.app",
  "fly.dev",
  "github.io",
  "web.app",
  "mcp.so",
];

const SAFETY_PATTERN = new RegExp(SAFETY_VOCABULARY.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");

const decimal = (value) => value.toLocaleString("en-US");

function toCount(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`registry-census: ${name} must be a non-negative integer, got ${value}`);
  }
  return value;
}

export function contentHash(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** One formatting rule for a printed percentage, so the generator, page and checker round the same way. */
export function percentText(numerator, denominator, digits = 1) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    throw new Error(`registry-census: cannot compute a percentage from ${numerator}/${denominator}`);
  }
  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
}

/** The registrable domain, except on multi-tenant suffixes where the tenant label is part of the identity. */
export function operatorOf(url) {
  if (typeof url !== "string") return null;
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const suffix = MULTI_TENANT_SUFFIXES.find((candidate) => host === candidate || host.endsWith(`.${candidate}`));
  if (suffix) return host.slice(0, -(suffix.length + 1)) || host;
  return host.split(".").slice(-2).join(".");
}

function countsFromRows(source) {
  const rows = source.servers;
  if (!Array.isArray(rows)) {
    throw new Error("registry-census: the census must contain a `servers` array — a summary of totals is not a census");
  }
  const rowCount = rows.length;
  const names = new Set();
  let remote = 0;
  let safetyVocabulary = 0;
  const networks = new Set();
  const operators = new Set();
  const versionCounts = {};

  for (const row of rows) {
    const name = row?.name ?? row?.remote ?? null;
    if (typeof name === "string" && name.length > 0) names.add(name);
    if (typeof row?.remote === "string" && /^https?:\/\//.test(row.remote)) {
      remote += 1;
      const operator = operatorOf(row.remote);
      if (operator) operators.add(operator);
    }
    if (typeof row?.description === "string" && SAFETY_PATTERN.test(row.description)) safetyVocabulary += 1;
    if (typeof row?.network === "string" && row.network.length > 0) networks.add(row.network);
    if (typeof row?.version === "string" && row.version.length > 0) {
      versionCounts[row.version] = (versionCounts[row.version] ?? 0) + 1;
    }
  }

  const totals = source.totals ?? {};
  const rowsTotal = toCount(rowCount, "rows");
  const servers = totals.servers === undefined ? rowsTotal : toCount(totals.servers, "totals.servers");
  if (servers > rowsTotal) {
    throw new Error(`registry-census: the census claims ${servers} servers but has only ${rowsTotal} rows`);
  }
  const duplicates = rowsTotal - servers;

  // A totals block is a claim about the rows. Every one of its numbers is checked here, so the generated record
  // cannot quote a source total that its own rows do not support.
  for (const [key, computed] of [
    ["remote", remote],
    ["networks", networks.size],
    ["operators", operators.size],
  ]) {
    if (totals[key] !== undefined && toCount(totals[key], `totals.${key}`) !== computed) {
      throw new Error(
        `registry-census: totals.${key} says ${totals[key]} but the rows say ${computed} — the source is not self-consistent`,
      );
    }
  }
  if (remote > servers) {
    throw new Error(`registry-census: ${remote} remote rows exceeds ${servers} servers`);
  }

  const versions = Object.entries(versionCounts)
    .map(([version, count]) => ({ version, count }))
    .sort((a, b) => b.count - a.count || a.version.localeCompare(b.version, "en"));
  const versioned = Object.values(versionCounts).reduce((sum, count) => sum + count, 0);
  const unversioned = rowsTotal - versioned;
  const uniqueNames = names.size;
  const repeatedNames = rowsTotal - uniqueNames;

  return {
    rows: rowsTotal,
    duplicates,
    servers,
    remote,
    remoteShare: remote / servers,
    remoteSharePercent: percentText(remote, servers),
    safetyVocabulary,
    vocabulary: SAFETY_VOCABULARY,
    networks: networks.size,
    operators: operators.size,
    uniqueNames,
    repeatedNames,
    versionCounts,
    unversioned,
    versions,
    checks: {
      rowsMinusDuplicatesEqualsServers: rowsTotal - duplicates === servers,
      remoteMatchesRows: totals.remote === undefined || totals.remote === remote,
      networksMatchesRows: totals.networks === undefined || totals.networks === networks.size,
      operatorsMatchesRows: totals.operators === undefined || totals.operators === operators.size,
      versionCountsPlusUnversionedEqualsRows: versioned + unversioned === rowsTotal,
      uniqueNamesPlusRepeatedNamesEqualsRows: uniqueNames + repeatedNames === rowsTotal,
      remoteNotOverServers: remote <= servers,
    },
  };
}

/** The copy the page renders from the generated manifest. */
export function registryCopy(census) {
  const [top, second] = census.versions;
  const repeated =
    census.repeatedNames > 0
      ? `; ${decimal(census.repeatedNames)} repeated endpoint names each count as a separate advertised resource`
      : "";
  const dropped = census.duplicates > 0 ? `, ${decimal(census.duplicates)} duplicates not counted as servers` : "";
  const stats = [
    {
      value: decimal(census.servers),
      label: "servers in the discovery census",
      note: `${decimal(census.rows)} rows${dropped}${repeated}`,
    },
    {
      value: decimal(census.remote),
      label: "with a remote endpoint",
      note: `${census.remoteSharePercent} — the rest record no remote URL`,
    },
    {
      value: decimal(census.safetyVocabulary),
      label: "using safety vocabulary",
      note: census.vocabulary.join(", "),
    },
    {
      value: top ? decimal(top.count) : "—",
      label: top ? `servers on ${top.version}` : "servers by version",
      note: top
        ? second
          ? `the most common version, then ${second.version} at ${decimal(second.count)}`
          : "the most common version"
        : `the census records no version for any of the ${decimal(census.rows)} rows (all null)`,
    },
  ];
  const versionNote = top
    ? `Version counts: ${census.versions.map((entry) => `${entry.version} at ${decimal(entry.count)}`).join(", ")}.`
    : `The census records no version for any of the ${decimal(census.rows)} rows (all null), so version counts are not printed.`;
  return {
    stats,
    versionNote,
    percentages: [
      {
        id: "remoteShare",
        label: "remote endpoint share",
        text: census.remoteSharePercent,
        numerator: census.remote,
        denominator: census.servers,
        digits: 1,
      },
    ],
  };
}

/** Derive the complete published record from the census text. */
export function deriveRegistryCensus(sourceText, meta = {}) {
  let source;
  try {
    source = JSON.parse(sourceText);
  } catch (error) {
    throw new Error(`registry-census: source is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!source || typeof source !== "object") {
    throw new Error("registry-census: source must be a JSON object");
  }
  const measuredAt = source.measured_at ?? source.measuredAt ?? source.date ?? null;
  if (typeof measuredAt !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(measuredAt)) {
    throw new Error("registry-census: the source must carry `measured_at` so a stale copy is visible");
  }
  const registry = countsFromRows(source);
  return {
    source: {
      file: meta.file ?? null,
      measuredAt,
      measuredDate: measuredAt.slice(0, 10),
      sourceUrl: typeof source.source === "string" ? source.source : null,
      sha256: contentHash(sourceText),
      bytes: Buffer.byteLength(sourceText, "utf8"),
      shape: "rows",
    },
    registry,
    copy: registryCopy(registry),
  };
}
