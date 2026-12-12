/**
 * The registry half of `/state-of-x402`, derived from one census file (#1063).
 *
 * The defect this replaces: four string literals and a typed `69.3%`, in a page that promised every number came from
 * `ops/docs/state/census/2026-11.json`, while the supply half above it was already generated and checked. A literal
 * percentage is a claim whose inputs sit beside it and whose consistency nobody tests — 241 of 348 can drift to
 * 69.3% of a 350-server census and still read as arithmetic.
 *
 * Two source shapes are accepted:
 *
 *   rows      `{ servers: [{ name, version, remote|remotes, description }] }` — the raw registry walk. Rows are
 *             deduplicated by server name; every figure is counted here.
 *   summary   `{ totals: { rows, duplicates, remote, safetyVocabulary, versions } }` — the copied snapshot used when
 *             the ops census is unreadable (row #1063's drop-if). The counts are copied, but the arithmetic and the
 *             percentage are still computed, and `--check` compares the whole generated record to this source.
 *
 * `remoteShare` is `remote / servers`, never a literal. `servers` is `rows - duplicates`, and a source whose totals
 * disagree throws here rather than publishing two numbers that cannot both be true.
 */
import { createHash } from "node:crypto";

const decimal = (value) => value.toLocaleString("en-US");

function toCount(value, name) {
  if (!Number.isInteger(value) || value < 0) throw new Error(`registry-census: ${name} must be a non-negative integer, got ${value}`);
  return value;
}

export function contentHash(text) {
  return createHash("sha256").update(text).digest("hex");
}

/** One formatting rule for a printed percentage, so metadata and the page cannot round differently. */
export function percentText(numerator, denominator, digits = 1) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    throw new Error(`registry-census: cannot compute a percentage from ${numerator}/${denominator}`);
  }
  return `${((numerator / denominator) * 100).toFixed(digits)}%`;
}

function countsFromRows(rows) {
  /**
   * Dedupe by server name, keeping the last row for that name. The registry returns a server's versions in publish
   * order, so the last row is the latest one; the kept row decides the version, the remote flag and the description
   * counted for "servers still on X" and "using safety vocabulary".
   */
  const latest = new Map();
  for (const row of rows) {
    const server = row?.server ?? row;
    const name = server?.name;
    if (!name) continue;
    const remotes = server?.remotes;
    const remote =
      server?.remote === true || (Array.isArray(remotes) && remotes.length > 0) || (typeof remotes === "string" && remotes.length > 0);
    latest.set(name, {
      version: server?.version ?? null,
      remote,
      description: server?.description ?? "",
    });
  }
  const versions = {};
  let remote = 0;
  let safetyVocabulary = 0;
  for (const row of latest.values()) {
    if (row.remote) remote += 1;
    if (/preflight|guard|policy|spend control|spend limit|allowlist|allow-list/i.test(row.description)) safetyVocabulary += 1;
    if (row.version) versions[row.version] = (versions[row.version] ?? 0) + 1;
  }
  return { rows: rows.length, duplicates: rows.length - latest.size, servers: latest.size, remote, safetyVocabulary, versions };
}

function totalsFromSummary(totals) {
  const rows = toCount(totals.rows, "totals.rows");
  const duplicates = toCount(totals.duplicates, "totals.duplicates");
  const servers = toCount(totals.servers ?? rows - duplicates, "totals.servers");
  const remote = toCount(totals.remote, "totals.remote");
  const safetyVocabulary = toCount(totals.safetyVocabulary, "totals.safetyVocabulary");
  const versions = {};
  for (const [version, count] of Object.entries(totals.versions ?? {})) {
    versions[version] = toCount(count, `totals.versions[${version}]`);
  }
  return { rows, duplicates, servers, remote, safetyVocabulary, versions };
}

/**
 * Derive the published registry record from census text.
 *
 * `meta.file` names the source for the reader; the hash is always taken from the exact bytes parsed here, so a stale
 * copy is visible in the generated record even when the filename does not change.
 */
export function deriveRegistryCensus(sourceText, meta = {}) {
  let source;
  try {
    source = JSON.parse(sourceText);
  } catch (error) {
    throw new Error(`registry-census: source is not JSON — ${error instanceof Error ? error.message : String(error)}`);
  }

  const shape = Array.isArray(source?.servers) ? "rows" : "summary";
  const totals = shape === "rows" ? countsFromRows(source.servers) : totalsFromSummary(source?.totals ?? {});
  if (totals.servers !== totals.rows - totals.duplicates) {
    throw new Error(
      `registry-census: the census says ${totals.rows} rows and ${totals.duplicates} duplicates, which is ${totals.rows - totals.duplicates} servers, not ${totals.servers}`,
    );
  }
  if (totals.remote > totals.servers) {
    throw new Error(`registry-census: ${totals.remote} remote servers exceeds ${totals.servers} servers`);
  }

  const measuredAt = source?.measured_at ?? source?.measuredAt ?? source?.date ?? meta.measuredAt ?? null;
  if (typeof measuredAt !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(measuredAt)) {
    throw new Error("registry-census: the source must carry a date (`measured_at`) so a stale copy is visible");
  }

  const versions = Object.entries(totals.versions)
    .map(([version, count]) => ({ version, count }))
    .sort((a, b) => b.count - a.count || a.version.localeCompare(b.version, "en"));

  return {
    source: { file: meta.file ?? null, measuredAt, sha256: contentHash(sourceText), shape },
    registry: {
      rows: totals.rows,
      duplicates: totals.duplicates,
      servers: totals.servers,
      remote: totals.remote,
      remoteShare: totals.remote / totals.servers,
      remoteSharePercent: percentText(totals.remote, totals.servers),
      safetyVocabulary: totals.safetyVocabulary,
      versions,
      versionCounts: totals.versions,
      checks: { rowsMinusDuplicatesEqualsServers: true },
    },
  };
}

/**
 * The copy the page renders. Every value and note is computed from the registry record, so the metadata description
 * and the on-page percentage are the same formatted string and cannot disagree the way "69%" and "69.3%" did.
 */
export function registryCopy(census) {
  const [top, second] = census.versions;
  const stats = [
    {
      value: decimal(census.servers),
      raw: census.servers,
      label: "distinct servers in the registry",
      note: `${decimal(census.rows)} rows, ${decimal(census.duplicates)} duplicates collapsed by name`,
    },
    {
      value: decimal(census.remote),
      raw: census.remote,
      label: "with a remote endpoint",
      note: `${census.remoteSharePercent} — the rest are install-once packages`,
    },
    {
      value: decimal(census.safetyVocabulary),
      raw: census.safetyVocabulary,
      label: "using safety vocabulary",
      note: "preflight, guard, policy, spend limit, allowlist",
    },
    {
      value: top ? decimal(top.count) : "—",
      raw: top?.count ?? 0,
      label: top ? `servers still on ${top.version}` : "servers by version",
      note: second ? `the most common version, then ${second.version} at ${decimal(second.count)}` : "the most common version",
    },
  ];
  const description =
    `${decimal(census.servers)} distinct x402 servers in the MCP Registry, ${census.remoteSharePercent} with a remote endpoint, ` +
    `and ${decimal(census.safetyVocabulary)} already using safety vocabulary. Method and snapshot included.`;
  return {
    description,
    stats,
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

/** Build the complete generated record, including the copy the page renders. */
export function buildRegistryCensus(sourceText, meta = {}) {
  const derived = deriveRegistryCensus(sourceText, meta);
  return { ...derived, copy: registryCopy(derived.registry) };
}
