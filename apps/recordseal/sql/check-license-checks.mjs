#!/usr/bin/env node
// Offline + live check for the RecordSeal licence-check register (#2167).
//
//   node apps/recordseal/sql/check-license-checks.mjs
//   node apps/recordseal/sql/check-license-checks.mjs --db
//
// Offline: validates licence_checks.jsonl (one row per source/dataset/licence version,
// terms URL, terms SHA-256, automated-access verdict, permits, status) and the SQL
// (RLS enabled, no policy, service-role only grants). It also checks the locked API
// receipt contract names the licence row ids (licence_check.sources[].licence_id and
// licence_check.licence_row_ids).
//
// --db: additionally verifies the live Supabase table (rows match the JSONL, RLS on,
// zero policies, anon/authenticated/public have no privileges, service_role has DML).
// Needs RECORDSEAL_LICENCE_DB_URL, SUPABASE_DB_URL or DATABASE_URL.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const HEX64 = /^[0-9a-f]{64}$/;
const ACCESS = ["allowed", "allowed_with_conditions", "flagged_clause", "forbidden", "unknown"];
const STATUSES = ["approved", "practice_only", "approved_for_staging", "staged_flagged_review", "skipped", "needs_review", "expired", "failed", "unclear"];
const problems = [];

const rows = readFileSync(join(HERE, "licence_checks.jsonl"), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l, i) => {
    try {
      return JSON.parse(l);
    } catch (e) {
      problems.push(`licence_checks.jsonl:${i + 1}: invalid JSON (${e.message})`);
      return null;
    }
  })
  .filter(Boolean);

const sql = readFileSync(join(HERE, "002_license_checks.sql"), "utf8");

