#!/usr/bin/env node
/**
 * Re-probe every row recorded as HTTP 404 in the 2026-12-06 host sweep, trying both methods and
 * following redirects before recording a final status (#1185 / R348).
 *
 *   node scripts/probe-dead-paths.mjs            # probe the committed 404 class and write the artefact
 *   node scripts/probe-dead-paths.mjs --dry-run  # probe, print the counts, write nothing
 *   node scripts/probe-dead-paths.mjs --check    # offline: re-derive every count from the committed rows
 *
 * Probe order per host: `GET`, then `POST {}` (an empty JSON body), then follow redirects for any
 * shape that answered 3xx. A 402 from any shape counts as payable; a 405 from any shape is recorded
 * as `alive-method-mismatch`, never as dead; dead requires GET and POST (after their redirects) to
 * both answer 404.
 *
 * Exit 0 written / in step · 1 refused · 2 an input or the artefact is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readChallenge } from "./lib/challenge-reader.mjs";
import {
  PROBE_SHAPES,
  SHAPES_TRIED,
  assertDeadPathProbeArtefact,
  buildProbeRow,
  summariseDeadPathProbe,
} from "./lib/dead-path-probe.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INPUT = join(ROOT, "docs/state/host-sweep-404-2026-12-06.json");
const OUT = join(ROOT, "apps/console/src/lib/dead-path-probe.generated.json");
const CHECK = process.argv.includes("--check");
const DRY_RUN = process.argv.includes("--dry-run");

const argValue = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? Number(process.argv[index + 1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const CONCURRENCY = argValue("concurrency", 16);
const TIMEOUT_MS = argValue("timeout-ms", 12_000);
const LIMIT = argValue("limit", 0);
const USER_AGENT = "PayStage dead-path probe (+https://paystage.xyz/method)";

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `dead-path-probe: no ${label} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `dead-path-probe: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const input = readJson(INPUT, "404-class input");
if (!Array.isArray(input.rows) || input.rows.length === 0) fail(2, "dead-path-probe: the input has no rows");

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `dead-path-probe: ${OUT} is missing — run node scripts/probe-dead-paths.mjs`);
  const artefact = readJson(OUT, "committed dead-path probe");
  let derived;
  try {
    derived = assertDeadPathProbeArtefact(artefact);
  } catch (error) {
    fail(1, `dead-path-probe: the committed artefact does not re-derive — ${error instanceof Error ? error.message : String(error)}`);
  }
  const inputHosts = new Set(input.rows.map((row) => row.host));
  const rowHosts = new Set(artefact.rows.map((row) => row.host));
  if (artefact.rows.length !== input.rows.length) {
    fail(1, `dead-path-probe: the artefact holds ${artefact.rows.length} rows, the 404 class has ${input.rows.length}`);
  }
  for (const host of inputHosts) {
    if (!rowHosts.has(host)) fail(1, `dead-path-probe: recorded 404 host ${host} is missing from the artefact`);
  }
  if (artefact.source?.file !== "docs/state/host-sweep-404-2026-12-06.json") {
    fail(1, "dead-path-probe: the artefact does not name the committed 404-class input");
  }
  if (artefact.source?.recordedRows !== input.rows.length) {
    fail(1, `dead-path-probe: the artefact declares ${artefact.source?.recordedRows} recorded rows, the input has ${input.rows.length}`);
  }
  console.log(
    `dead-path-probe: in step — ${derived.recorded} recorded 404s probed with ${derived.shapesTried.join(", ")}: ` +
      `${derived.dead} dead · ${derived.payable} payable (${derived.payableWithPayee} with a payee, ${derived.payableWithoutPayee} without) · ` +
      `${derived.aliveMethodMismatch} alive-method-mismatch · ${derived.other} other`,
  );
  process.exit(0);
}

const isRedirect = (status) => Number.isInteger(status) && status >= 300 && status < 400;
const METHOD_OF_SHAPE = { GET: "GET", "POST {}": "POST", "GET+redirects": "GET", "POST {}+redirects": "POST" };

/** One request for one shape. Never throws: a transport failure is a recorded attempt with status null. */
async function runAttempt(url, shape, timeoutMs) {
  const method = METHOD_OF_SHAPE[shape];
  const follow = shape.includes("redirects");
  const headers = { accept: "application/json, */*", "user-agent": USER_AGENT };
  if (method === "POST") headers["content-type"] = "application/json";
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: method === "POST" ? "{}" : undefined,
      redirect: follow ? "follow" : "manual",
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const text = await response.text().catch(() => "");
    let payee = null;
    let payeeSource = null;
    let bodyPayee = null;
    let headerPayee = null;
    let challengeSource = null;
    let challengeVersion = null;
    if (response.status === 402) {
      const firstPayee = (challenge) =>
        challenge.accepts.map((accept) => accept?.payTo).find((value) => typeof value === "string" && value.trim() !== "") ?? null;
      const fromBody = readChallenge({ body: text, headers: null });
      const fromHeader = readChallenge({ body: "", headers: response.headers });
      bodyPayee = firstPayee(fromBody);
      headerPayee = firstPayee(fromHeader);
      payee = bodyPayee ?? headerPayee;
      payeeSource = bodyPayee !== null ? "body" : headerPayee !== null ? "header" : null;
      challengeSource = payeeSource ?? fromHeader.source ?? fromBody.source ?? null;
      challengeVersion = fromBody.version ?? fromHeader.version ?? null;
    }
    return {
      shape,
      method,
      redirectsFollowed: follow,
      status: response.status,
      bytes: Buffer.byteLength(text, "utf8"),
      finalUrl: response.url || url,
      location: response.headers.get("location") ?? null,
      payee,
      payeeSource,
      bodyPayee,
      headerPayee,
      challengeSource,
      challengeVersion,
      error: null,
    };
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    return {
      shape,
      method,
      redirectsFollowed: follow,
      status: null,
      bytes: 0,
      finalUrl: url,
      location: null,
      payee: null,
      payeeSource: null,
      bodyPayee: null,
      headerPayee: null,
      challengeSource: null,
      challengeVersion: null,
      error: timedOut ? `no answer within ${timeoutMs} ms` : String(error?.message ?? error).slice(0, 160),
    };
  }
}

