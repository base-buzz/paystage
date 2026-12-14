#!/usr/bin/env node
/**
 * Build the page-path-liveness record behind the price index (#791).
 *
 * Reads the committed R133 sample (`scripts/fixtures/r133-page-sample.json`), classifies every
 * page-derived price as `live`, `stale-path` or `dead-host`, and writes
 * `apps/console/src/lib/page-path-liveness.generated.json`. The pricing output in that record contains
 * **live rows only**; the stale-path and dead-host rows are kept in `withheld` with their counts.
 *
 *   node scripts/gen-page-path-liveness.mjs           # classify the committed probes and write
 *   node scripts/gen-page-path-liveness.mjs --check   # exit 1 when the committed record is out of step
 *   node scripts/gen-page-path-liveness.mjs --probe   # OPTIONAL network half: re-probe every path, then write
 *
 * CI never calls `--probe`; it reads the committed bytes. `--probe` is the only network path in this
 * script, because CI has no network guarantee and another party's host can go down at any moment.
 *
 * Exit 0 written/in step · 1 refused or out of step · 2 the sample is unreadable.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { renderProvenArtefact, writeProvenArtefact } from "./lib/provenance.mjs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { derivePagePriceIndex, unprobedPagePrices } from "./lib/page-path-liveness.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SAMPLE = join(ROOT, "scripts/fixtures/r133-page-sample.json");
const OUT = join(ROOT, "apps/console/src/lib/page-path-liveness.generated.json");
const CHECK = process.argv.includes("--check");
const PROBE = process.argv.includes("--probe");

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

if (!existsSync(SAMPLE)) fail(2, `page-path-liveness: no sample at ${SAMPLE}`);

let sample;
try {
  sample = JSON.parse(readFileSync(SAMPLE, "utf8"));
} catch (error) {
  fail(2, `page-path-liveness: ${SAMPLE} is not readable JSON (${error instanceof Error ? error.message : String(error)})`);
}

const timeoutMs = 12_000;

/**
 * One probe through the shared recorder (#788/R131).
 *
 * A 404 is `not_found`; a timeout is `timeout`; a 200 with 0 bytes or with no body at all is a
 * `fetch_failure` carrying its status and size. **Only an `ok` record may be classified `live`** —
 * a path that did not deliver a body is not evidence that a page-derived price is still sold.
 */
async function probeUrl(url, method) {
  const result = await fetchRecorded(url, {
    method,
    headers: method === "POST" ? { "content-type": "application/json" } : undefined,
    body: method === "POST" ? "{}" : undefined,
    redirect: "follow",
    timeoutMs,
    attempts: 3,
    retryDelayMs: 500,
    // Any answered status below 500 is evidence the host/path exists; 404 is kept separate below.
    okStatuses: (status) => status >= 200 && status < 500,
  });
  return {
    ...recordOf(result),
    resolvedUrl: result.resolvedUrl ?? url,
    redirected: result.redirected === true,
    error: result.error,
    /** Kept apart from `error` so a caller can tell a timeout from a 0-byte 200 without parsing prose. */
  };
}

if (PROBE) {
  const readOn = new Date().toISOString().slice(0, 10);
  for (const row of sample.rows) {
    const path = await probeUrl(row.url, row.method);
    let root = { status: null, error: null, bytes: 0, outcome: "not_found", attempts: 0, elapsedMs: 0 };
    if (path.status === 404) {
      const origin = new URL(row.url).origin;
      root = await probeUrl(`${origin}/`, "GET");
    }
    row.probe = {
      pathResolvedUrl: path.resolvedUrl ?? path.url ?? row.url,
      pathRedirected: path.redirected === true,
      pathStatus: path.status,
      pathError: path.error,
      pathBytes: path.bytes,
      pathOutcome: path.outcome,
      pathAttempts: path.attempts,
      pathElapsedMs: path.elapsedMs,
      rootResolvedUrl: root.resolvedUrl ?? null,
      rootRedirected: root.redirected === true,
      rootStatus: root.status,
      rootError: root.error,
      rootBytes: root.bytes,
      rootOutcome: root.outcome,
      rootAttempts: root.attempts,
      rootElapsedMs: root.elapsedMs,
      readOn,
    };
    console.error(
      `page-path-liveness: probed ${row.host} ${row.url} — path ${path.status ?? path.outcome} (${path.bytes} bytes, ${path.attempts} attempt(s))`,
    );
  }
  writeFileSync(SAMPLE, `${JSON.stringify(sample, null, 2)}\n`);
  console.error(`page-path-liveness: updated probes in ${SAMPLE}`);
}

const derived = derivePagePriceIndex(sample);
if (derived.population.sampled === 0) fail(1, "page-path-liveness: the sample has no page-derived price");

/**
 * The record must never emit a page-derived price that was not probed live. Deriving already filters,
 * but this assertion makes the rule fail closed if the filter is ever weakened.
 */
const emitted = unprobedPagePrices(derived);
if (emitted.length > 0) {
  for (const problem of emitted) console.error(`  FAIL ${problem}`);
  fail(1, `page-path-liveness: refusing to write ${emitted.length} price(s) emitted without a live path probe`);
}

/**
 * #745: the proof describes the committed sample this record was derived from. Every row must carry a
 * probe; a row without one is a short capture and would be refused rather than classified as a state.
 */
const proof = {
  at: sample.sampledOn,
  sourceTotal: sample.rows.length,
  fetched: sample.rows.filter((row) => row.probe).length,
  label: "page-path-liveness",
};
const text = renderProvenArtefact({ payload: derived, ...proof });
if (CHECK) {
  if (!existsSync(OUT)) fail(1, `page-path-liveness: ${OUT} is missing — run node scripts/gen-page-path-liveness.mjs`);
  if (readFileSync(OUT, "utf8") !== text) {
    fail(1, "page-path-liveness: the committed record is out of step with the sample — run node scripts/gen-page-path-liveness.mjs");
  }
  console.log(
    `page-path-liveness: in step — ${derived.population.sampled} page prices: ${derived.population.live} live, ${derived.population.stalePath} stale path, ${derived.population.deadHost} dead host`,
  );
} else {
  writeProvenArtefact({ path: OUT, payload: derived, ...proof });
  console.log(
    `page-path-liveness: wrote ${OUT} — ${derived.population.live} live of ${derived.population.sampled}; withheld ${derived.population.stalePath} stale path and ${derived.population.deadHost} dead host`,
  );
}