// --- JSONL / row checks -----------------------------------------------------
const ids = new Set();
const sourceVersions = new Set();
for (const r of rows) {
  const where = r.licence_id || "(no licence_id)";
  if (typeof r.licence_id !== "string" || r.licence_id.trim() === "") problems.push(`${where}: missing licence_id`);
  if (ids.has(r.licence_id)) problems.push(`${where}: duplicate licence_id`);
  ids.add(r.licence_id);
  const sv = `${r.source_id}@${r.version}`;
  if (sourceVersions.has(sv)) problems.push(`${where}: duplicate source/version ${sv}`);
  sourceVersions.add(sv);
  for (const key of ["source_id", "source_name", "dataset", "source_class", "licence_name", "version", "status", "checked_at"]) {
    if (typeof r[key] !== "string" || r[key].trim() === "") problems.push(`${where}: missing ${key}`);
  }
  if (!STATUSES.includes(r.status)) problems.push(`${where}: unexpected status ${String(r.status)}`);
  if (!ACCESS.includes(r.automated_access_verdict)) problems.push(`${where}: unexpected automated_access_verdict ${String(r.automated_access_verdict)}`);
  if (r.status === "practice_only") {
    // Practice rows are explicitly unverified until terms are read and saved.
    if (r.terms_sha256 !== null && r.terms_sha256 !== undefined) problems.push(`${where}: practice_only row must not claim a terms_sha256`);
  } else {
    if (typeof r.terms_url !== "string" || !/^https?:\/\//.test(r.terms_url)) problems.push(`${where}: missing/invalid terms_url`);
    if (typeof r.terms_sha256 !== "string" || !HEX64.test(r.terms_sha256)) problems.push(`${where}: missing/invalid terms_sha256`);
  }
  if (r.terms_sha256 !== null && r.terms_sha256 !== undefined && !HEX64.test(r.terms_sha256)) problems.push(`${where}: terms_sha256 is not 64 hex`);
  for (const key of ["commercial_use", "redistribution", "derivative"]) {
    if (![true, false, null, undefined].includes(r[key])) problems.push(`${where}: ${key} is not boolean or null`);
  }
  if (r.attribution_required === true && (typeof r.attribution_text !== "string" || r.attribution_text.trim() === "")) {
    problems.push(`${where}: attribution_required but attribution_text is empty`);
  }
  if (r.status === "approved") {
    if (r.terms_sha256 === null || r.terms_url === null || r.terms_snapshot === null) problems.push(`${where}: approved row lacks terms URL/hash/snapshot`);
    if (r.commercial_use !== true || r.redistribution !== true) problems.push(`${where}: approved row lacks commercial_use/redistribution`);
    if (!r.review_at || !r.expiry_at) problems.push(`${where}: approved row lacks review_at/expiry_at`);
  }
}

// --- SQL checks -------------------------------------------------------------
if (!/create table if not exists public\.recordseal_license_checks/i.test(sql)) problems.push("SQL: missing public.recordseal_license_checks table");
if (!/alter table public\.recordseal_license_checks enable row level security/i.test(sql)) problems.push("SQL: RLS is not enabled");
if (/create policy/i.test(sql)) problems.push("SQL: a policy exists; the register must be service-role only");
if (!/revoke all on table public\.recordseal_license_checks from anon, authenticated, public/i.test(sql)) problems.push("SQL: anon/authenticated/public privileges are not revoked");
if (!/grant select, insert, update, delete on table public\.recordseal_license_checks to service_role/i.test(sql)) problems.push("SQL: service_role grant missing");
for (const col of ["terms_url", "terms_sha256", "automated_access_verdict", "licence_id", "status"]) {
  if (!new RegExp(`^\\s*${col}\\s`, "m").test(sql)) problems.push(`SQL: missing column ${col}`);
}

// --- API receipt contract checks -------------------------------------------
try {
  const schema = JSON.parse(readFileSync(join(ROOT, "apps/recordseal/api/schema/answer.v1.schema.json"), "utf8"));
  const lc = schema.properties?._provenance?.properties?.licence_check;
  if (!lc) problems.push("API schema: missing _provenance.licence_check");
  else {
    if (!lc.required?.includes("licence_row_ids")) problems.push("API schema: licence_check does not require licence_row_ids");
    if (!lc.properties?.licence_row_ids?.items || lc.properties.licence_row_ids.type !== "array") problems.push("API schema: licence_check.licence_row_ids is not an array");
    const src = lc.properties?.sources?.items;
    if (!src?.required?.includes("licence_id")) problems.push("API schema: licence_check.sources[] does not require licence_id");
  }
  const srcLc = schema.properties?._provenance?.properties?.sources?.items?.properties?.licence_check;
  if (!srcLc?.required?.includes("licence_id")) problems.push("API schema: _provenance.sources[].licence_check does not require licence_id");
} catch (e) {
  problems.push(`API schema unreadable: ${e.message}`);
}

// --- optional live DB check -------------------------------------------------
if (process.argv.includes("--db")) {
  const DSN = process.env.RECORDSEAL_LICENCE_DB_URL || process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  const HAS_SUPABASE_DB = typeof process.env.SUPABASE_DB === "string" && process.env.SUPABASE_DB.length > 0;
  if (!DSN && !HAS_SUPABASE_DB) {
    console.error("check-license-checks: --db needs RECORDSEAL_LICENCE_DB_URL / SUPABASE_DB_URL / DATABASE_URL, or SUPABASE_DB (run under bin/with-secret SUPABASE_DB)");
    process.exit(2);
  }
  const PROJECT_REF = process.env.SUPABASE_PROJECT_REF || "dtfvyvhziduhkkazpblb";
  const POOLER_HOST = process.env.SUPABASE_DB_HOST || "aws-1-us-west-2.pooler.supabase.com";
  const pgEnv = {
    ...process.env,
    PGHOST: POOLER_HOST,
    PGUSER: `postgres.${PROJECT_REF}`,
    PGPASSWORD: process.env.SUPABASE_DB,
    PGPORT: "5432",
    PGDATABASE: "postgres",
    PGSSLMODE: "require",
  };
  const query = `
select json_build_object(
  'exists', to_regclass('public.recordseal_license_checks') is not null,
  'rls', coalesce((select relrowsecurity from pg_class where oid = 'public.recordseal_license_checks'::regclass), false),
  'policies', coalesce((select count(*) from pg_policies where schemaname='public' and tablename='recordseal_license_checks'), -1),
  'anon_select', coalesce(has_table_privilege('anon','public.recordseal_license_checks','select'), false),
  'authenticated_select', coalesce(has_table_privilege('authenticated','public.recordseal_license_checks','select'), false),
  'public_select', coalesce(has_table_privilege('public','public.recordseal_license_checks','select'), false),
  'service_select', coalesce(has_table_privilege('service_role','public.recordseal_license_checks','select'), false),
  'service_insert', coalesce(has_table_privilege('service_role','public.recordseal_license_checks','insert'), false),
  'service_update', coalesce(has_table_privilege('service_role','public.recordseal_license_checks','update'), false),
  'service_delete', coalesce(has_table_privilege('service_role','public.recordseal_license_checks','delete'), false),
  'rows', coalesce((select json_agg(json_build_object(
      'licence_id', licence_id, 'source_id', source_id, 'version', version,
      'status', status, 'terms_url', terms_url, 'terms_sha256', terms_sha256,
      'automated_access_verdict', automated_access_verdict
    ) order by licence_id) from public.recordseal_license_checks), '[]'::json)
);`;
  const res = DSN
    ? spawnSync("psql", [DSN, "-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8" })
    : spawnSync("psql", ["-At", "-v", "ON_ERROR_STOP=1", "-c", query], { encoding: "utf8", env: pgEnv });
  if (res.status !== 0) {
    problems.push(`DB query failed: ${(res.stderr || res.stdout || "").trim()}`);
  } else {
    let db;
    try {
      db = JSON.parse(res.stdout.trim());
    } catch (e) {
      problems.push(`DB query returned invalid JSON: ${e.message}`);
      db = null;
    }
    if (db) {
      if (!db.exists) problems.push("DB: table public.recordseal_license_checks does not exist");
      if (!db.rls) problems.push("DB: RLS is not enabled");
      if (db.policies !== 0) problems.push(`DB: expected 0 policies, found ${db.policies}`);
      for (const role of ["anon_select", "authenticated_select", "public_select"]) if (db[role]) problems.push(`DB: ${role} must be false`);
      for (const role of ["service_select", "service_insert", "service_update", "service_delete"]) if (!db[role]) problems.push(`DB: ${role} must be true`);
      const dbRows = new Map(db.rows.map((r) => [r.licence_id, r]));
      if (dbRows.size !== rows.length) problems.push(`DB: row count ${dbRows.size} != JSONL ${rows.length}`);
      for (const r of rows) {
        const d = dbRows.get(r.licence_id);
        if (!d) {
          problems.push(`DB: missing row ${r.licence_id}`);
          continue;
        }
        if (d.source_id !== r.source_id || d.version !== r.version || d.status !== r.status) problems.push(`DB: row ${r.licence_id} differs from JSONL`);
        if (r.status !== "practice_only") {
          if (d.terms_url !== r.terms_url || d.terms_sha256 !== r.terms_sha256) problems.push(`DB: row ${r.licence_id} terms URL/hash differs from JSONL`);
        }
        if (d.automated_access_verdict !== r.automated_access_verdict) problems.push(`DB: row ${r.licence_id} automated_access_verdict differs from JSONL`);
      }
    }
  }
}

if (problems.length > 0) {
  console.error(`check-license-checks: FAIL (${problems.length})`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
const practice = rows.filter((r) => r.status === "practice_only").length;
console.log(
  `check-license-checks: PASS — ${rows.length} rows (${rows.length - practice} with terms URL + SHA-256 + automated-access verdict, ${practice} practice_only unverified), RLS service-role only, receipt contract names licence_row_ids${process.argv.includes("--db") ? " (live Supabase verified)" : ""}`,
);
