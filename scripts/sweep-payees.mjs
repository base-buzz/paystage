#!/usr/bin/env node
/**
 * Sweep every priced host once and record the payee address it advertises (#803 / R144).
 *
 * R144's finding is the reason this script exists: the observatory snapshot carries only a
 * `payoutAddressShared` **boolean**, so every published "sellers" figure was a count of hosts. The
 * address itself is in the `PAYMENT-REQUIRED` challenge, so this sweep stores **the address per
 * host** and the seller count becomes **distinct payees** — never a boolean, never a host count.
 *
 * One request per host, at the first path its provider record lists, through #788's
 * `fetchRecorded` (status, bytes, attempts and outcome on every probe) and #790's
 * `challenge-reader` (x402 v1 and v2, the header and the body, five named classes).
 *
 *   node scripts/sweep-payees.mjs                    # sweep the whole population and write the artefact
 *   node scripts/sweep-payees.mjs --hosts 300        # a stated, labelled offset-stride sample (never the first N)
 *   node scripts/sweep-payees.mjs --check            # offline: re-derive every count, refuse a mislabelled artefact
 *   node scripts/sweep-payees.mjs --recount          # offline: re-derive the payee columns from the committed rows
 *   node scripts/sweep-payees.mjs --dry-run          # sweep, print the numbers, write nothing
 *
 * **A partial capture is never published as complete.** `--hosts N` (or an interrupted run) writes
 * `complete:false` with a written reason and `population.sampled:true`; `--dry-run` writes nothing at
 * all. The guard (`--check`) refuses a partial artefact that forgot either label.
 *
 * `--recount` is the offline half of the generator (#943): it re-derives the distinct-payee column,
 * the raw-string audit and the summary from the artefact's own committed rows. It never probes the
 * network, and `--check` refuses the result if any of those numbers stop re-deriving.
 *
 * Exit 0 written / in step · 1 refused · 2 an input or the artifact is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { classifyChallenge, readChallenge } from "./lib/challenge-reader.mjs";
import { sampleRows } from "./lib/api-sample.mjs";
import {
  assertPayeeArtefact,
  derivePayeeSummary,
  noAddressCauseOf,
  normalisePayee,
  PAYEE_COUNT_METHOD,
  payeeCountOf,
} from "./lib/payee-sweep.mjs";
import { writeProvenArtefact } from "./lib/provenance.mjs";
import {
  ARCHIVE_MARKER,
  DEFAULT_ARCHIVE_ROOT,
  archiveChallenge,
  assertProbeChallengesArchived,
  challengeArchivePointer,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const CHECK = process.argv.includes("--check");
const RECOUNT = process.argv.includes("--recount");
const DRY_RUN = process.argv.includes("--dry-run");

const argValue = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? Number(process.argv[index + 1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const SAMPLE_HOSTS = argValue("hosts", 0);
const CONCURRENCY = argValue("concurrency", 24);
const TIMEOUT_MS = argValue("timeout-ms", 6000);
const ATTEMPTS = argValue("attempts", 1);
const USER_AGENT = "PayStage payee sweep (+https://paystage.xyz/method)";

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `payee-sweep: no ${label} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `payee-sweep: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const pathOf = (url) => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return null;
  }
};

/**
 * The population: every provider record that carries a URL, one row per host. Two records for the
 * same host are collapsed by host so the sweep cannot count one seller twice.
 *
 * Ordering: sorted by host ascending. That order is independent of price and of a host's measured
 * behaviour, so it is a stable axis to stride over; it is not a ranking, and `--hosts n` no longer
 * takes the alphabetical head (see the sample below).
 */
