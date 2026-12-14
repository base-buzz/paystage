#!/usr/bin/env node
/**
 * Re-sweep the stored paths that still answered 3xx with no payee (#1144).
 *
 * The 2026-12-06 sweep used manual redirect handling, so a moved route was recorded as a host with no
 * address. This script reads the committed payee sweep, selects every row whose probe is 3xx with
 * a null payee, re-probes it at the stored URL with redirects followed, and writes the final URL,
 * status, challenge and payee into the same row. It also backfills `resolvedUrl` on the rows that
 * answered directly, so every recorded probe says which URL produced it.
 *
 *   node scripts/reprobe-payee-redirects.mjs [--dry-run]
 *
 * Exit 0 written · 1 refused (a row still 3xx with no payee, or the summary stopped closing) · 2 unreadable input.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { classifyChallenge, readChallenge } from "./lib/challenge-reader.mjs";
import {
  assertNoUnresolvedRedirects,
  derivePayeeSummary,
  hasRecordedPayee,
  isRedirectStatus,
  noAddressCauseOf,
  normalisePayee,
} from "./lib/payee-sweep.mjs";
import { writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const DRY_RUN = process.argv.includes("--dry-run");
const CONCURRENCY = 6;
const TIMEOUT_MS = 10_000;
const USER_AGENT = "PayStage payee sweep (+https://paystage.xyz/method)";

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(OUT)) fail(2, `reprobe-redirects: no payee sweep at ${OUT}`);
let artifact;
try {
  artifact = JSON.parse(readFileSync(OUT, "utf8"));
} catch (error) {
  fail(2, `reprobe-redirects: ${OUT} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
}
if (!Array.isArray(artifact.rows)) fail(2, "reprobe-redirects: the committed sweep has no rows");

const pathOf = (url) => {
  try { return new URL(url).pathname || "/"; } catch { return null; }
};

async function probeRow(row) {
  const readAt = new Date().toISOString();
  const isPost = String(row.method || "GET").toUpperCase() === "POST";
  const result = await fetchRecorded(row.url, {
    method: isPost ? "POST" : "GET",
    headers: {
      accept: "application/json, */*",
      "user-agent": USER_AGENT,
      ...(isPost ? { "content-type": "application/json" } : {}),
    },
    body: isPost ? "{}" : undefined,
    redirect: "follow",
    timeoutMs: TIMEOUT_MS,
    attempts: 1,
    retryDelayMs: 300,
    okStatuses: (status) => status >= 200 && status < 500,
    parse: (text, response) => readChallenge({ body: text, headers: response?.headers }),
    isEmpty: (parsed) => !parsed || !Array.isArray(parsed.accepts) || parsed.accepts.length === 0,
  });
  const parsed = result.parsed ?? { source: null, version: null, accepts: [], payload: null };
  const classification = classifyChallenge(result, parsed, { listed: true });
  const rawPayTo = parsed.accepts.map((accept) => accept.payTo).filter((value) => typeof value === "string");
  const payees = [...new Set(parsed.accepts.map((accept) => normalisePayee(accept?.payTo)).filter((value) => value !== null))].sort();

  let failure = null;
  if (result.outcome === "not_found") failure = "page-listed path answered HTTP 404 — stale path, not a payee failure";
  else if (result.outcome === "timeout") failure = `no answer within ${TIMEOUT_MS} ms after ${result.attempts} attempt(s)`;
  else if (result.status === null) failure = `no HTTP status (${result.error ?? result.outcome})`;
  else if (isRedirectStatus(result.status)) failure = `answered HTTP ${result.status} after following redirects (resolved ${result.resolvedUrl ?? row.url}) — unresolved redirect, not a payee failure`;
  else if (result.status !== 402) failure = `answered HTTP ${result.status} with ${result.bytes} bytes, not a 402 challenge`;
  else if (parsed.accepts.length === 0) failure = `answered 402 without a readable accepts[] block (${result.bytes} bytes)`;
  else if (result.outcome !== "ok") failure = `${result.outcome}: ${result.error} (HTTP ${result.status}, ${result.bytes} bytes)`;

  return {
    ...row,
    resolvedUrl: result.resolvedUrl ?? row.url,
    redirected: result.redirected === true,
    readAt,
    ...recordOf(result),
    challengeClass: classification.class,
    x402Version: parsed.version ?? null,
    challengeSource: parsed.source,
    payees,
    payeeCount: payees.length,
    payTo: payees[0] ?? null,
    payToAll: [...new Set(rawPayTo)],
    acceptCount: parsed.accepts.length,
    failure,
    noAddressCause: payees.length === 0 ? noAddressCauseOf({ ...row, status: result.status, challengeClass: classification.class, payeeCount: payees.length, payees, payToAll: [...new Set(rawPayTo)] }) : null,
  };
}

async function pool(items, worker, concurrency) {
  const out = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const i = cursor;
      cursor += 1;
      if (i >= items.length) return;
      out[i] = await worker(items[i]);
    }
  });
  await Promise.all(runners);
  return out;
}

const rows = artifact.rows.map((row) => ({
  ...row,
  resolvedUrl: typeof row.resolvedUrl === "string" && row.resolvedUrl !== "" ? row.resolvedUrl : row.url,
  redirected: row.redirected === true,
}));
const targets = rows.filter((row) => isRedirectStatus(row.status) && !hasRecordedPayee(row));
console.error(`reprobe-redirects: ${targets.length} row(s) answered 3xx with a null payee — re-probing with redirects followed`);
const reprobed = await pool(targets, probeRow, CONCURRENCY);
const byHost = new Map(reprobed.map((row) => [row.host, row]));
const updatedRows = rows.map((row) => byHost.get(row.host) ?? row);
assertNoUnresolvedRedirects(updatedRows, "payee-sweep");

const summary = derivePayeeSummary(updatedRows);
if (summary.closes !== true) fail(1, "reprobe-redirects: payee hosts + no-address hosts do not close to the swept count");
const recoveredPayees = updatedRows.filter((row) => {
  const before = rows.find((candidate) => candidate.host === row.host);
  return before && !hasRecordedPayee(before) && hasRecordedPayee(row);
}).length;

const payload = {
  ...artifact,
  rows: updatedRows,
  summary,
  method:
    `${artifact.method ?? ""} Every recorded row carries the resolved URL after redirects were followed (#1144); ` +
    "the 3xx-without-payee rows were re-probed at their stored path with redirects followed.",
  redirectReprobe: {
    at: new Date().toISOString(),
    rows: targets.length,
    resolved: reprobed.length,
    recoveredPayees,
    note: "rows whose stored path answered 3xx with a null payee on 2026-12-06, re-probed with redirects followed; no full re-sweep",
  },
};
if (DRY_RUN) {
  console.log(`reprobe-redirects: would update ${targets.length} row(s), recover ${recoveredPayees} payee(s) — dry run, nothing written`);
  process.exit(0);
}
writeProvenArtefact({
  path: OUT,
  payload,
  at: artifact.at,
  sourceTotal: artifact.sourceTotal ?? rows.length,
  fetched: artifact.fetched ?? rows.length,
  allowPartial: artifact.population?.sampled === true,
  reason: artifact.population?.sampled === true ? artifact.reason : undefined,
  label: "payee-sweep",
});
console.log(`reprobe-redirects: updated ${targets.length} row(s), recovered ${recoveredPayees} payee(s) — wrote ${OUT}`);
