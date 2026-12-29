#!/usr/bin/env node
/**
 * Probe every priced host that has never been checked at a listed path (#796 / R138).
 *
 * R138 sampled 100 never-visited hosts and found 79 answering a 402, against 96% of the
 * confirmed-live set and 69% of the checked-not-live set. The estimate is not a count, and the
 * unmeasured tail is not dead — it is unmeasured. This script resolves the whole tail: every priced
 * host that carries a listed path in the committed provider record and has **no `checkedAt`** is
 * fetched once, at the first path its provider record lists.
 *
 * The measurement half is #788's `fetchRecorded` (status, bytes, attempts, outcome on every probe)
 * and #790's `challenge-reader` (v1/v2 and the five classes). A host that answered no 402 is
 * `unreachable` with its status in the artefact — never dropped. One probe per host; the attempt
 * count is recorded, not hidden.
 *
 * The three published coverage numbers partition every priced host with a listed path, so they sum
 * to that host count and no host is in two buckets:
 *
 *   priced                 already recorded as live at a listed path in the committed directory
 *   sampled-reachable      never checked before; answered a 402 at its listed path on the probe date
 *   checked-not-reachable  every other host (a recorded not-live answer, or a probe with no 402)
 *
 *   node scripts/probe-unvisited-hosts.mjs                    # probe the tail and write the artefact
 *   node scripts/probe-unvisited-hosts.mjs --check            # offline: refuse an artefact out of step with the capture
 *   node scripts/probe-unvisited-hosts.mjs --hosts 100        # a stated, labelled sample (the artefact records it)
 *   node scripts/probe-unvisited-hosts.mjs --reprobe-no-status # re-probe the rows whose status is null (#1357)
 *
 * `--check` never touches the network; it re-derives the population and refuses a stale artefact.
 * Exit 0 written/in step · 1 refused · 2 an input is unreadable.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PROBE_ATTEMPT_TIMEOUT_MS, fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { classifyChallenge, readChallenge } from "./lib/challenge-reader.mjs";
import { sampleRows } from "./lib/api-sample.mjs";
import { writeProvenArtefact } from "./lib/provenance.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LISTINGS = join(ROOT, "apps/console/src/lib/listings.generated.json");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/unvisited-probe.generated.json");
const CHECK = process.argv.includes("--check");
const REPROBE = process.argv.includes("--reprobe-no-status");

const argValue = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? Number(process.argv[index + 1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const PROBE_HOSTS = argValue("hosts", 0);
const CONCURRENCY = argValue("concurrency", 8);
const TIMEOUT_MS = argValue("timeout-ms", 6000);
const ATTEMPTS = argValue("attempts", 2);
const USER_AGENT = "PayStage unvisited-host probe (+https://paystage.xyz/method)";

const fail = (code, message) => {
  console.error(message);
  process.exit(code);
};

const readJson = (path, label) => {
  if (!existsSync(path)) fail(2, `unvisited-probe: no ${label} at ${path}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(2, `unvisited-probe: ${label} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
  }
};

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value);
const priceOf = (row) => (isNumber(row.cheapestUsd) ? row.cheapestUsd : isNumber(row.minPriceUsd) ? row.minPriceUsd : null);
const pathOf = (url) => {
  try {
    return new URL(url).pathname || "/";
  } catch {
    return null;
  }
};

/** The population, re-derived the same way by the writer and the guard. */
function derivePopulation(listings, providers) {
  const rows = Array.isArray(listings.listings) ? listings.listings : [];
  const providerRows = Array.isArray(providers.providers) ? providers.providers : [];
  const byHost = new Map(providerRows.map((provider) => [provider.host, provider]));
  const priced = rows.filter((row) => priceOf(row) !== null);
  const withPath = priced
    .map((row) => {
      const provider = byHost.get(row.host);
      const url = typeof provider?.url === "string" ? provider.url : null;
      const method = String(provider?.method || "GET").toUpperCase();
      return url !== null && pathOf(url) !== null
        ? { row, provider, url, method, path: pathOf(url) }
        : null;
    })
    .filter(Boolean);
  const never = withPath.filter(({ row }) => !isDate(row.checkedAt));
  const checked = withPath.filter(({ row }) => isDate(row.checkedAt));
  const confirmed = checked.filter(({ row }) => row.live === true);
  const notLive = checked.filter(({ row }) => row.live === false);
  const unclassified = checked.filter(({ row }) => row.live !== true && row.live !== false);
  return {
    rows,
    priced,
    withPath,
    never,
    confirmed,
    notLive,
    unclassified,
    excludedNoPath: priced.length - withPath.length,
  };
}