function deriveTargets(providers) {
  const rows = Array.isArray(providers.providers) ? providers.providers : [];
  const byHost = new Map();
  for (const row of rows) {
    if (typeof row?.host !== "string" || typeof row.url !== "string" || !/^https?:\/\//.test(row.url)) continue;
    const path = pathOf(row.url);
    if (path === null || byHost.has(row.host)) continue;
    byHost.set(row.host, {
      host: row.host,
      url: row.url,
      path,
      method: String(row.method || "GET").toUpperCase(),
      priceUsd: typeof row.priceUsd === "number" && Number.isFinite(row.priceUsd) ? row.priceUsd : null,
    });
  }
  return [...byHost.values()].sort((a, b) => a.host.localeCompare(b.host));
}

/** One request through #788's recorder; #790's reader names what came back. */
async function probe(target) {
  const readAt = new Date().toISOString();
  const isPost = target.method === "POST";
  const result = await fetchRecorded(target.url, {
    method: isPost ? "POST" : "GET",
    headers: {
      accept: "application/json, */*",
      "user-agent": USER_AGENT,
      ...(isPost ? { "content-type": "application/json" } : {}),
    },
    body: isPost ? "{}" : undefined,
    redirect: "manual",
    timeoutMs: TIMEOUT_MS,
    attempts: ATTEMPTS,
    retryDelayMs: 300,
    okStatuses: (status) => status >= 200 && status < 500,
    parse: (text, response) => readChallenge({ body: text, headers: response?.headers }),
    isEmpty: (parsed) => !parsed || !Array.isArray(parsed.accepts) || parsed.accepts.length === 0,
  });

  const parsed = result.parsed ?? { source: null, version: null, accepts: [], payload: null };
  const classification = classifyChallenge(result, parsed, { listed: true });
  /** #1200: every 402 challenge is kept verbatim before the row can be written. */
  const challengeArchive =
    result.status === 402 && !DRY_RUN
      ? challengeArchivePointer(
          archiveChallenge({
            root: DEFAULT_ARCHIVE_ROOT,
            host: target.host,
            url: target.url,
            path: target.path,
            method: target.method,
            status: result.status,
            statusText: result.statusText,
            headers: result.headers,
            body: result.body,
            readAt,
            source: "payee-sweep",
          }),
        )
      : null;
  /** Every raw `payTo` the challenge published, then the count-able addresses among them. */
  const rawPayTo = parsed.accepts.map((accept) => accept.payTo).filter((value) => typeof value === "string");
  const payees = [...new Set(parsed.accepts.map((accept) => normalisePayee(accept?.payTo)).filter((value) => value !== null))].sort();

  let failure = null;
  if (result.outcome === "not_found") failure = "page-listed path answered HTTP 404 — stale path, not a payee failure";
  else if (result.outcome === "timeout") failure = `no answer within ${TIMEOUT_MS} ms after ${result.attempts} attempt(s)`;
  else if (result.status === null) failure = `no HTTP status (${result.error ?? result.outcome})`;
  else if (result.status !== 402) failure = `answered HTTP ${result.status} with ${result.bytes} bytes, not a 402 challenge`;
  else if (parsed.accepts.length === 0) failure = `answered 402 without a readable accepts[] block (${result.bytes} bytes)`;
  else if (result.outcome !== "ok") failure = `${result.outcome}: ${result.error} (HTTP ${result.status}, ${result.bytes} bytes)`;

  const row = {
    host: target.host,
    url: target.url,
    path: target.path,
    method: target.method,
    priceUsd: target.priceUsd,
    readAt,
    ...recordOf(result),
    challengeClass: classification.class,
    x402Version: parsed.version ?? null,
    challengeSource: parsed.source,
    /** The address itself is stored — a boolean about a payout is exactly what R144 found unusable. */
    payees,
    /** #943: the distinct-payee column, derived from this row's own payees. */
    payeeCount: payees.length,
    payTo: payees[0] ?? null,
    payToAll: [...new Set(rawPayTo)],
    acceptCount: parsed.accepts.length,
    failure,
    challengeArchive,
  };
  row.noAddressCause = payees.length === 0 ? noAddressCauseOf(row) : null;
  return row;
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
      if (done % 250 === 0 || done === items.length) console.error(`payee-sweep: ${done}/${items.length} probed`);
    }
  });
  await Promise.all(runners);
  return results;
}

const providers = readJson(PROVIDERS, "provider-resources record");
const targets = deriveTargets(providers);

if (targets.length === 0) fail(1, "payee-sweep: no provider carries a URL — refusing to sweep an empty population");

const todayNz = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

