#!/usr/bin/env node
/**
 * A closed row must carry a PIR (#936).
 *
 *   node scripts/check-closure-pir.mjs                 # /work/ops/docs/backlog.md if it is mounted
 *   node scripts/check-closure-pir.mjs --file <path>    # any backlog file, e.g. a fixture
 *   node scripts/check-closure-pir.mjs --table          # live Supabase `backlog_rows`
 *   node scripts/check-closure-pir.mjs --list           # the offending rows, one per line
 *   node scripts/check-closure-pir.mjs --reset-baseline --reason "…"
 *
 * **Why a baseline.** 600+ rows were struck before the rule existed. A check that is red on all of them is a
 * check people learn to ignore, which is exactly how the closure witness rule was weakened before #740. The
 * baseline records the historical closed rows once; the check fails on **any new** closed row without a PIR, and
 * on **any** PIR that exists and is invalid — grandfathering covers absence, never a bad record.
 *
 * **Exit codes.** 0 clean (or the baseline was recorded/lowered) · 1 a closed row is unproven · 2 no source or
 * unreadable input. Exit 2 is deliberately separate: "I could not read the backlog" is not "all rows are fine".
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { auditRows, extractDoneWhen, parsePirFromBlock, splitBacklogRows } from "./lib/pir.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name, dflt = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const BASELINE = resolve(flag("baseline") ?? process.env.CLOSURE_PIR_BASELINE ?? resolve(ROOT, "scripts/lib/closure-pir-baseline.json"));
const FILE = flag("file") ?? flag("fixture") ?? process.env.BACKLOG_FILE ?? "/work/ops/docs/backlog.md";
const FORCE_TABLE = argv.includes("--table");
const LIST = argv.includes("--list");
const RESET = argv.includes("--reset-baseline");

function loadBaseline() {
  try {
    const parsed = JSON.parse(readFileSync(BASELINE, "utf8"));
    return { recordedAt: parsed.recordedAt ?? null, rows: new Set((parsed.rows ?? []).map(String)) };
  } catch {
    return null;
  }
}

async function readTable() {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set, so --table has no source");
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };
  const all = await fetch(`${url}/rest/v1/backlog_rows?select=id,status,raw,done_when&order=id.asc`, { headers });
  if (!all.ok) throw new Error(`backlog_rows answered HTTP ${all.status}`);
  const rows = await all.json();
  const ids = new Set(rows.map((row) => Number(row.id)));
  return rows.map((row) => {
    const raw = String(row.raw ?? "");
    const parsed = parsePirFromBlock(raw);
    return {
      id: Number(row.id),
      title: String(row.id),
      struck: String(row.status ?? "").toLowerCase() === "done",
      body: raw,
      doneWhen: row.done_when ?? extractDoneWhen(raw),
      pir: parsed.pir,
      pirError: parsed.error,
      pirLine: parsed.line,
      rowIds: ids,
    };
  });
}

function readFileRows(path) {
  const text = readFileSync(path, "utf8");
  const rows = splitBacklogRows(text);
  const ids = new Set(rows.map((row) => row.id));
  return rows.map((row) => ({ ...row, rowIds: ids }));
}

let rows;
try {
  if (FORCE_TABLE) rows = await readTable();
  else if (existsSync(FILE)) rows = readFileRows(FILE);
  else if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) rows = await readTable();
  else {
    console.error(`closure-pir: no source — ${FILE} is absent and Supabase is not configured`);
    console.error("closure-pir: this check cannot say a closed row has a PIR without a backlog; it does not pass by default");
    process.exit(2);
  }
} catch (error) {
  console.error(`closure-pir: cannot read the backlog — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

const baseDirs = [ROOT, "/work/paystage", "/work/ops"];
const rowIds = rows.find((row) => row.rowIds)?.rowIds ?? new Set(rows.map((row) => row.id));
const baseline = loadBaseline();
const baselineSet = baseline?.rows ?? new Set();

const audit = auditRows(rows, { baseline: RESET ? new Set() : baselineSet, baseDirs, rowIds });
const missing = rows.filter((row) => row.struck && !row.pir && !row.pirError).map((row) => String(row.id));

if (RESET) {
  const reason = (flag("reason") ?? "").trim();
  if (reason.length === 0) {
    console.error('closure-pir: --reset-baseline needs --reason "<why the floor moved>" — a baseline move with no record is the thing this check exists to prevent');
    process.exit(2);
  }
  const next = new Set(missing);
  if (baseline) {
    const raised = [...next].filter((id) => !baseline.rows.has(id));
    if (raised.length > 0) {
      console.error(`closure-pir: refusing to raise the baseline with ${raised.length} new row(s): #${raised.slice(0, 12).join(", #")}${raised.length > 12 ? " …" : ""}`);
      console.error("closure-pir: a new closed row without a PIR is a finding; write the PIR or reopen the row, do not grandfather it");
      process.exit(1);
    }
  }
  const record = {
    recordedAt: new Date().toISOString(),
    closed: audit.closed,
    withoutPir: next.size,
    reason,
    rows: [...next].sort((a, b) => Number(a) - Number(b)),
  };
  writeFileSync(BASELINE, `${JSON.stringify(record, null, 2)}\n`);
  console.log(
    baseline
      ? `closure-pir: baseline ${baseline.rows.size} → ${next.size} (${audit.closed} closed, ${audit.withPir} with a PIR)`
      : `closure-pir: baseline recorded — ${audit.closed} closed, ${next.size} historical rows without a PIR (this is the starting line, not a pass)`,
  );
  process.exit(0);
}

if (LIST) {
  for (const finding of audit.findings) console.log(`#${finding.id}\t${finding.kind}\t${finding.detail}`);
  process.exit(audit.findings.length ? 1 : 0);
}

if (audit.findings.length === 0) {
  console.log(
    `closure-pir: ${audit.closed} closed · ${audit.withPir} with a PIR · ${audit.grandfathered} grandfathered without one · 0 unproven` +
      `${baseline ? ` (baseline ${baseline.rows.size}${baseline.recordedAt ? `, recorded ${baseline.recordedAt.slice(0, 10)}` : ""})` : " (no baseline file)"}`,
  );
  process.exit(0);
}

for (const finding of audit.findings) {
  const verb = finding.kind === "missing" ? "REOPEN" : finding.kind === "failed" ? "REOPEN" : "FIX";
  console.error(`closure-pir: ${verb} #${finding.id} — ${finding.detail}`);
}
console.error(
  `closure-pir: ${audit.findings.length} of ${audit.closed} closed row(s) are unproven — a closed row without a readable pass PIR is the failure #936 exists to end`,
);
process.exit(1);