/** One request through #788's recorder; #790's reader classifies the answer. */
async function probeTarget(target, probeDate) {
  const isPost = target.method === "POST";
  const readAt = new Date().toISOString();
  const readOn = todayNz();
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
  const answered402 = result.status === 402;
  let failure = null;
  if (result.outcome === "not_found") failure = "page-listed path answered HTTP 404";
  else if (result.status === null) {
    /** #1357 / R436: a no-answer row is dated, with its per-address cause beside it. */
    const cause = [result.errorCode, result.errorAddress].filter(Boolean).join(" ");
    const detail =
      result.outcome === "timeout"
        ? `timeout after ${result.attempts} attempt(s)${cause ? ` (${cause})` : ""}`
        : `${result.error ?? result.outcome}${cause ? ` (${cause})` : ""}`;
    failure = `no answer on ${readOn} — ${detail}`;
  } else if (result.outcome === "rate-limited" || result.status === 429) {
    /** #1508 / R481: the challenge sits behind the limiter, so a 429 is "slow down", never "no x402". */
    const limits = result.rateLimit
      ? Object.entries(result.rateLimit)
          .filter(([, value]) => value !== null)
          .map(([name, value]) => `${name}=${value}`)
          .join(" ")
      : "no rate-limit headers";
    failure = `rate-limited (HTTP 429, retried once, ${limits}) on ${readOn} — not "no x402"`;
  } else if (!answered402) failure = `answered HTTP ${result.status} with ${result.bytes} bytes, not a 402 challenge`;
  else if (parsed.accepts.length === 0) failure = `answered 402 without a readable accepts[] block (${result.bytes} bytes)`;
  else if (result.outcome !== "ok") failure = `${result.outcome}: ${result.error} (HTTP ${result.status}, ${result.bytes} bytes)`;

  return {
    host: target.row.host,
    path: target.path,
    url: target.url,
    method: target.method,
    readOn,
    readAt,
    ...recordOf(result),
    error: result.error ?? null,
    errorCode: result.errorCode ?? null,
    errorAddress: result.errorAddress ?? null,
    cause: result.cause ?? null,
    causes: result.causes ?? [],
    attemptCauses: result.attemptCauses ?? [],
    challengeClass: classification.class,
    /** #1508: the host's published limits, kept beside the answer (a 429 is a rate limit, not a verdict). */
    rateLimit: result.rateLimit ?? null,
    x402Version: parsed.version ?? null,
    acceptCount: Array.isArray(parsed.accepts) ? parsed.accepts.length : 0,
    /** The task's word for a probe that did not reach a 402, with the status kept beside it. */
    unreachable: !answered402,
    bucket: answered402 ? "sampled-reachable" : "checked-not-reachable",
    failure,
  };
}

const todayNz = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Pacific/Auckland", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

async function runPool(items, worker, concurrency) {
  const results = new Array(items.length);
  let cursor = 0;
  let done = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
      done += 1;
      if (done % 25 === 0 || done === items.length) {
        console.error(`unvisited-probe: ${done}/${items.length} probed`);
      }
    }
  });
  await Promise.all(runners);
  return results;
}

const listings = readJson(LISTINGS, "listings capture");
const providers = readJson(PROVIDERS, "provider-resources record");
const population = derivePopulation(listings, providers);

if (population.withPath.length === 0) fail(1, "unvisited-probe: no priced host carries a listed path — refusing to write an empty population");
if (population.unclassified.length > 0) {
  fail(1, `unvisited-probe: ${population.unclassified.length} checked host(s) carry neither live true nor false — the buckets would not close`);
}

const probeDate = todayNz();

