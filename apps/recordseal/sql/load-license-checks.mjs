#!/usr/bin/env node
// Apply 002_license_checks.sql and load licence_checks.jsonl into the Supabase
// recordseal_license_checks register (idempotent upsert in one transaction).
//
//   node apps/recordseal/sql/load-license-checks.mjs
//
// Needs a Postgres DSN in RECORDSEAL_LICENCE_DB_URL, SUPABASE_DB_URL or DATABASE_URL.
// For the PayStage Supabase project, run under the vault wrapper:
//
//   with-secret SUPABASE_DB bash -c 'RECORDSEAL_LICENCE_DB_URL="postgresql://postgres.<ref>:$SUPABASE_DB@aws-1-us-west-2.pooler.supabase.com:5432/postgres" node apps/recordseal/sql/load-license-checks.mjs'
//
// No secret is stored in this file or printed.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const DSN = process.env.RECORDSEAL_LICENCE_DB_URL || process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || "dtfvyvhziduhkkazpblb";
const POOLER_HOST = process.env.SUPABASE_DB_HOST || "aws-1-us-west-2.pooler.supabase.com";
const HAS_SUPABASE_DB = typeof process.env.SUPABASE_DB === "string" && process.env.SUPABASE_DB.length > 0;

/** Run psql without putting the password in argv: pass it via PGPASSWORD/PG* env. */
function runPsql(input) {
  if (DSN) {
    return spawnSync("psql", [DSN, "-v", "ON_ERROR_STOP=1", "-q"], { input, encoding: "utf8" });
  }
  const env = {
    ...process.env,
    PGHOST: POOLER_HOST,
    PGUSER: `postgres.${PROJECT_REF}`,
    PGPASSWORD: process.env.SUPABASE_DB,
    PGPORT: "5432",
    PGDATABASE: "postgres",
    PGSSLMODE: "require",
  };
  return spawnSync("psql", ["-v", "ON_ERROR_STOP=1", "-q"], { input, encoding: "utf8", env });
}

function lit(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  return `'${String(v).replace(/'/g, "''")}'`;
}

function jsonb(v) {
  if (v === null || v === undefined) return "NULL";
  return `${lit(JSON.stringify(v))}::jsonb`;
}

function ts(v) {
  if (v === null || v === undefined) return "NULL";
  return lit(v);
}

const COLS = [
  "licence_id", "source_id", "source_name", "dataset", "source_class", "jurisdiction",
  "source_url", "licence_name", "version", "terms_url", "terms_sha256", "terms_snapshot",
  "terms_file", "terms_date_read", "automated_access_verdict", "automated_access_notes",
  "commercial_use", "redistribution", "derivative", "attribution_required", "attribution_text",
  "fees", "findings", "final_decision", "verdict", "status", "review_status", "flags",
  "obligations", "notes", "privacy_flags", "credit_reporting_flags", "decided_by",
  "decided_at", "checked_at", "review_at", "expiry_at",
];
const JSONB_COLS = new Set(["fees", "findings", "flags", "obligations", "privacy_flags", "credit_reporting_flags"]);
const TS_COLS = new Set(["checked_at", "review_at", "expiry_at"]);

const rows = readFileSync(join(HERE, "licence_checks.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l));

if (rows.length === 0) {
  console.error("load-license-checks: licence_checks.jsonl is empty");
  process.exit(1);
}

const values = rows.map((r) => {
  const vals = COLS.map((c) => {
    if (JSONB_COLS.has(c)) return jsonb(r[c] ?? (Array.isArray(r[c]) ? [] : {}));
    if (TS_COLS.has(c)) return ts(r[c]);
    return lit(r[c]);
  });
  return `(${vals.join(", ")})`;
});

const updates = COLS.filter((c) => c !== "licence_id" && c !== "created_at")
  .map((c) => `${c} = excluded.${c}`)
  .join(", ");

const sql = `\\set ON_ERROR_STOP on
begin;
${readFileSync(join(HERE, "002_license_checks.sql"), "utf8")}
insert into public.recordseal_license_checks (${COLS.join(", ")}) values
${values.join(",\n")}
on conflict (licence_id) do update set
  ${updates},
  updated_at = now();
commit;
`;

if (process.argv.includes("--dry-run")) {
  console.log(`load-license-checks: dry run — ${rows.length} rows, ${sql.length} bytes of SQL`);
  process.exit(0);
}

if (!DSN && !HAS_SUPABASE_DB) {
  console.error("load-license-checks: no DSN — set RECORDSEAL_LICENCE_DB_URL / SUPABASE_DB_URL / DATABASE_URL, or SUPABASE_DB (run under bin/with-secret SUPABASE_DB)");
  process.exit(2);
}

const res = runPsql(sql);
if (res.status !== 0) {
  console.error(res.stderr || res.stdout);
  process.exit(res.status || 1);
}
console.log(`loaded ${rows.length} rows into public.recordseal_license_checks`);
