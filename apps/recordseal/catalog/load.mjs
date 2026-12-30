#!/usr/bin/env node
// Apply 001_catalogue.sql and load manifest.jsonl into recordseal.catalogue.
//
//   node apps/recordseal/catalog/load.mjs
//
// Uses psql against LOOP_DB_URL (default: local opsloop Postgres) and mirrors
// manifest.jsonl exactly (delete rows not in the manifest, upsert the rest) in
// one transaction. Idempotent.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const DB_URL = process.env.LOOP_DB_URL || "postgresql://postgres@127.0.0.1:5432/opsloop";

function lit(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

function ts(v) {
  if (v === null || v === undefined) return "NULL";
  const s = String(v);
  return lit(s.length === 10 ? `${s}T00:00:00Z` : s);
}

const rows = readFileSync(join(HERE, "manifest.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

const cols = [
  "source_id", "jurisdiction", "jurisdiction_level", "fips", "fips_level", "fips_note",
  "category", "source_name", "url", "access_method", "format", "update_frequency",
  "terms_url", "licence_summary", "licence_status", "crawlable_without_login",
  "staged_status", "row_count", "row_count_note", "last_fetched", "snapshot_sha256",
  "snapshot_path", "snapshot_bytes", "slice_path", "slice_sha256", "slice_rows",
  "snapshot_note", "provenance", "notes",
];

const values = rows.map((r) => {
  const vals = cols.map((c) => {
    if (c === "last_fetched") return ts(r[c]);
    if (c === "crawlable_without_login") return lit(r[c]);
    if (["row_count", "snapshot_bytes", "slice_rows"].includes(c)) return lit(r[c]);
    return lit(r[c]);
  });
  return `(${vals.join(", ")})`;
});

const updates = cols
  .filter((c) => c !== "source_id" && c !== "jurisdiction")
  .map((c) => `${c} = excluded.${c}`)
  .join(", ");

const sql = `\\set ON_ERROR_STOP on
begin;
${readFileSync(join(HERE, "001_catalogue.sql"), "utf8")}
truncate recordseal.catalogue;
insert into recordseal.catalogue (${cols.join(", ")}) values
${values.join(",\n")};
commit;
`;

const res = spawnSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-q"], {
  input: sql,
  encoding: "utf8",
});
if (res.status !== 0) {
  console.error(res.stderr || res.stdout);
  process.exit(res.status || 1);
}
console.log(`loaded ${rows.length} rows into recordseal.catalogue`);