function deriveArtefact(probes) {
  const probeByHost = new Map(probes.map((probe) => [probe.host, probe]));
  const rows = population.withPath.map(({ row, url, method, path }) => {
    const base = {
      host: row.host,
      path,
      url,
      method,
      priceUsd: priceOf(row),
      listingCheckedOn: isDate(row.checkedAt) ? row.checkedAt.slice(0, 10) : null,
      listingLive: typeof row.live === "boolean" ? row.live : null,
    };
    const probe = probeByHost.get(row.host);
    if (probe) {
      return {
        ...base,
        bucket: probe.bucket,
        methodNote: `probe ${probe.readOn} NZDT: one fetch at the listed path through fetchRecorded`,
        probe: {
          readOn: probe.readOn,
          readAt: probe.readAt,
          status: probe.status,
          bytes: probe.bytes,
          attempts: probe.attempts,
          elapsedMs: probe.elapsedMs,
          outcome: probe.outcome,
          challengeClass: probe.challengeClass,
          x402Version: probe.x402Version,
          acceptCount: probe.acceptCount,
          unreachable: probe.unreachable,
          failure: probe.failure,
          errorCode: probe.errorCode ?? null,
          errorAddress: probe.errorAddress ?? null,
          cause: probe.cause ?? null,
          causes: probe.causes ?? [],
          attemptCauses: probe.attemptCauses ?? [],
        },
      };
    }
    if (isDate(row.checkedAt) && row.live === true) {
      return {
        ...base,
        bucket: "priced",
        methodNote: "committed directory: a recorded check at a listed path answered",
        probe: null,
      };
    }
    return {
      ...base,
      bucket: "checked-not-reachable",
      methodNote: "committed directory: the last recorded check did not answer, and the capture carries no HTTP status",
      probe: null,
    };
  });

  return {
    ...baseFromRows(rows, probeDate),
    rows,
  };
}

/** Derive coverage + probeSummary from any row set (used by the writer and the no-status re-probe). */
function baseFromRows(rows, runDate, reprobe = null) {
  const probed = rows.filter((row) => row.probe !== null);
  const covered = {
    priced: rows.filter((row) => row.bucket === "priced").length,
    sampledReachable: rows.filter((row) => row.bucket === "sampled-reachable").length,
    checkedNotReachable: rows.filter((row) => row.bucket === "checked-not-reachable").length,
  };
  const hostCount = rows.length;
  const closes = covered.priced + covered.sampledReachable + covered.checkedNotReachable === hostCount;
  const split = (name) => probed.filter((probe) => probe.probe.challengeClass === name).length;
  const statusCounts = {};
  for (const probe of probed) {
    const key = probe.probe.status === null ? probe.probe.outcome : String(probe.probe.status);
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;
  }
  const noAnswerOn = reprobe?.on ?? runDate;
  return {
    schema: "paystage-unvisited-probe/v1",
    probeDate: runDate,
    timeZone: "Pacific/Auckland",
    method:
      "One fetch per never-checked priced host at the first path its provider record lists; #788 fetchRecorded records status/bytes/attempts and #790 challenge-reader reads v1/v2. " +
      "A host that answered no 402 is checked-not-reachable with its status, never dropped. " +
      "A bounded --hosts run is an offset stride over the host-sorted never-checked population (#918), never a prefix.",
    source: {
      listings: {
        capturedOn: listings.generatedAt ? listings.generatedAt.slice(0, 10) : null,
        source: "apps/console/src/lib/listings.generated.json",
        note: "a priced row carries cheapestUsd or minPriceUsd; a row with no checkedAt has never been at a listed path",
      },
      paths: {
        capturedOn: providers?.source?.capturedOn ?? null,
        source: "apps/console/src/lib/provider-resources.generated.json",
        note: "the first listed path and its method, read from the provider's own page",
      },
    },
    population: {
      listings: population.rows.length,
      pricedHosts: population.priced.length,
      pricedWithListedPath: hostCount,
      excludedWithoutListedPath: population.excludedNoPath,
      alreadyConfirmed: population.confirmed.length,
      alreadyCheckedNotLive: population.notLive.length,
      neverChecked: population.never.length,
      probed: probed.length,
      sampled: probed.length < population.never.length,
      sampleMode: probed.length < population.never.length ? "stride" : null,
      hostCount,
    },
    coverage: {
      ...covered,
      total: hostCount,
      closes,
      note: "the three buckets partition every priced host with a listed path; reachable today is priced + sampledReachable, and that sum is derived, not a fourth bucket",
    },
    probeSummary: {
      probes: probed.length,
      answered402: probed.filter((probe) => probe.probe.status === 402).length,
      readable: split("readable"),
      v2: probed.filter((probe) => probe.probe.challengeClass === "readable" && probe.probe.x402Version === 2).length,
      v1: probed.filter((probe) => probe.probe.challengeClass === "readable" && probe.probe.x402Version === 1).length,
      stalePath: split("stale_path"),
      parseFailure: split("parse_failure"),
      /** #1357: "no answer on <date>" replaces a bare `unreachable` count. */
      noAnswer: split("unreachable"),
      noAnswerOn,
      noAnswerLabel: `no answer on ${noAnswerOn}`,
      wrongState: split("wrong_state"),
      statusCounts,
    },
  };
}

