#!/usr/bin/env node
/**
 * Re-sweep the current path of every 402-without-payee host with redirects followed (#1144 / R339).
 *
 * The 2026-12-06 sweep used manual redirect handling; a stored path that redirects was recorded as no
 * payee. This script selects every row of the committed sweep that answered 402 with no payee,
 * requests its current path with redirects followed, records the resolved URL and the final status
 * and payee, and writes a dated re-probe record. It never treats a 3xx as a no-payee answer: the
 * resolved URL is what is classified, and an unresolved 3xx is refused.
 *
 *   node bin/reprobe-null-payees.mjs [--sweep <path>] [--out <path>] [--dry-run] [--concurrency 4]
 *
 * After writing, run:
 *   node bin/market-population.mjs --reprobe <out> --out docs/state/market-population.json
 *
 * so the addressable denominator changes on this re-sweep and nowhere else.
 *
 * Exit 0 written · 1 refused (unresolved 3xx or unreadable input) · 2 cannot read/write.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecorded } from "../scripts/lib/fetch-recording.mjs";
import { classifyChallenge, readChallenge } from "../scripts/lib/challenge-reader.mjs";
import { hasRecordedPayee, isRedirectStatus, normalisePayee } from "../scripts/lib/payee-sweep.mjs";
import { assertNoUnresolved3xxProbes } from "../scripts/lib/market-population.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const SWEEP = resolve(flag("sweep") ?? join(ROOT, "docs/state/host-sweep-2026-12-06.json"));
const todayNz = new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const OUT = resolve(flag("out") ?? join(ROOT, `docs/state/null-reprobe-${todayNz}.json`));
const DRY_RUN = argv.includes("--dry-run");
const CONCURRENCY = Math.max(1, Number(flag("concurrency") ?? 4) || 4);
const TIMEOUT_MS = 10_000;
const USER_AGENT = "PayStage payee sweep (+https://paystage.xyz/method)";

if (!existsSync(SWEEP)) { console.error(`reprobe-null-payees: no sweep at ${SWEEP}`); process.exit(2); }
let sweep;
try { sweep = JSON.parse(readFileSync(SWEEP, "utf8")); }
catch (error) { console.error(`reprobe-null-payees: ${SWEEP} is not readable JSON — ${error.message}`); process.exit(2); }
if (!Array.isArray(sweep.rows)) { console.error("reprobe-null-payees: the sweep has no rows"); process.exit(2); }

const targets = sweep.rows.filter((row) => Number(row.status) === 402 && !hasRecordedPayee(row));
if (targets.length === 0) console.error("reprobe-null-payees: the sweep has no 402-without-payee rows");

async function probe(row) {
  const url = /^https?:\/\//.test(String(row.path ?? "")) ? row.path : `https://${row.path}`;
  const isPost = String(row.method || "GET").toUpperCase() === "POST";
  const result = await fetchRecorded(url, {
    method: isPost ? "POST" : "GET",
    headers: { accept: "application/json, */*", "user-agent": USER_AGENT, ...(isPost ? { "content-type": "application/json" } : {}) },
    body: isPost ? "{}" : undefined,
    redirect: "follow",
    timeoutMs: TIMEOUT_MS,
    attempts: 1,
    okStatuses: (status) => status >= 200 && status < 500,
    parse: (text, response) => readChallenge({ body: text, headers: response?.headers }),
    isEmpty: (parsed) => !parsed || !Array.isArray(parsed.accepts) || parsed.accepts.length === 0,
  });
  const parsed = result.parsed ?? { source: null, version: null, accepts: [], payload: null };
  const payees = [...new Set(parsed.accepts.map((accept) => normalisePayee(accept?.payTo)).filter((value) => value !== null))].sort();
  const payee = payees[0] ?? null;
  const status = result.status;
  const classification = classifyChallenge(result, parsed, { listed: true });
  const base = {
    host: row.host,
    path: row.path,
    method: row.method,
    storedUrl: url,
    resolvedUrl: result.resolvedUrl ?? url,
    redirected: result.redirected === true,
    status,
    outcome: result.outcome,
    bytes: result.bytes,
    challengeClass: classification.class,
    challengeSource: parsed.source,
    x402Version: parsed.version ?? null,
    payee,
    payees,
    failure: isRedirectStatus(status) && payee === null
      ? `HTTP ${status} after following redirects (resolved ${result.resolvedUrl ?? url}) — unresolved redirect`
      : null,
  };
  return base;
}

const rows = new Array(targets.length);
let cursor = 0;
let done = 0;
const runners = Array.from({ length: Math.min(CONCURRENCY, targets.length) }, async () => {
  for (;;) {
    const i = cursor;
    cursor += 1;
    if (i >= targets.length) return;
    rows[i] = await probe(targets[i]);
    done += 1;
    if (done % 25 === 0 || done === targets.length) console.error(`reprobe-null-payees: ${done}/${targets.length} re-probed`);
  }
});
await Promise.all(runners);

try { assertNoUnresolved3xxProbes(rows, { label: "null-reprobe" }); }
catch (error) { console.error(`reprobe-null-payees: ${error.message}`); process.exit(1); }

const recoverable = rows.filter((row) => hasRecordedPayee(row)).length;
const stillWithoutPayee = rows.filter((row) => Number(row.status) === 402 && !hasRecordedPayee(row)).length;
const noLonger402 = rows.filter((row) => Number(row.status) !== 402).length;
const record = {
  schema: "null-payee-reprobe/1",
  measuredAt: new Date().toISOString(),
  source: "bin/reprobe-null-payees.mjs — every 402-without-payee host in the committed sweep, re-probed with redirects followed and the resolved URL recorded",
  sweep: SWEEP.startsWith(ROOT) ? SWEEP.slice(ROOT.length + 1) : SWEEP,
  method: "one GET/POST per host at its stored path with redirects followed; probed with no body",
  reprobed: rows.length,
  recoverable,
  stillWithoutPayee,
  noLonger402,
  rows,
  caveat: "The remaining 402-without-address hosts are a floor on the unfixable class, not a ceiling — they were probed with no body.",
};
if (DRY_RUN) {
  console.log(`reprobe-null-payees: ${rows.length} re-probed · ${recoverable} recoverable · ${stillWithoutPayee} still without payee · ${noLonger402} no longer 402 — dry run, nothing written`);
  process.exit(0);
}
try {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
} catch (error) {
  console.error(`reprobe-null-payees: cannot write ${OUT} — ${error.message}`);
  process.exit(2);
}
console.log(
  `reprobe-null-payees: ${rows.length} re-probed · ${recoverable} recoverable · ${stillWithoutPayee} still without payee · ${noLonger402} no longer 402`,
);
console.log(`  wrote ${OUT}`);
console.log(`  next: node bin/market-population.mjs --reprobe ${OUT.startsWith(ROOT) ? OUT.slice(ROOT.length + 1) : OUT}`);
process.exit(0);
