#!/usr/bin/env node
/**
 * Measure the checked sellers — and the MCP liveness population the page quotes — with one GET per endpoint.
 *
 * This is the producer `scripts/gen-checked-sellers.mjs` was written against, rebuilt after the ops copy
 * (`ops/bin/checked-sellers-probe.mjs`, then `/work/ops/docs/state/checked-sellers-probe.json`) was deleted. It is a
 * **liveness and price monitor**, not a demand measurement: every request it sends creates a call rather than
 * observing one, so the record is labelled `our-probe` everywhere and is never summed into demand.
 *
 * Two populations, measured in one run because the page publishes both:
 *
 *   1. **checked sellers** — the first `--pages` pages of the CDP Bazaar discovery index, ranked by
 *      `quality.l30DaysTotalCalls`, top `--top` (default 100). One GET per endpoint, judged by the frozen
 *      `isCorrectChallenge` from `@paystage/x402-guard`. One POST retry only when the GET returned an error
 *      status — the documented historical method, and the source of the page's GET/POST split.
 *   2. **MCP liveness** — the x402-tagged servers in the official MCP registry, de-duplicated by name, ordered by
 *      `sha256(name)` ascending, first `--n` (default 237). One GET per server. A server that returns any HTTP
 *      response is alive; a timeout or transport failure is silent. This is the population behind
 *      `checked-sellers.result.mcpNonResponsivePercent` and the two `liveness.*` measurements.
 *
 * The two populations are different and are not merged: the checked-seller census describes the top of the Bazaar
 * index; the liveness figure describes the registry catalogue. Both are written down, with their own n and method.
 *
 *   node scripts/gen-checked-sellers-probe.mjs                 # measure, write docs/state/checked-sellers-probe-<date>.json
 *   node scripts/gen-checked-sellers-probe.mjs --dry-run       # read the indexes and print the URLs; probe nothing
 *   node scripts/gen-checked-sellers-probe.mjs --n 237 --top 100 --pages 50
 *
 * Then promote it into the page and the measurement registry:
 *
 *   PAYSTAGE_CHECKED_SELLERS_JSON=docs/state/checked-sellers-probe-<date>.json node scripts/gen-checked-sellers.mjs
 *
 * Budget: `--pages` index reads + up to `--top` GETs + one POST retry per error status + `--n` liveness GETs. No auth,
 * no payment, nothing that spends money.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(name);
  if (at < 0) return fallback;
  const value = Number(args[at + 1]);
  if (!Number.isFinite(value)) {
    console.error(`checked-sellers-probe: ${name} needs a number, got ${JSON.stringify(args[at + 1])}`);
    process.exit(2);
  }
  return value;
};
const DRY = args.includes("--dry-run");
const N = Math.max(1, flag("--n", 237));
const TOP = Math.max(1, flag("--top", 100));
const PAGES = Math.max(1, flag("--pages", 50));
const PER_PAGE = 100;
const TIMEOUT_MS = flag("--timeout", 15_000);
const CONCURRENCY = Math.max(1, flag("--concurrency", 8));
const DISCOVERY = process.env.PAYSTAGE_DISCOVERY_URL ?? "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources";
const REGISTRY = process.env.PAYSTAGE_MCP_REGISTRY ?? "https://registry.modelcontextprotocol.io/v0/servers";
const OUT = process.env.PAYSTAGE_CHECKED_SELLERS_PROBE_OUT ?? join(ROOT, "docs/state", `checked-sellers-probe-${new Date().toISOString().slice(0, 10)}.json`);
const REQUEST_CAP = 300;

/**
 * The frozen predicate, from the package build — not a second copy in this script.
 *
 * The figure is only comparable to last month's if the definition is identical, which was the whole point of moving
 * `isCorrectChallenge` into the guard package. Refuse with the build command rather than silently reimplement it.
 */
let isCorrectChallenge;
try {
  ({ isCorrectChallenge } = await import(pathToFileURL(join(ROOT, "packages/x402-guard/dist/index.js")).href));
} catch {
  console.error(
    "checked-sellers-probe: packages/x402-guard/dist is not built, so the frozen challenge predicate is unavailable — " +
      "run `npm run build -w @paystage/x402-guard` first (this probe will not re-implement the predicate)",
  );
  process.exit(2);
}