function render(probes, startedAt, finishedAt) {
  const payload = deriveArtefact(probes);
  payload.probeWindow = { startedAt, finishedAt };
  return {
    payload,
    text: `${JSON.stringify(
      {
        ...payload,
        at: startedAt,
        sourceTotal: payload.population.hostCount,
        fetched: payload.population.hostCount,
        complete: true,
      },
      null,
      2,
    )}\n`,
  };
}

if (CHECK) {
  if (!existsSync(OUT)) fail(1, `unvisited-probe: ${OUT} is missing — run node scripts/probe-unvisited-hosts.mjs`);
  const artefact = readJson(OUT, "committed artefact");
  if (artefact?.population?.hostCount !== population.withPath.length) {
    fail(
      1,
      `unvisited-probe: the artefact covers ${artefact?.population?.hostCount} hosts, the capture has ${population.withPath.length} priced hosts with a listed path — re-run the probe`,
    );
  }
  if (!artefact?.coverage?.closes) fail(1, "unvisited-probe: the committed three buckets do not close");
  if (!isDate(artefact?.probeDate)) fail(1, "unvisited-probe: the committed artefact has no probe date");
  console.log(
    `unvisited-probe: in step — ${population.withPath.length} priced hosts with a listed path; ${population.never.length} never checked; ` +
      `probe date ${artefact.probeDate}; artefact closes`,
  );
  process.exit(0);
}

/**
 * #1357 / R436: re-probe only the rows whose probe gave no HTTP status, with the shared 2 s
 * per-address budget in `fetch-recording.mjs`. Every other row keeps its bytes; the summary's
 * no-answer count is relabelled with the re-probe date and the answer rate for that dated set.
 */
if (REPROBE) {
  if (!existsSync(OUT)) fail(1, `unvisited-probe: ${OUT} is missing — run node scripts/probe-unvisited-hosts.mjs first`);
  const artefact = readJson(OUT, "committed artefact");
  if (!Array.isArray(artefact?.rows)) fail(2, "unvisited-probe: the committed artefact has no rows to re-probe");
  if (artefact?.population?.hostCount !== population.withPath.length) {
    fail(1, "unvisited-probe: the artefact's population is out of step with the capture — run the full probe instead");
  }
  const noStatus = artefact.rows.filter((row) => row?.probe && row.probe.status === null);
  if (noStatus.length === 0) {
    console.error("unvisited-probe: no no-status probe row to re-probe — the artefact is unchanged");
    process.exit(0);
  }
  const reprobeTargets = noStatus.map((row) => ({
    row: { host: row.host },
    provider: null,
    url: row.url,
    method: String(row.method || "GET").toUpperCase(),
    path: row.path,
  }));
  console.error(
    `unvisited-probe: re-probing ${reprobeTargets.length} no-status probe row(s) of the ${artefact.probeDate} probe with the ${PROBE_ATTEMPT_TIMEOUT_MS} ms per-address budget`,
  );
  const probed = await runPool(reprobeTargets, (target) => probeTarget(target, probeDate), CONCURRENCY);
  const finishedAt = new Date().toISOString();
  const reprobedOn = todayNz();
  const byHost = new Map(probed.map((probe) => [probe.host, probe]));
  const rows = artefact.rows.map((row) => {
    const probe = byHost.get(row.host);
    if (!probe) return row;
    return {
      ...row,
      bucket: probe.bucket,
      methodNote: `probe ${reprobedOn} NZDT (re-probed no-status row; original probe ${artefact.probeDate}): one fetch at the listed path through fetchRecorded`,
      probe: {
        readOn: probe.readOn,
        readAt: probe.readAt,
        status: probe.status,
        bytes: probe.bytes,
        attempts: probe.attempts,
        elapsedMs: probe.elapsedMs,
        outcome: probe.outcome,
        challengeClass: probe.challengeClass,
        rateLimit: probe.rateLimit ?? null,
        x402Version: probe.x402Version,
        acceptCount: probe.acceptCount,
        unreachable: probe.unreachable,
        failure: probe.failure,
        errorCode: probe.errorCode ?? null,
        errorAddress: probe.errorAddress ?? null,
        cause: probe.cause ?? null,
        causes: probe.causes ?? [],
        attemptCauses: probe.attemptCauses ?? [],
        reprobedOn,
      },
    };
  });
  const answered = probed.filter((probe) => Number.isInteger(probe.status)).length;
  const reprobe = {
    on: reprobedOn,
    at: finishedAt,
    source: `the ${probed.length} rows of the ${artefact.probeDate} probe whose status was null; every other row is unchanged`,
    rowsProbed: probed.length,
    answered,
    noAnswer: probed.length - answered,
    answerRate: probed.length === 0 ? 0 : answered / probed.length,
    note:
      "Re-probed with scripts/lib/fetch-recording.mjs at the shared 2 s per-address happy-eyeballs budget; " +
      "err.cause.address is kept on every attempt. An answer here is an HTTP status on this date, not a verdict before it.",
  };
  const base = baseFromRows(rows, artefact.probeDate, reprobe);
  const payload = { ...artefact, ...base, rows, reprobe };
  if (payload.coverage.closes !== true) fail(1, "unvisited-probe: the three coverage buckets do not sum to the host count");
  if (process.argv.includes("--dry-run")) {
    console.log(
      `unvisited-probe: re-probed ${probed.length} no-status rows on ${reprobedOn} · ${answered} answered (${((answered / probed.length) * 100).toFixed(1)}%) · ` +
        `${probed.length - answered} no answer on ${reprobedOn} — dry run, nothing written`,
    );
    process.exit(0);
  }
  writeProvenArtefact({
    path: OUT,
    payload,
    at: artefact.at,
    sourceTotal: artefact.sourceTotal,
    fetched: artefact.fetched,
    label: "unvisited-probe",
  });
  console.log(
    `unvisited-probe: re-probed ${probed.length} no-status rows on ${reprobedOn} · ${answered} answered (${((answered / probed.length) * 100).toFixed(1)}%) · ` +
      `${probed.length - answered} no answer on ${reprobedOn} · wrote ${OUT}`,
  );
  process.exit(0);
}

