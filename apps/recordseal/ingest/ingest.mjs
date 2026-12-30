#!/usr/bin/env node
// Repeatable, idempotent ingest of the three staged US slices into the
// Recordseal local graph (recordseal.* in the Z440 opsloop Postgres).
//
//   node apps/recordseal/ingest/ingest.mjs --dry-run
//   node apps/recordseal/ingest/ingest.mjs
//   node apps/recordseal/ingest/ingest.mjs --verify-only
//
// Options:
//   --staged-dir <dir>  staging root (default /srv/warehouse/datasets/recordseal)
//   --licences <file>   licence records JSONL (default ./licences.jsonl)
//   --db <url>          Postgres URL (default LOOP_DB_URL or local opsloop)
//   --dry-run           validate staged files/hashes/licences and print counts; no DB write
//   --verify-only       skip writes, verify the graph rows against the staged slices
//
// The SQL is built in lib.mjs: source_catalog, source_versions and raw_records
// are inserted with ON CONFLICT DO NOTHING and any existing row that disagrees
// with the staged slice aborts the transaction, so a re-run inserts nothing
// and changes nothing. promoted_at is left null (staging only).

import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSqlForSource, loadPlans } from "./lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_STAGED_DIR = "/srv/warehouse/datasets/recordseal";
const DEFAULT_DB = "postgresql://postgres@127.0.0.1:5432/opsloop";

function parseArgs(argv) {
  const opts = {
    stagedDir: DEFAULT_STAGED_DIR,
    licences: join(HERE, "licences.jsonl"),
    db: process.env.LOOP_DB_URL || DEFAULT_DB,
    dryRun: false,
    verifyOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--staged-dir") opts.stagedDir = resolve(argv[++i] ?? "");
    else if (a === "--licences") opts.licences = resolve(argv[++i] ?? "");
    else if (a === "--db") opts.db = argv[++i] ?? "";
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--verify-only") opts.verifyOnly = true;
    else if (a === "--help" || a === "-h") {
      console.log("usage: ingest.mjs [--staged-dir DIR] [--licences FILE] [--db URL] [--dry-run] [--verify-only]");
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return opts;
}

function psql(db, sql) {
  const res = spawnSync("psql", [db, "-v", "ON_ERROR_STOP=1", "-Atq"], {
    input: sql,
    encoding: "utf8",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`psql exited ${res.status}: ${(res.stderr || res.stdout || "").trim()}`);
  }
  return (res.stdout || "").trim();
}

function verifySql(plan) {
  const { source, sliceSha256, retrievedAt, byteSize } = plan;
  const expected = plan.records.length;
  const licenceId = plan.licenceId;
  return `select json_build_object(
  'source_id', ${sqlLit(source.source_id)},
  'version', ${sqlLit(source.version)},
  'version_ok', exists(
    select 1 from recordseal.source_versions
    where source_id = ${sqlLit(source.source_id)}
      and version = ${sqlLit(source.version)}
      and raw_sha256 = ${sqlLit(sliceSha256)}
      and licence_record_id = ${sqlLit(licenceId)}
      and retrieved_at = ${sqlLit(retrievedAt)}::timestamptz
      and byte_size = ${byteSize}
      and record_count = ${expected}
  ),
  'records', (select count(*) from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    where sv.source_id = ${sqlLit(source.source_id)} and sv.version = ${sqlLit(source.version)}),
  'distinct_sha', (select count(distinct rr.raw_sha256) from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    where sv.source_id = ${sqlLit(source.source_id)} and sv.version = ${sqlLit(source.version)}),
  'with_licence', (select count(*) from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    where sv.source_id = ${sqlLit(source.source_id)} and sv.version = ${sqlLit(source.version)}
      and rr.licence_record_id = ${sqlLit(licenceId)}),
  'promoted', (select count(*) from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    where sv.source_id = ${sqlLit(source.source_id)} and sv.version = ${sqlLit(source.version)}
      and rr.promoted_at is not null),
  'missing_sha', (select count(*) from recordseal.raw_records rr
    join recordseal.source_versions sv on sv.id = rr.source_version_id
    where sv.source_id = ${sqlLit(source.source_id)} and sv.version = ${sqlLit(source.version)}
      and rr.raw_sha256 !~ '^[0-9a-f]{64}$')
);`;
}

function sqlLit(v) {
  return `'${String(v).replace(/'/g, "''")}'`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const plans = loadPlans({ stagedDir: opts.stagedDir, licencesPath: opts.licences });

  for (const plan of plans) {
    console.log(
      `plan ${plan.source.source_id} version=${plan.source.version} rows=${plan.records.length} slice_sha256=${plan.sliceSha256} licence=${plan.licenceId}`,
    );
  }

  if (opts.dryRun) {
    console.log("dry-run: staged files, hashes and licence rows validated; no database writes");
    return;
  }

  if (!opts.verifyOnly) {
    for (const plan of plans) {
      const sql = buildSqlForSource(plan);
      const out = psql(opts.db, sql);
      const m = out.match(/inserted=(\d+)/);
      const inserted = m ? Number(m[1]) : null;
      if (inserted === null) throw new Error(`${plan.source.source_id}: psql did not report inserted count`);
      console.log(`load ${plan.source.source_id} inserted=${inserted}`);
    }
  }

  let ok = true;
  for (const plan of plans) {
    const out = psql(opts.db, verifySql(plan));
    const v = JSON.parse(out);
    const expected = plan.records.length;
    const problems = [];
    if (!v.version_ok) problems.push("source_versions row missing or mismatched");
    if (v.records !== expected) problems.push(`records=${v.records} expected=${expected}`);
    if (v.distinct_sha !== expected) problems.push(`distinct_sha=${v.distinct_sha} expected=${expected}`);
    if (v.with_licence !== expected) problems.push(`with_licence=${v.with_licence} expected=${expected}`);
    if (v.missing_sha !== 0) problems.push(`missing_sha=${v.missing_sha}`);
    if (v.promoted !== 0) problems.push(`promoted=${v.promoted} (staged slices must stay unpromoted)`);
    if (problems.length) {
      ok = false;
      console.error(`verify FAIL ${v.source_id} ${v.version}: ${problems.join("; ")}`);
    } else {
      console.log(
        `verify PASS ${v.source_id} ${v.version} records=${v.records} licence=${plan.licenceId} promoted=0`,
      );
    }
  }
  if (!ok) process.exit(1);
  console.log("ingest: PASS (3 sources, idempotent)");
}

main();