function buildArtefact(rows, startedAt, finishedAt, sampleSize) {
  const summary = derivePayeeSummary(rows);
  const sampled = rows.length < targets.length;
  return {
    schema: "paystage-payee-sweep/v1",
    challengeArchive: ARCHIVE_MARKER,
    sweepDate: todayNz(),
    timeZone: "Pacific/Auckland",
    method:
      "One fetch per priced host at the first path its provider record lists, through #788 fetchRecorded (status, bytes, attempts, outcome) and #790 challenge-reader (x402 v1 and v2, header and body). " +
      "The payTo address from the challenge is stored per host; the published seller count is distinct payees, and a host with no readable payTo is counted in the no-address line, never as a seller. " +
      PAYEE_COUNT_METHOD,
    /** #943: one statement of the counting method, so the page never re-describes it differently. */
    payeeCountMethod: PAYEE_COUNT_METHOD,
    source: {
      providers: {
        capturedOn: providers?.source?.capturedOn ?? null,
        source: "apps/console/src/lib/provider-resources.generated.json",
        note: "one row per host with a priced resource path; the path and method come from the provider's own page",
      },
    },
    population: {
      withListedPath: targets.length,
      swept: rows.length,
      sampled,
      sampleMode: sampled ? "stride" : null,
      sampleSize: sampleSize ?? rows.length,
      remaining: targets.length - rows.length,
      note: sampled
        ? `a stated offset-stride sample of ${rows.length} of ${targets.length} hosts; every ceil(${targets.length}/${rows.length})-th host from the host-sorted population, so no alphabetical head is read as the population; the remaining ${targets.length - rows.length} are unswept, and this artefact says so`
        : "every host with a listed path was swept once",
    },
    sweepWindow: { startedAt, finishedAt },
    summary,
    rows,
  };
}

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `payee-sweep: ${OUT} is missing — run node scripts/sweep-payees.mjs`);
  const artefact = readJson(OUT, "committed payee sweep");
  let derived;
  try {
    derived = assertPayeeArtefact(artefact);
  } catch (error) {
    fail(1, `payee-sweep: the committed artefact does not re-derive — ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(artefact?.sweepDate))) fail(1, "payee-sweep: the committed artefact has no sweep date");
  /**
   * The population is re-derived from the provider capture, so a sweep that no longer covers the
   * hosts we publish is stale rather than merely old — the same rule the unvisited probe follows.
   */
  if (artefact?.population?.withListedPath !== targets.length) {
    fail(
      1,
      `payee-sweep: the artefact covers ${artefact?.population?.withListedPath} hosts, the provider capture has ${targets.length} — re-run the sweep`,
    );
  }
  console.log(
    `payee-sweep: in step — ${derived.distinctPayees} distinct payees from ${derived.distinctPayeeStrings} raw payee strings ` +
      `(${derived.caseOnlyDuplicates} case-only, ${derived.zeroAddressStrings} zero address) across ${derived.hostsWithPayTo} hosts with a payTo, ` +
      `from a ${derived.hostsSwept}-host ${artefact.population.sampled ? "sample" : "sweep"}; ${derived.noAddress} no address; ` +
      `sweep date ${artefact.sweepDate}`,
  );
  process.exit(0);
}

/**
 * #943: re-derive the payee columns from the committed rows and write them back. This is the offline
 * half of the generator, not a second sweep: no socket is opened, the probe fields are preserved
 * verbatim, and only `payeeCount`, the raw-string audit and `summary` are recomputed. The same
 * `assertPayeeArtefact` that `--check` runs then refuses the result if it stopped deriving.
 */
if (RECOUNT) {
  if (!existsSync(OUT)) fail(1, `payee-sweep: ${OUT} is missing — run node scripts/sweep-payees.mjs first`);
  const artefact = readJson(OUT, "committed payee sweep");
  if (!Array.isArray(artefact?.rows)) fail(2, "payee-sweep: the committed artefact has no rows to recount");
  const rows = artefact.rows.map((row) => ({ ...row, payeeCount: payeeCountOf(row) }));
  const summary = derivePayeeSummary(rows);
  if (summary.closes !== true) fail(1, "payee-sweep: payee hosts + no-address hosts do not close to the swept count");
  const method = String(artefact.method ?? "");
  const payload = {
    ...artefact,
    method: method.includes(PAYEE_COUNT_METHOD) ? method : `${method} ${PAYEE_COUNT_METHOD}`.trim(),
    payeeCountMethod: PAYEE_COUNT_METHOD,
    rows,
    summary,
  };
  const sampled = artefact?.population?.sampled === true;
  writeProvenArtefact({
    path: OUT,
    payload,
    at: artefact.at,
    sourceTotal: artefact.sourceTotal,
    fetched: artefact.fetched,
    allowPartial: sampled,
    reason: sampled ? artefact.reason : undefined,
    label: "payee-sweep",
  });
  console.log(
    `payee-sweep: recounted offline from the committed rows — ${summary.distinctPayeeStrings} raw payee strings → ` +
      `${summary.distinctPayees} distinct payees (${summary.caseOnlyDuplicates} case-only duplicates, ${summary.zeroAddressStrings} zero address); ` +
      `the network probe was not re-run`,
  );
  process.exit(0);
}

/**
 * #918: a bounded run is an **offset stride over the full population**, never a prefix. `targets` is
 * host-sorted, so the old prefix slice measured the alphabetical head only. The
 * stride takes every ceil(len/n)-th host from offset 0, passing the whole population to the sampler.
 */
const selected = sampleRows(targets, {
  n: SAMPLE_HOSTS > 0 && SAMPLE_HOSTS < targets.length ? SAMPLE_HOSTS : targets.length,
  mode: "stride",
});
const startedAt = new Date().toISOString();
console.error(
  `payee-sweep: probing ${selected.length}/${targets.length} hosts, ${CONCURRENCY}-parallel, ${TIMEOUT_MS} ms, ${ATTEMPTS} attempt(s)` +
    (selected.length < targets.length ? " — a stated sample, labelled in the artefact" : ""),
);
const rows = await runPool(selected, probe, CONCURRENCY);
const finishedAt = new Date().toISOString();

if (rows.length !== selected.length) fail(1, `payee-sweep: ${rows.length} records for ${selected.length} targets — refusing to write a hole`);
for (const row of rows) {
  if (!row || typeof row !== "object" || typeof row.host !== "string") fail(1, "payee-sweep: a probe returned no record");
}

if (!DRY_RUN) assertProbeChallengesArchived(rows, { label: "payee-sweep" });
const payload = buildArtefact(rows, startedAt, finishedAt, selected.length);
const derived = derivePayeeSummary(rows);
if (derived.closes !== true) fail(1, "payee-sweep: payee hosts + no-address hosts do not close to the swept count");

const headline =
  `payee-sweep: ${derived.hostsSwept} hosts swept · ${derived.distinctPayees} distinct payees (${derived.distinctPayeeStrings} raw strings, ` +
  `${derived.caseOnlyDuplicates} case-only, ${derived.zeroAddressStrings} zero) · ` +
  `${derived.hostsWithPayTo} hosts with a payTo (${derived.hostsPerPayee} hosts/payee) · ` +
  `${derived.noAddress} no address (${Object.entries(derived.noAddressCause).map(([cause, count]) => `${count} ${cause}`).join(" · ") || "none"}) · ` +
  `${payload.population.sampled ? `SAMPLE ${rows.length}/${targets.length}` : "full sweep"} · ${payload.sweepDate}`;

if (DRY_RUN) {
  console.log(headline);
  console.log(`payee-sweep: --dry-run — nothing written (would be ${OUT})`);
  process.exit(0);
}

writeProvenArtefact({
  path: OUT,
  payload,
  at: startedAt,
  sourceTotal: targets.length,
  fetched: rows.length,
  allowPartial: payload.population.sampled,
  reason: payload.population.sampled
    ? `stated offset-stride sample: ${rows.length} of ${targets.length} hosts swept; the remaining ${targets.length - rows.length} are unswept and published as a labelled sample, not a full count`
    : undefined,
  label: "payee-sweep",
});
console.log(headline);
console.log(`payee-sweep: wrote ${OUT}`);