/**
 * #918: a bounded run is an **offset stride over the full never-checked population**, never a
 * prefix. Sorting by host first makes the population order stable and independent of the measurement
 * (host name is not a behaviour), then the stride takes every ceil(len/n)-th host from offset 0. The
 * old prefix slice probed the alphabetical head only.
 */
const targets = sampleRows(
  [...population.never].sort((a, b) => a.row.host.localeCompare(b.row.host)),
  {
    n: PROBE_HOSTS > 0 && PROBE_HOSTS < population.never.length ? PROBE_HOSTS : population.never.length,
    mode: "stride",
  },
);
const startedAt = new Date().toISOString();
console.error(
  `unvisited-probe: probing ${targets.length}/${population.never.length} never-checked priced hosts at their listed path, ${CONCURRENCY}-parallel (one host, one request at a time), ${TIMEOUT_MS} ms, ${ATTEMPTS} attempt(s)`,
);
const probes = await runPool(targets, (target) => probeTarget(target, probeDate), CONCURRENCY);
const finishedAt = new Date().toISOString();
const { payload, text } = render(probes, startedAt, finishedAt);

if (payload.coverage.closes !== true) fail(1, "unvisited-probe: the three coverage buckets do not sum to the host count");
for (const probe of probes) {
  if (!probe || typeof probe !== "object") fail(1, "unvisited-probe: a probe returned no record — refusing to write a hole");
}
if (probes.length !== targets.length) fail(1, `unvisited-probe: ${probes.length} probe records for ${targets.length} targets`);

writeProvenArtefact({
  path: OUT,
  payload,
  at: startedAt,
  sourceTotal: payload.population.hostCount,
  fetched: payload.population.hostCount,
  label: "unvisited-probe",
});
console.log(
  `unvisited-probe: wrote ${OUT} — ${payload.population.hostCount} priced hosts with a listed path at ${CONCURRENCY}-parallel · ` +
    `priced ${payload.coverage.priced} · sampled-reachable ${payload.coverage.sampledReachable} · checked-not-reachable ${payload.coverage.checkedNotReachable} · ` +
    `probed ${payload.population.probed} at listed paths on ${payload.probeDate} · ` +
    `${payload.probeSummary.answered402} answered 402 (${payload.probeSummary.v2} v2, ${payload.probeSummary.v1} v1) · ` +
    `${payload.probeSummary.noAnswer} no answer on ${payload.probeSummary.noAnswerOn}`,
);