const HEADERS = {
  accept: "application/json, text/plain, */*",
  "user-agent": "paystage-checked-sellers-probe/1 (+https://paystage.xyz)",
};

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/** One request, no retry. Returns the response or the transport error; never throws. */
async function request(url, method) {
  const started = Date.now();
  try {
    const res = await fetch(url, { method, headers: HEADERS, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    return { ok: true, status: res.status, headers: res.headers, text, durationMs: Date.now() - started };
  } catch (error) {
    const name = error?.name === "TimeoutError" ? "timeout" : String(error?.message ?? error).slice(0, 120);
    return { ok: false, status: null, reason: name, durationMs: Date.now() - started };
  }
}

/** A small bounded worker pool; the probe never opens more than `CONCURRENCY` sockets at once. */
async function mapPool(items, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, run));
  return results;
}

async function fetchDiscovery() {
  const items = [];
  let total = null;
  for (let page = 0; page < PAGES; page += 1) {
    const url = `${DISCOVERY}?limit=${PER_PAGE}&offset=${page * PER_PAGE}`;
    const res = await request(url, "GET");
    if (!res.ok || res.status !== 200) {
      console.error(`checked-sellers-probe: discovery page ${page + 1} failed (${res.ok ? `HTTP ${res.status}` : res.reason}) — refusing to publish a sample that silently shrank`);
      process.exit(1);
    }
    let body;
    try {
      body = JSON.parse(res.text);
    } catch {
      console.error(`checked-sellers-probe: discovery page ${page + 1} was not JSON — refusing to rank it`);
      process.exit(1);
    }
    const rows = Array.isArray(body.items) ? body.items : Array.isArray(body.resources) ? body.resources : [];
    if (rows.length === 0) break;
    items.push(...rows);
    total = Number(body.pagination?.total ?? body.total ?? total);
    if (rows.length < PER_PAGE) break;
  }
  return { items, total, pages: Math.ceil(items.length / PER_PAGE) || 1 };
}

