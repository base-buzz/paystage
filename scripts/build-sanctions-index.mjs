#!/usr/bin/env node
/**
 * Build the name-screening index from the three public sanctions lists.
 *
 *   node scripts/build-sanctions-index.mjs                    # fetch live, write docs/state/sanctions/
 *   node scripts/build-sanctions-index.mjs --fixtures <dir> --out <dir>   # offline, deterministic
 *
 * The index is the thing a screen matches against, so it must be reproducible and every record must name the list
 * version it came from. Nothing here invents a record: a source that cannot be read becomes a declared gap in the
 * manifest, with its error, and the build exits 1 rather than shipping a silently shorter list.
 *
 * Output:
 *   index.json     { schemaVersion, lists, records[] }  — records sorted by (list, name, id)
 *   manifest.json  per-source URL, sha256, date, record count, list version; plus supersessions and gaps.
 *
 * The UK row is a supersession, not a substitution. OFSI's Consolidated List of Targets closed on 2026-01-28 and
 * gov.uk now says the UK Sanctions List is the only source for UK designations. The old
 * `assets.publishing.service.gov.uk/media/ConsolidatedListOfTargets.csv` URL is 404; its successor CSV is linked
 * from the gov.uk publication page. Both facts are recorded in the manifest.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "docs", "state", "sanctions");
const INDEX_SCHEMA_VERSION = 1;
const FETCH_TIMEOUT_MS = 300_000;

/**
 * The OFSI Consolidated List of Targets was retired. Keep the retirement on the record beside the replacement, so a
 * reader can see why the UK source is the UK Sanctions List and not the filename the old row named.
 */
export const UK_SUPERSESSION = {
  source: "uk-hmt-consolidated-list",
  url: "https://assets.publishing.service.gov.uk/media/ConsolidatedListOfTargets.csv",
  status: 404,
  reason:
    "OFSI's Consolidated List of Targets closed on 2026-01-28; gov.uk says the UK Sanctions List is the only source for UK sanctions designations from that date",
  replacement: "uk-sanctions-list",
  discoveredFrom: "https://www.gov.uk/government/publications/the-uk-sanctions-list",
  observed: "2026-12-09",
};

/**
 * Source definitions. `dateSource` says where the list's own date comes from:
 *   - "last-modified": the HTTP Last-Modified header (OFAC's CSV carries no date);
 *   - "content": a date inside the file (EU fileGenerationDate, UK Report Date).
 * Fixtures supply their date explicitly, so the offline path never reads a clock.
 */
export const SOURCES = [
  {
    id: "ofac-sdn",
    label: "OFAC SDN",
    url: "https://www.treasury.gov/ofac/downloads/sdn.csv",
    fixture: "ofac-sdn.csv",
    dateSource: "last-modified",
    parse: parseOfac,
  },
  {
    id: "eu-consolidated",
    label: "EU Consolidated List",
    url: "https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw",
    fixture: "eu-consolidated.csv",
    dateSource: "content",
    parse: parseEu,
  },
  {
    id: "uk-sanctions-list",
    label: "UK Sanctions List",
    url: "https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv",
    fixture: "uk-sanctions-list.csv",
    dateSource: "content",
    parse: parseUk,
  },
];

/* ---------------------------------------------------------------------------------------------------------------- */
/* deterministic parsing helpers                                                                                     */
/* ---------------------------------------------------------------------------------------------------------------- */

/**
 * Minimal RFC 4180 reader. Handles quoted delimiters, doubled quotes and quoted newlines — the UK file wraps long
 * fields across lines, which a `split("\n")` turns into phantom rows. A BOM is stripped from the first cell.
 */
