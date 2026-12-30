#!/usr/bin/env node
// Schema check for the RecordSeal catalogue manifest.
//
//   node apps/recordseal/catalog/check.mjs            # offline schema + staging cross-check
//   node apps/recordseal/catalog/check.mjs --db       # also compare recordseal.catalogue in Postgres
//
// Validates manifest.jsonl against catalogue.v1.schema.json, checks the SQL
// schema carries every manifest column, checks uniqueness, and (when the
// staging tree is present) cross-checks the inventory, staged sources, row
// counts and slice hashes against /srv/warehouse/datasets/recordseal.
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const STAGING = "/srv/warehouse/datasets/recordseal";
const DB_URL = process.env.LOOP_DB_URL || "postgresql://postgres@127.0.0.1:5432/opsloop";
const fail = [];
const args = new Set(process.argv.slice(2));

function readJsonl(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch (e) {
        fail.push(`${path}:${i + 1}: invalid JSON (${e.message})`);
        return null;
      }
    })
    .filter(Boolean);
}

// --- minimal JSON Schema (draft 2020-12 subset used by catalogue.v1.schema.json) ---
function typeOf(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (Number.isInteger(v)) return "integer";
  return typeof v;
}

function validate(schema, value, path = "$") {
  const errs = [];
  if (!schema || typeof schema !== "object") return errs;

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const actual = typeOf(value);
    const ok = types.some((t) => t === actual || (t === "number" && actual === "integer"));
    if (!ok) {
      errs.push(`${path}: expected ${types.join("|")}, got ${actual}`);
      return errs;
    }
  }
  if (schema.const !== undefined && value !== schema.const) {
    errs.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    errs.push(`${path}: ${JSON.stringify(value)} not in enum`);
  }
  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errs.push(`${path}: shorter than ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errs.push(`${path}: does not match ${schema.pattern}`);
    }
  }
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) {
    errs.push(`${path}: below minimum ${schema.minimum}`);
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const req of schema.required || []) {
      if (!(req in value)) errs.push(`${path}: missing required key ${req}`);
    }
    if (schema.additionalProperties === false && schema.properties) {
      for (const k of Object.keys(value)) {
        if (!(k in schema.properties)) errs.push(`${path}: unexpected key ${k}`);
      }
    }
    for (const [k, sub] of Object.entries(schema.properties || {})) {
      if (k in value) errs.push(...validate(sub, value[k], `${path}.${k}`));
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)));
  }
  for (const sub of schema.allOf || []) errs.push(...validate(sub, value, path));
  if (schema.if) {
    const cond = validate(schema.if, value, path);
    if (cond.length === 0 && schema.then) errs.push(...validate(schema.then, value, path));
    if (cond.length > 0 && schema.else) errs.push(...validate(schema.else, value, path));
  }
  if (schema.anyOf) {
    const ok = schema.anyOf.some((sub) => validate(sub, value, path).length === 0);
    if (!ok) errs.push(`${path}: does not match anyOf`);
  }
  return errs;
}

const schema = JSON.parse(readFileSync(join(HERE, "catalogue.v1.schema.json"), "utf8"));
const rows = readJsonl(join(HERE, "manifest.jsonl"));
if (rows.length === 0) fail.push("manifest.jsonl is empty");

const seen = new Set();
for (const [i, row] of rows.entries()) {
  const errs = validate(schema, row, `row[${i}]`);
  for (const e of errs) fail.push(e);
  const key = `${row.source_id}\u0000${row.jurisdiction}`;
  if (seen.has(key)) fail.push(`row[${i}]: duplicate (source_id, jurisdiction) ${row.source_id} / ${row.jurisdiction}`);
  seen.add(key);
}

// --- SQL schema carries every manifest column ---
const sql = readFileSync(join(HERE, "001_catalogue.sql"), "utf8");
const tableMatch = sql.match(/create table if not exists recordseal\.catalogue \(([\s\S]*?)\n\);/i);
if (!tableMatch) {
  fail.push("001_catalogue.sql: recordseal.catalogue table definition not found");
} else {
  const cols = new Set();
  for (const line of tableMatch[1].split("\n")) {
    const m = line.match(/^\s{2}([a-z_][a-z0-9_]*)\s+/);
    if (m && !["check", "primary", "constraint", "unique", "foreign"].includes(m[1])) cols.add(m[1]);
  }
  const schemaKeys = Object.keys(schema.properties);
  for (const k of schemaKeys) {
    if (!cols.has(k)) fail.push(`001_catalogue.sql: missing column ${k}`);
  }
  for (const k of ["source_id", "jurisdiction", "fips", "category", "url", "access_method", "format",
    "update_frequency", "terms_url", "licence_summary", "crawlable_without_login", "staged_status",
    "row_count", "last_fetched", "snapshot_sha256"]) {
    if (!cols.has(k)) fail.push(`001_catalogue.sql: missing required listed field column ${k}`);
  }
}

// --- staging cross-check (skipped when the warehouse tree is absent, e.g. CI) ---
let stagingChecked = false;
if (existsSync(STAGING)) {
  stagingChecked = true;
  const inv = readJsonl(join(STAGING, "inventory.jsonl"));
  const byId = new Map(rows.map((r) => [r.source_id, r]));
  for (const e of inv) {
    if (!byId.has(e.id)) fail.push(`staging inventory id ${e.id} missing from manifest`);
  }
  const stagedManifest = readJsonl(join(STAGING, "manifest.jsonl")).filter((e) => e.record_type === "staged_source");
  for (const e of stagedManifest) {
    const row = byId.get(e.id);
    if (!row) {
      fail.push(`staged source ${e.id} missing from manifest`);
      continue;
    }
    if (e.total_rows !== null && e.total_rows !== undefined && row.row_count !== e.total_rows) {
      fail.push(`${e.id}: row_count ${row.row_count} != staging total_rows ${e.total_rows}`);
    }
    if (e.slice) {
      if (row.slice_sha256 !== e.slice.sha256) fail.push(`${e.id}: slice_sha256 does not match staging manifest`);
      if (row.slice_rows !== e.slice.rows) fail.push(`${e.id}: slice_rows ${row.slice_rows} != staging ${e.slice.rows}`);
      const slicePath = join(STAGING, e.slice.path);
      if (existsSync(slicePath)) {
        const sha = createHash("sha256").update(readFileSync(slicePath)).digest("hex");
        if (sha !== e.slice.sha256) fail.push(`${e.id}: staged slice file sha256 mismatch`);
      }
    }
  }
}

// --- staged snapshot files: existence, size, and sha256 for small files ---
if (existsSync("/srv/warehouse")) {
  for (const row of rows) {
    if (!row.snapshot_path) continue;
    if (!existsSync(row.snapshot_path)) {
      fail.push(`${row.source_id}: snapshot_path missing on disk (${row.snapshot_path})`);
      continue;
    }
    const isFile = spawnSync("test", ["-f", row.snapshot_path]).status === 0;
    if (isFile && row.snapshot_bytes !== null) {
      const stat = spawnSync("stat", ["-c", "%s", row.snapshot_path], { encoding: "utf8" });
      const size = Number(stat.stdout.trim());
      if (stat.status === 0 && !Number.isNaN(size) && size !== row.snapshot_bytes) {
        fail.push(`${row.source_id}: snapshot_bytes ${row.snapshot_bytes} != on-disk ${size}`);
      }
    }
    if (isFile && row.snapshot_sha256 && row.snapshot_bytes !== null && row.snapshot_bytes <= 250_000_000) {
      const sha = createHash("sha256").update(readFileSync(row.snapshot_path)).digest("hex");
      if (sha !== row.snapshot_sha256) fail.push(`${row.source_id}: snapshot_sha256 mismatch on disk`);
    }
  }
}

// --- optional DB check ---
let dbChecked = false;
if (args.has("--db")) {
  dbChecked = true;
  const q = `select coalesce(json_agg(row_to_json(t) order by t.source_id, t.jurisdiction), '[]'::json) from (
    select source_id, jurisdiction, fips, category, url, access_method, format, update_frequency,
           terms_url, licence_summary, crawlable_without_login, staged_status, row_count,
           to_char(last_fetched at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as last_fetched,
           snapshot_sha256
    from recordseal.catalogue) t;`;
  const res = spawnSync("psql", [DB_URL, "-At", "-c", q], { encoding: "utf8" });
  if (res.status !== 0) {
    fail.push(`db check failed: ${(res.stderr || "").trim().slice(0, 300)}`);
  } else {
    let dbRows;
    try {
      dbRows = JSON.parse(res.stdout.trim());
    } catch (e) {
      fail.push(`db check: could not parse psql output (${e.message})`);
      dbRows = [];
    }
    if (dbRows.length !== rows.length) {
      fail.push(`db row count ${dbRows.length} != manifest ${rows.length}`);
    }
    const dbById = new Map(dbRows.map((r) => [`${r.source_id}\u0000${r.jurisdiction}`, r]));
    for (const row of rows) {
      const db = dbById.get(`${row.source_id}\u0000${row.jurisdiction}`);
      if (!db) {
        fail.push(`db missing row ${row.source_id} / ${row.jurisdiction}`);
        continue;
      }
      for (const k of ["fips", "category", "url", "access_method", "format", "update_frequency",
        "terms_url", "licence_summary", "crawlable_without_login", "staged_status", "row_count",
        "snapshot_sha256"]) {
        const a = row[k];
        const b = db[k];
        if (a !== b) fail.push(`db ${row.source_id}: ${k} ${JSON.stringify(b)} != manifest ${JSON.stringify(a)}`);
      }
      const wantTs = row.last_fetched.length === 10 ? `${row.last_fetched}T00:00:00Z` : row.last_fetched;
      if (db.last_fetched !== wantTs) {
        fail.push(`db ${row.source_id}: last_fetched ${db.last_fetched} != manifest ${wantTs}`);
      }
    }
  }
}

if (fail.length) {
  console.error(`recordseal catalogue check FAILED (${fail.length}):`);
  for (const f of fail) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(
  `recordseal catalogue check PASS: ${rows.length} rows, schema valid, SQL columns match` +
    (stagingChecked ? ", staging cross-checked" : ", staging tree absent (skipped)") +
    (dbChecked ? ", DB matches manifest" : "") +
    "."
);