async function fetchRegistry() {
  const raw = [];
  let cursor = null;
  for (let page = 0; page < 12; page += 1) {
    const url = `${REGISTRY}?limit=100&search=x402${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await request(url, "GET");
    if (!res.ok || res.status !== 200) {
      console.error(`checked-sellers-probe: MCP registry page ${page + 1} failed (${res.ok ? `HTTP ${res.status}` : res.reason}) — refusing to publish a liveness figure over a partial catalogue`);
      process.exit(1);
    }
    let body;
    try {
      body = JSON.parse(res.text);
    } catch {
      console.error(`checked-sellers-probe: MCP registry page ${page + 1} was not JSON — refusing to publish a liveness figure`);
      process.exit(1);
    }
    for (const entry of body.servers ?? []) raw.push(entry.server ?? entry);
    cursor = body.metadata?.nextCursor ?? null;
    if (!cursor) break;
  }
  return raw;
}

/** The first remote URL a registry entry declares; null when it has none. */
function remoteOf(entry) {
  const remotes = Array.isArray(entry?.remotes) ? entry.remotes : [];
  const first = remotes.find((remote) => typeof remote?.url === "string" && remote.url !== "");
  if (first) return first.url;
  return typeof entry?.remote === "string" && entry.remote !== "" ? entry.remote : null;
}

const sampleKey = (name) => createHash("sha256").update(String(name)).digest("hex");

/** Base64 JSON, the v2 challenge; a plain JSON header is also accepted. */
function decodeHeader(value) {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8"));
  } catch {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
}

function paymentHeader(headers) {
  return headers.get("payment-required") ?? headers.get("x-payment-required") ?? null;
}

/** The advertised price the discovery index carries for this resource. */
function advertisedAtomic(item) {
  const accepts = Array.isArray(item?.accepts) ? item.accepts : [];
  const accept = accepts[0];
  if (!accept) return { atomic: null, usd: null };
  const raw = accept.amount ?? accept.maxAmountRequired ?? null;
  if (raw === null || raw === undefined || String(raw) === "") return { atomic: null, usd: null };
  const atomic = String(raw);
  const usd = Number(atomic) / 1e6;
  return { atomic, usd: Number.isFinite(usd) ? usd : null };
}

/** One checked seller: a GET, a bounded POST retry on an error status, and the frozen predicate on the 402. */
async function probeSeller(item) {
  const resource = typeof item?.resource === "string" ? item.resource : null;
  if (resource === null) return null;
  let host;
  try {
    host = new URL(resource).host;
  } catch {
    return null;
  }
  const calls30d = Number(item?.quality?.l30DaysTotalCalls);
  if (!Number.isFinite(calls30d) || calls30d <= 0) return null;

  const first = await request(resource, "GET");
  let final = first;
  let method = "GET";
  let retried = false;
  /**
   * The retry is the documented method's one exception to "one GET per endpoint": only an *error status* is retried,
   * and only once, with POST. It is what lets the page report the resources that answer a 402 only to POST.
   */
  if (first.ok && first.status >= 400 && first.status !== 402) {
    retried = true;
    method = "POST";
    final = await request(resource, "POST");
  }

  const headerValue = final.ok ? paymentHeader(final.headers) : null;
  let body = null;
  if (final.ok && final.text.trim() !== "") {
    try {
      body = JSON.parse(final.text);
    } catch {
      body = null;
    }
  }
  const verdict = final.ok ? isCorrectChallenge(headerValue, body ?? undefined) : { correct: false, reason: first.reason ?? "no response", payTo: null, amount: null };
  const { atomic, usd } = advertisedAtomic(item);

  const status = final.ok ? final.status : null;
  const firstStatus = first.ok ? first.status : null;
  const state = !final.ok || (status !== null && status >= 500)
    ? "error"
    : status === 402
      ? verdict.correct
        ? "correct"
        : "bad402"
      : "no402";

  const decoded = decodeHeader(headerValue);
  const headerVersion = decoded && typeof decoded.x402Version !== "undefined" ? String(decoded.x402Version) : null;
  const bodyVersion = body && typeof body.x402Version !== "undefined" ? String(body.x402Version) : null;
  const x402Version =
    status !== 402
      ? null
      : headerVersion !== null && bodyVersion !== null && headerVersion !== bodyVersion
        ? "both"
        : headerVersion === "2" || bodyVersion === "2"
          ? "2"
          : headerVersion !== null || bodyVersion !== null
            ? "legacy"
            : null;

  const amount = verdict.amount;
  const priceCompared = state === "correct" && atomic !== null && amount !== null;
  return {
    host,
    resource,
    calls30d,
    uniquePayers: Number(item?.quality?.l30DaysUniquePayers) || null,
    advertisedPriceAtomic: atomic,
    advertisedPriceUsd: usd,
    firstStatus,
    status,
    method,
    retried,
    /** The verb that produced the 402; `none` when no challenge was answered. */
    method_that_402s: status === 402 ? method : "none",
    retriedFrom: retried ? firstStatus : null,
    state,
    correct: verdict.correct,
    reason: verdict.reason ?? "",
    payTo: verdict.payTo,
    amount,
    priceCompared,
    priceMatched: priceCompared && atomic === String(amount),
    durationMs: final.durationMs,
    x402_version: x402Version,
    challenge_header_bytes: headerValue === null ? null : Buffer.byteLength(headerValue, "utf8"),
    challenge_header_name: headerValue === null ? null : "PAYMENT-REQUIRED",
    challenge_headers: headerValue === null ? {} : { "payment-required": headerValue },
    not_paywalled: status === 200,
    /** Provenance travels with every row, not only the run. */
    source: "our-probe",
  };
}

/** One liveness sample: a GET per registry server, and the frozen predicate when the reply is a 402. */
async function probeLiveness(entry) {
  const url = remoteOf(entry);
  if (url === null) return null;
  const res = await request(url, "GET");
  if (!res.ok) {
    return {
      name: String(entry?.name ?? "unknown"),
      url,
      answered: false,
      status: null,
      correct402: false,
      reason: res.reason,
      durationMs: res.durationMs,
    };
  }
  const headerValue = paymentHeader(res.headers);
  let body = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    body = null;
  }
  const verdict = isCorrectChallenge(headerValue, body ?? undefined);
  return {
    name: String(entry?.name ?? "unknown"),
    url,
    answered: true,
    status: res.status,
    correct402: res.status === 402 && verdict.correct,
    reason: res.status === 402 ? (verdict.correct ? "" : verdict.reason) : `HTTP ${res.status}`,
    durationMs: res.durationMs,
  };
}

/* ---------------------------------------------------------------------------------------------------------------
 * Checked sellers
 * ------------------------------------------------------------------------------------------------------------- */
const discovery = await fetchDiscovery();
const ranked = discovery.items
  .filter((item) => typeof item?.resource === "string" && Number.isFinite(Number(item?.quality?.l30DaysTotalCalls)) && Number(item.quality.l30DaysTotalCalls) > 0)
  .sort((left, right) => Number(right.quality.l30DaysTotalCalls) - Number(left.quality.l30DaysTotalCalls));
const sellerSample = ranked.slice(0, TOP);
if (sellerSample.length === 0) {
  console.error("checked-sellers-probe: the discovery sample has no resource carrying a positive l30DaysTotalCalls — refusing to emit an unranked table");
  process.exit(1);
}

/* ---------------------------------------------------------------------------------------------------------------
 * MCP liveness
 * ------------------------------------------------------------------------------------------------------------- */
const registry = await fetchRegistry();
const withRemote = [];
const seen = new Set();
for (const entry of registry) {
  const name = String(entry?.name ?? "");
  if (name === "" || seen.has(name)) continue;
  if (remoteOf(entry) === null) continue;
  seen.add(name);
  withRemote.push(entry);
}
const livenessSample = withRemote.sort((a, b) => sampleKey(a.name).localeCompare(sampleKey(b.name)) || String(a.name).localeCompare(String(b.name))).slice(0, N);

if (DRY) {
  console.log(`checked-sellers-probe: dry run — nothing probed, nothing written`);
  console.log(`  checked sellers: ${sellerSample.length} endpoint(s) from ${discovery.pages} × ${PER_PAGE} discovery rows (catalogue ${discovery.total ?? "unknown"}), ranked by quality.l30DaysTotalCalls`);
  for (const item of sellerSample) console.log(`  seller  GET ${item.resource}`);
  console.log(`  mcp liveness: ${livenessSample.length} distinct x402 registry server(s) by sha256(name)`);
  for (const entry of livenessSample) console.log(`  liveness GET ${remoteOf(entry)}`);
  console.log(`  budget: ${discovery.pages} index read(s) + ${sellerSample.length} GET(s) + up to ${sellerSample.length} POST retr(y/ies) + ${livenessSample.length} liveness GET(s)`);
  process.exit(0);
}

const sellerRows = (await mapPool(sellerSample, probeSeller)).filter(Boolean);
const livenessRows = (await mapPool(livenessSample, probeLiveness)).filter(Boolean);

const correct402 = sellerRows.filter((row) => row.state === "correct").length;
const no402 = sellerRows.filter((row) => row.state === "no402").length;
const error = sellerRows.filter((row) => row.state === "error").length;
const bad402 = sellerRows.filter((row) => row.state === "bad402").length;
const priceCompared = sellerRows.filter((row) => row.priceCompared).length;
const priceMatched = sellerRows.filter((row) => row.priceMatched).length;
const postRetries = sellerRows.filter((row) => row.retried).length;

const methodThat402s = { GET: 0, POST: 0, none: 0 };
const postOnlyFirstStatus = {};
for (const row of sellerRows) {
  if (row.method_that_402s === "GET") methodThat402s.GET += 1;
  else if (row.method_that_402s === "POST") {
    methodThat402s.POST += 1;
    if (row.status === 402 && row.firstStatus !== null) {
      postOnlyFirstStatus[String(row.firstStatus)] = (postOnlyFirstStatus[String(row.firstStatus)] ?? 0) + 1;
    }
  } else methodThat402s.none += 1;
}

const hostCounts = new Map();
for (const row of sellerRows) {
  const entry = hostCounts.get(row.host) ?? { host: row.host, calls30d: 0, endpointsChecked: 0, endpointsCorrect: 0 };
  entry.calls30d = Math.max(entry.calls30d, row.calls30d);
  entry.endpointsChecked += 1;
  if (row.state === "correct") entry.endpointsCorrect += 1;
  hostCounts.set(row.host, entry);
}
const hosts = [...hostCounts.values()]
  .map((entry) => ({ ...entry, challengeCorrect: entry.endpointsCorrect === entry.endpointsChecked }))
  .sort((left, right) => right.calls30d - left.calls30d || left.host.localeCompare(right.host));

const calls = sellerRows.map((row) => row.calls30d);
const nonResponding = livenessRows.filter((row) => !row.answered).length;
const silentPercent = Number(((nonResponding / livenessRows.length) * 100).toFixed(1));
const mcpNonResponsivePercent = Math.round((nonResponding / livenessRows.length) * 100);

/** The tail sample is not re-measured by this run; it is carried, with its provenance, rather than invented. */
let carriedTail = { path: "/mcp", entries: 0, sampled: 0 };
try {
  const committed = JSON.parse(readFileSync(join(ROOT, "apps/console/src/lib/checked-sellers.generated.json"), "utf8"));
  if (Number.isFinite(committed?.aggregate?.tail?.entries) && Number.isFinite(committed?.aggregate?.tail?.sampled)) {
    carriedTail = { ...committed.aggregate.tail, carriedFrom: committed.verifiedOn ?? "the committed record" };
  }
} catch {
  /* A missing committed record is not fatal: the tail figure is not rendered, and it is named as carried below. */
}

const today = new Date().toISOString().slice(0, 10);
const payload = {
  schema: "checked-sellers-probe/v2",
  verifiedOn: today,
  timeZone: "UTC",
  generatedAt: new Date().toISOString(),
  method: "GET, one POST retry on error status",
  methodKind: "live-get-post-retry",
  /** The label that must travel with every figure in this file. */
  provenance: "our-probe",
  provenanceNote:
    "Every request here was sent by PayStage. These are our requests; they create calls rather than observe demand, and no figure in this file is a market or demand measurement.",
  population: {
    checkedSellers: `top ${sellerSample.length} of ${discovery.items.length} Bazaar discovery entries read from ${discovery.pages} page(s) × ${PER_PAGE}, ranked by quality.l30DaysTotalCalls`,
    mcpLiveness: `${livenessRows.length} distinct x402-tagged MCP registry servers (${withRemote.length} distinct servers with a remote URL), ordered by sha256(name) ascending`,
  },
  budget: {
    maxRequests: REQUEST_CAP,
    indexPages: discovery.pages,
    sellerRequests: sellerRows.length + postRetries,
    livenessRequests: livenessRows.length,
    totalRequests: discovery.pages + sellerRows.length + postRetries + livenessRows.length,
  },
  liveness: {
    measuredOn: today,
    n: livenessRows.length,
    universe: withRemote.length,
    nonResponding,
    answered: livenessRows.length - nonResponding,
    silentPercent,
    correct402: livenessRows.filter((row) => row.correct402).length,
    method: "one GET per server; any HTTP response is alive, a timeout or transport failure is silent",
    source: "our-probe",
    servers: livenessRows,
  },
  source: {
    discovery: DISCOVERY,
    registry: REGISTRY,
    rankingField: "quality.l30DaysTotalCalls",
    topN: sellerSample.length,
    sampledEntries: discovery.items.length,
    catalogueTotal: discovery.total,
    callsMax: Math.max(...calls),
    callsMin: Math.min(...calls),
    capturedOn: today,
  },
  aggregate: {
    sample: {
      pages: discovery.pages,
      perPage: PER_PAGE,
      entries: discovery.items.length,
      catalogueEntries: discovery.total ?? discovery.items.length,
    },
    rankingField: "quality.l30DaysTotalCalls",
    topEntries: sellerSample.length,
    callsMax: Math.max(...calls),
    callsMin: Math.min(...calls),
    probes: {
      getProbes: sellerRows.length,
      postRetries,
      endpointRequests: sellerRows.length + postRetries,
      indexPages: discovery.pages,
      totalRequests: discovery.pages + sellerRows.length + postRetries,
      requestCap: REQUEST_CAP,
    },
    result: {
      correct402,
      no402,
      error,
      bad402,
      priceCompared,
      priceMatched,
      hostsCarryingTopEntries: hosts.length,
      hostsMeasured: hosts.length,
      topEntries: sellerSample.length,
      mcpNonResponsivePercent,
      dialect: {
        v2: sellerRows.filter((row) => row.x402_version === "2").length,
        legacy: sellerRows.filter((row) => row.x402_version === "legacy").length,
        both: sellerRows.filter((row) => row.x402_version === "both").length,
        none: sellerRows.filter((row) => row.x402_version === null).length,
        v2Capable: correct402,
        notPaywalled: sellerRows.filter((row) => row.not_paywalled).length,
        methodThat402s,
      },
    },
    tail: carriedTail,
  },
  rowsNamed: hosts.length,
  rows: sellerRows,
  hosts,
};

writeFileSync(OUT, `${JSON.stringify(payload, null, 2)}\n`);
console.log(
  `checked-sellers-probe: wrote ${OUT}\n` +
    `  checked sellers: ${sellerRows.length} endpoint(s), ${hosts.length} host(s) — ${correct402} correct 402, ${no402} no 402, ${bad402} bad 402, ${error} error, ${priceMatched}/${priceCompared} prices matched; ${postRetries} POST retry(ies)\n` +
    `  mcp liveness: ${nonResponding}/${livenessRows.length} did not answer (${silentPercent}%) — ${livenessRows.length - nonResponding} answered, ${livenessRows.filter((row) => row.correct402).length} with a correct 402\n` +
    `  provenance: our-probe — these requests create calls, they do not observe demand`,
);