export function parseCsv(text, delimiter = ",") {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let field = "";
  let row = [];
  let quoted = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function normalizeName(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function lower(value) {
  return value.toLowerCase();
}

function compareText(a, b) {
  return a === b ? 0 : a < b ? -1 : 1;
}

function dedupeAliases(primary, aliases) {
  const seen = new Set([lower(primary)]);
  const kept = [];
  for (const alias of aliases) {
    const name = normalizeName(alias);
    const key = lower(name);
    if (!name || seen.has(key)) continue;
    seen.add(key);
    kept.push(name);
  }
  kept.sort((a, b) => compareText(lower(a), lower(b)) || compareText(a, b));
  return kept;
}

function column(header, name) {
  const index = header.findIndex((cell) => cell.trim() === name);
  if (index < 0) throw new Error(`missing column "${name}"`);
  return index;
}

function kindOf(value, mapping) {
  return mapping[lower(normalizeName(value))] ?? "unknown";
}

function ymd(year, month, day) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}`;
}

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** "07-Dec-2026" or "7 December 2026" → "2026-12-07". */
export function parseUkDate(text) {
  const match = /(\d{1,2})[- ]([A-Za-z]{3,})[- ](\d{4})/.exec(text);
  if (!match) return null;
  const month = MONTHS[match[2].slice(0, 3).toLowerCase()];
  if (!month) return null;
  return ymd(Number(match[3]), month, Number(match[1]));
}

/** EU's `fileGenerationDate` is DD/MM/YYYY (the publisher's day-first convention). */
export function parseEuDate(text) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  return ymd(Number(match[3]), Number(match[2]), Number(match[1]));
}

/** HTTP Last-Modified is the publisher's date for OFAC's undated CSV. */
export function parseHttpDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export function sourceDateFromContent(source, text) {
  if (source.id === "eu-consolidated") {
    // The date lives in the first *data* row (`07/12/2026`), after the header line.
    for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/, 3)) {
      const date = parseEuDate(line.split(";")[0] ?? "");
      if (date) return date;
    }
    return null;
  }
  if (source.id === "uk-sanctions-list") {
    const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
    return /Report Date:/i.test(first) ? parseUkDate(first) : null;
  }
  return null;
}

function makeRecord({ entityId, name, aliases, kind, source, sourceDate, sourceSha256 }) {
  return {
    id: `${source.id}:${entityId}`,
    name,
    aliases: dedupeAliases(name, aliases),
    list: source.id,
    listVersion: `${source.id}@${sourceDate}+${sourceSha256.slice(0, 12)}`,
    sourceDate,
    sourceSha256,
    kind,
  };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* the three parsers                                                                                                 */
/* ---------------------------------------------------------------------------------------------------------------- */

const OFAC_KINDS = { individual: "individual", vessel: "vessel", aircraft: "aircraft", entity: "entity" };

/**
 * OFAC SDN: 12 columns, no header. The remarks cell carries aliases as `a.k.a. 'NAME'` (also `f.k.a.` / `n.k.a.`).
 * Entity number is unique, so it is the stable id.
 */
export function parseOfac(text, source, meta) {
  const records = [];
  for (const row of parseCsv(text)) {
    if (row.length < 12) continue;
    const entityId = row[0].trim();
    if (!/^\d+$/.test(entityId)) continue;
    const name = normalizeName(row[1]);
    if (!name) continue;
    const remarks = row[11] ?? "";
    const aliases = [
      ...remarks.matchAll(/(?:a\.k\.a\.|f\.k\.a\.|n\.k\.a\.)\s*['"]([^'"]+)['"]/gi),
    ].map((match) => match[1]);
    records.push(
      makeRecord({
        entityId,
        name,
        aliases,
        kind: OFAC_KINDS[lower(row[2].trim())] ?? "unknown",
        source,
        ...meta,
      }),
    );
  }
  return records;
}

const EU_KINDS = { p: "individual", e: "entity" };

/**
 * EU consolidated list: one row per alias (and per address), grouped by `Entity_LogicalId`. The first row carrying a
 * name is the entity's primary name, as the publisher orders it.
 */
export function parseEu(text, source, meta) {
  const rows = parseCsv(text, ";");
  if (rows.length < 2) throw new Error("EU CSV has no data rows");
  const header = rows[0].map((cell) => cell.trim());
  const idx = {
    id: column(header, "Entity_LogicalId"),
    type: column(header, "Entity_SubjectType"),
    last: column(header, "NameAlias_LastName"),
    first: column(header, "NameAlias_FirstName"),
    middle: column(header, "NameAlias_MiddleName"),
    whole: column(header, "NameAlias_WholeName"),
  };

  const groups = new Map();
  for (const row of rows.slice(1)) {
    const entityId = (row[idx.id] ?? "").trim();
    if (!entityId) continue;
    let group = groups.get(entityId);
    if (!group) {
      group = { name: "", aliases: [], kind: "unknown" };
      groups.set(entityId, group);
    }
    const type = normalizeName(row[idx.type]);
    if (type && group.kind === "unknown") group.kind = EU_KINDS[lower(type)] ?? "unknown";

    const whole = normalizeName(row[idx.whole]);
    const composed = normalizeName(
      [row[idx.first], row[idx.middle], row[idx.last]].map(normalizeName).filter(Boolean).join(" "),
    );
    const name = whole || composed;
    if (!name) continue;
    if (!group.name) group.name = name;
    else if (lower(name) !== lower(group.name)) group.aliases.push(name);
  }

  return [...groups.entries()]
    .filter(([, group]) => group.name)
    .map(([entityId, group]) =>
      makeRecord({
        entityId,
        name: group.name,
        aliases: group.aliases,
        kind: group.kind,
        source,
        ...meta,
      }),
    );
}

const UK_KINDS = { individual: "individual", entity: "entity", ship: "vessel" };

/**
 * UK Sanctions List: line 1 is `Report Date: 07-Dec-2026`, line 2 is the header, one row per name. Grouped by
 * `Unique ID`. A row whose `Name type` is exactly "Primary Name" supplies the primary name; "Primary Name Variation"
 * rows are aliases, as are ordinary `Alias` rows. Person names are split across `Name 1`..`Name 6`; joining them in
 * numeric order gives given names then family name, while entities carry the whole name in `Name 6`.
 */
export function parseUk(text, source, meta) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("UK CSV has no header");
  const hasReportLine = rows[0].length <= 1 && /Report Date:/i.test(rows[0][0] ?? "");
  const header = (hasReportLine ? rows[1] : rows[0]).map((cell) => cell.trim());
  const idx = {
    id: column(header, "Unique ID"),
    type: column(header, "Designation Type"),
    nameType: column(header, "Name type"),
    last: column(header, "Name 6"),
    name1: column(header, "Name 1"),
    name2: column(header, "Name 2"),
    name3: column(header, "Name 3"),
    name4: column(header, "Name 4"),
    name5: column(header, "Name 5"),
  };

  const groups = new Map();
  for (const row of (hasReportLine ? rows.slice(2) : rows.slice(1))) {
    const entityId = (row[idx.id] ?? "").trim();
    if (!entityId) continue;
    let group = groups.get(entityId);
    if (!group) {
      group = { name: "", aliases: [], kind: "unknown" };
      groups.set(entityId, group);
    }
    const type = normalizeName(row[idx.type]);
    if (type && group.kind === "unknown") group.kind = UK_KINDS[lower(type)] ?? "unknown";

    const parts = [row[idx.name1], row[idx.name2], row[idx.name3], row[idx.name4], row[idx.name5], row[idx.last]]
      .map(normalizeName)
      .filter(Boolean);
    const name = normalizeName(parts.join(" "));
    if (!name) continue;
    const nameType = lower(normalizeName(row[idx.nameType]));
    if (nameType === "primary name") {
      if (!group.name) group.name = name;
      else if (lower(name) !== lower(group.name)) group.aliases.push(name);
    } else if (!group.name) {
      // A file without a primary row still has a name; keep the first one rather than drop the entity.
      group.name = name;
    } else {
      group.aliases.push(name);
    }
  }

  return [...groups.entries()]
    .filter(([, group]) => group.name)
    .map(([entityId, group]) =>
      makeRecord({
        entityId,
        name: group.name,
        aliases: group.aliases,
        kind: group.kind,
        source,
        ...meta,
      }),
    );
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* build                                                                                                             */
/* ---------------------------------------------------------------------------------------------------------------- */

function compareRecords(a, b) {
  return (
    compareText(a.list, b.list) ||
    compareText(lower(a.name), lower(b.name)) ||
    compareText(a.id, b.id)
  );
}

/**
 * The index is written one record per line after a stable prefix: byte-identical for identical input, and a diff
 * between two builds shows the records that changed instead of the whole file.
 */
export function serializeIndex(index) {
  const lists = JSON.stringify(index.lists, null, 2).replace(/\n/g, "\n  ");
  const lines = [
    "{",
    `  "schemaVersion": ${index.schemaVersion},`,
    `  "lists": ${lists},`,
    '  "records": [',
  ];
  index.records.forEach((record, position) => {
    lines.push(`    ${JSON.stringify(record)}${position === index.records.length - 1 ? "" : ","}`);
  });
  lines.push("  ]", "}", "");
  return lines.join("\n");
}

function loadFixtureConfig(dir) {
  const path = join(dir, "sources.json");
  if (!existsSync(path)) throw new Error(`fixtures: missing ${path}`);
  const config = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(config.sources)) throw new Error("fixtures: sources.json has no sources array");
  return config;
}

async function fetchSource(source) {
  const response = await fetch(source.url, {
    redirect: "follow",
    headers: { "user-agent": "paystage-sanctions-index/1.0 (+https://paystage.xyz)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  const bytes = Buffer.from(await response.arrayBuffer());
  return { bytes, sha256: sha256(bytes), lastModified: response.headers.get("last-modified") };
}

/**
 * Build the index and manifest. `fixtures` reads CSVs from a directory instead of the network, so a reproducibility
 * test can run twice over the same bytes and compare.
 */
export async function buildSanctionsIndex({ fixtures = null, outDir = DEFAULT_OUT, builtAt = new Date().toISOString() } = {}) {
  const mode = fixtures ? "fixtures" : "live";
  if (fixtures && !existsSync(fixtures)) throw new Error(`fixtures: ${fixtures} does not exist`);
  const fixtureConfig = fixtures ? loadFixtureConfig(fixtures) : null;

  const sources = {};
  const gaps = [];
  const records = [];

  for (const source of SOURCES) {
    try {
      let bytes;
      let digest;
      let sourceDate;
      let fixtureFile = null;

      if (fixtures) {
        const declared = fixtureConfig.sources.find((entry) => entry.id === source.id);
        if (!declared) throw new Error("no fixture declared for this source in sources.json");
        fixtureFile = declared.file ?? source.fixture;
        const path = join(fixtures, fixtureFile);
        if (!existsSync(path)) throw new Error(`missing fixture file ${fixtureFile}`);
        bytes = readFileSync(path);
        digest = sha256(bytes);
        sourceDate = declared.sourceDate ?? declared.date ?? null;
        if (!sourceDate) throw new Error("sources.json has no sourceDate for this fixture");
      } else {
        const fetched = await fetchSource(source);
        bytes = fetched.bytes;
        digest = fetched.sha256;
        sourceDate =
          source.dateSource === "last-modified"
            ? parseHttpDate(fetched.lastModified)
            : sourceDateFromContent(source, bytes.toString("utf8"));
        if (!sourceDate) throw new Error("could not read the list's own date");
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(sourceDate)) throw new Error(`invalid source date "${sourceDate}"`);

      const listVersion = `${source.id}@${sourceDate}+${digest.slice(0, 12)}`;
      const parsed = source.parse(bytes.toString("utf8"), source, { sourceDate, sourceSha256: digest });
      if (parsed.length === 0) throw new Error("parsed zero records");

      records.push(...parsed);
      sources[source.id] = {
        id: source.id,
        label: source.label,
        url: source.url,
        status: "ok",
        sha256: digest,
        date: sourceDate,
        sourceDate,
        listVersion,
        records: parsed.length,
        bytes: bytes.length,
        ...(fixtureFile ? { fixture: fixtureFile } : {}),
      };
    } catch (error) {
      const message = String(error?.message ?? error).slice(0, 200);
      sources[source.id] = {
        id: source.id,
        label: source.label,
        url: source.url,
        status: "gap",
        sha256: null,
        date: null,
        sourceDate: null,
        listVersion: null,
        records: 0,
        error: message,
      };
      gaps.push({ source: source.id, url: source.url, error: message });
    }
  }

  records.sort(compareRecords);

  const lists = {};
  for (const source of SOURCES) {
    const entry = sources[source.id];
    lists[source.id] = {
      listVersion: entry.listVersion,
      sourceDate: entry.sourceDate,
      sourceSha256: entry.sha256,
      records: entry.records,
      status: entry.status,
    };
  }

  const index = { schemaVersion: INDEX_SCHEMA_VERSION, lists, records };
  const indexText = serializeIndex(index);

  const manifest = {
    schemaVersion: INDEX_SCHEMA_VERSION,
    generator: "scripts/build-sanctions-index.mjs",
    mode,
    /**
     * When this snapshot was built. #806 serves it on every screen, so a buyer can tell which index
     * bytes answered them; the source dates alone are the lists' dates, not the build's.
     */
    builtAt,
    sources,
    supersessions: [UK_SUPERSESSION],
    gaps,
    totals: {
      sources: SOURCES.length,
      ok: SOURCES.length - gaps.length,
      gaps: gaps.length,
      records: records.length,
    },
    index: {
      path: "index.json",
      sha256: sha256(Buffer.from(indexText, "utf8")),
      records: records.length,
    },
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.json"), indexText);
  writeFileSync(join(outDir, "manifest.json"), manifestText);

  return { index, manifest, indexPath: join(outDir, "index.json"), manifestPath: join(outDir, "manifest.json") };
}

/* ---------------------------------------------------------------------------------------------------------------- */
/* CLI                                                                                                               */
/* ---------------------------------------------------------------------------------------------------------------- */

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const fixtures = option(args, "--fixtures");
  const outDir = option(args, "--out") ? resolve(option(args, "--out")) : DEFAULT_OUT;
  const builtAt = option(args, "--built-at") ?? new Date().toISOString();
  if (Number.isNaN(Date.parse(builtAt))) {
    console.error(`sanctions-index: --built-at is not a parseable timestamp: ${builtAt}`);
    process.exit(2);
  }
  if (fixtures && !option(args, "--out")) {
    console.error("sanctions-index: --fixtures needs --out so an offline run cannot overwrite the committed index");
    process.exit(2);
  }

  const result = await buildSanctionsIndex({ fixtures, outDir, builtAt });
  const { manifest, index } = result;
  console.log(`sanctions-index: ${manifest.totals.records.toLocaleString("en-US")} records from ${manifest.totals.ok}/${manifest.totals.sources} sources (${manifest.mode})`);
  for (const source of Object.values(manifest.sources)) {
    if (source.status === "ok") {
      console.log(`  ok   ${source.id.padEnd(20)} ${String(source.records).padStart(6)} records  ${source.date}  ${source.sha256.slice(0, 16)}…`);
    } else {
      console.log(`  gap  ${source.id.padEnd(20)} ${source.error}`);
    }
  }
  console.log(`  index.json sha256 ${manifest.index.sha256}`);
  console.log(`  wrote ${dirname(result.indexPath)}/index.json and manifest.json`);
  if (manifest.gaps.length > 0) {
    console.error(`sanctions-index: ${manifest.gaps.length} source(s) declared as gaps`);
    process.exit(1);
  }
  if (index.records.length === 0) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`sanctions-index: ${error?.stack ?? error}`);
    process.exit(2);
  });
}