async function probeTarget(row) {
  const readAt = new Date().toISOString();
  const url = `https://${row.path}`;
  const attempts = [];
  attempts.push(await runAttempt(url, "GET", TIMEOUT_MS));
  if (attempts[0].status !== 402) {
    attempts.push(await runAttempt(url, "POST {}", TIMEOUT_MS));
  }
  /** Follow redirects only after the two method shapes, as #1185's order states. */
  for (const [baseShape, redirectShape] of [["GET", "GET+redirects"], ["POST {}", "POST {}+redirects"]]) {
    if (attempts.some((attempt) => attempt.status === 402)) break;
    const base = attempts.find((attempt) => attempt.shape === baseShape);
    if (base && isRedirect(base.status)) {
      attempts.push(await runAttempt(url, redirectShape, TIMEOUT_MS));
    }
  }
  return buildProbeRow({
    host: row.host,
    path: row.path,
    url,
    storedMethod: row.method ?? null,
    storedStatus: row.status ?? 404,
    readAt,
    attempts,
  });
}

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let cursor = 0;
  let done = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index]);
      done += 1;
      if (done % 25 === 0 || done === items.length) console.error(`dead-path-probe: ${done}/${items.length} probed`);
    }
  });
  await Promise.all(runners);
  return results;
}

const selected = LIMIT > 0 && LIMIT < input.rows.length ? input.rows.slice(0, LIMIT) : input.rows;
if (!DRY_RUN && selected.length !== input.rows.length) fail(1, "dead-path-probe: --limit is only for --dry-run; a partial probe is never written as the full class");
console.error(
  `dead-path-probe: probing ${selected.length} rows recorded as 404 · ${CONCURRENCY}-parallel · ${TIMEOUT_MS} ms · shapes ${PROBE_SHAPES.join(" → ")}`,
);
const startedAt = new Date().toISOString();
const rows = await runPool(selected, probeTarget, CONCURRENCY);
const finishedAt = new Date().toISOString();
if (rows.length !== selected.length) fail(1, `dead-path-probe: ${rows.length} rows for ${selected.length} targets — refusing to write a hole`);
for (const row of rows) {
  if (!row || typeof row !== "object" || typeof row.host !== "string") fail(1, "dead-path-probe: a probe returned no record");
}
const summary = summariseDeadPathProbe(rows);
if (summary.closes !== true) fail(1, "dead-path-probe: the four classes do not close to the recorded 404 class");

const payload = {
  schema: "paystage-dead-path-probe/v1",
  at: startedAt,
  probeWindow: { startedAt, finishedAt },
  source: {
    file: "docs/state/host-sweep-404-2026-12-06.json",
    recordedStatus: 404,
    recordedRows: input.rows.length,
    sweepAt: input.at ?? null,
    originalSweep: input.source?.file ?? "docs/state/host-sweep-2026-12-06.json",
    snapshot: input.source?.snapshot ?? null,
    note: input.source?.note ?? null,
  },
  method:
    "Each row recorded as HTTP 404 in the 2026-12-06 host sweep was re-probed in order: GET; POST with an empty JSON body; then redirects followed for any shape that answered 3xx. " +
    "Any 402 counts as payable; a 405 is recorded as alive-method-mismatch, never dead; dead requires both methods (after redirects) to answer 404. " +
    "Every row records which shape produced its final status and the shapes it tried.",
  shapesTried: [...SHAPES_TRIED],
  probeShapes: [...PROBE_SHAPES],
  sourceTotal: input.rows.length,
  fetched: rows.length,
  complete: true,
  summary,
  rows,
};

if (DRY_RUN) {
  console.log(JSON.stringify({ ...payload, rows: undefined }, null, 2));
  console.error("dead-path-probe: --dry-run — nothing written");
  process.exit(0);
}

/* The offline guard is the last step before writing, so a row that breaks the contract is never committed. */
try {
  assertDeadPathProbeArtefact(payload);
} catch (error) {
  fail(1, `dead-path-probe: refusing to write — ${error instanceof Error ? error.message : String(error)}`);
}

const { writeFileSync } = await import("node:fs");
writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(
  `dead-path-probe: ${summary.recorded} recorded 404s probed with ${summary.shapesTried.join(", ")}: ` +
    `${summary.dead} dead · ${summary.payable} payable (${summary.payableWithBodyPayee} body payee, ${summary.payableWithHeaderPayee} header payee) · ` +
    `${summary.aliveMethodMismatch} alive-method-mismatch · ${summary.other} other · wrote ${OUT}`,
);
