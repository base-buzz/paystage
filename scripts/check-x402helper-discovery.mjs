#!/usr/bin/env node
/**
 * Daily x402helper discovery check for our registered app (#1321).
 *
 * On 2026-12-15 we registered `POST https://api.paystage.xyz/v1/evaluate_mcp_payment` with
 * x402helper's `/api/save-apps` (`added: 1, total: 10` at 10:25:31Z). It was not returned by
 * `/discovery` 65 minutes or 2h45m later, and its 101 MB manifest was still the 2026-11-25
 * snapshot with zero occurrences of "paystage". This script is the once-a-day instrument that
 * records both answers until one of them changes and so measures the rebuild cadence.
 *
 * Rules it enforces:
 *   - **one dated line per UTC day, maximum.** A second run on the same date exits without a
 *     network request, so a manual dispatch or a retried job cannot hammer `/discovery`.
 *   - **one semantic query + one manifest grep.** `POST /discovery` is sent one query
 *     (`maxRoutesPerQuery: 5`) and `GET /.well-known/x402` is streamed through a grep for
 *     "paystage"; the full 101 MB body is never buffered in memory.
 *   - **a 429 is read, not hammered.** The body's `until` (epoch milliseconds) and the
 *     `RateLimit-*` / `Retry-After` headers are recorded; the process waits until `until`
 *     and then makes at most one deferred attempt. If the 429 names no wait at all, it does
 *     not retry.
 *   - **a `no` is not "undiscoverable".** A semantic search returning nothing for one query
 *     is not proof the app is absent from the index. The line records `inDiscovery: false`
 *     for "not returned by this one query", never an absence claim.
 *   - **first appearance is recorded.** `firstAppearance.discovery` and
 *     `firstAppearance.manifest` carry the first UTC date either surface showed the app;
 *     `manifestGeneratedAt` and `manifestRebuilt` expose the manifest rebuild cadence.
 *
 *   node scripts/check-x402helper-discovery.mjs                 # run today's check (no-op if done)
 *   node scripts/check-x402helper-discovery.mjs --check         # validate the committed log offline
 *   node scripts/check-x402helper-discovery.mjs --state <file>  # alternate log (tests)
 *
 * Exit 0 the line exists (or was already recorded today) · 1 the log failed validation ·
 * 2 the log could not be read or an argument was unusable.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const STATE_FILE = join(ROOT, "docs/state/x402helper-discovery.jsonl");
export const DISCOVERY_URL = "https://x402helper.xyz/discovery";
export const MANIFEST_URL = "https://x402helper.xyz/.well-known/x402";
export const DEFAULT_QUERY = "paystage evaluate mcp payment";
export const APP_MARKER = "paystage";
/** The registered route path; also matches if x402helper rewrites the host behind an app prefix. */
const APP_ROUTE_FRAGMENT = "evaluate_mcp_payment";
export const MAX_ROUTES_PER_QUERY = 5;

export function todayUtc(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") return headers.get(name);
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  return key ? headers[key] : null;
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The rate-limit headers x402helper publishes, kept verbatim enough to audit the backoff. */
export function extractRateLimit(headers) {
  return {
    policy: headerValue(headers, "ratelimit-policy") ?? null,
    limit: finiteNumber(headerValue(headers, "ratelimit-limit")),
    remaining: finiteNumber(headerValue(headers, "ratelimit-remaining")),
    reset: finiteNumber(headerValue(headers, "ratelimit-reset")),
    retryAfter: finiteNumber(headerValue(headers, "retry-after")),
  };
}

/**
 * Read the 429's own instructions. `until` is epoch milliseconds in x402helper's response
 * (`{"error":"banned","scope":"ip","until":1797334067009}`); epoch seconds are accepted too
 * so a changed unit is not silently treated as "no wait". `until` wins over the window
 * headers because it is the longer, time-boxed ban; without it, `Retry-After` then
 * `RateLimit-Reset` are the wait. If all are absent, `waitMs` is null and we do not retry.
 */
export function parse429Body(bodyText, headers, nowMs) {
  let body = null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    /* a non-JSON 429 still carries the rate-limit headers */
  }
  const rateLimit = extractRateLimit(headers);
  let until = finiteNumber(body?.until);
  if (until !== null) {
    // Epoch seconds are ~1.7e9, milliseconds ~1.7e12.
    if (Math.abs(until) < 100_000_000_000) until *= 1000;
    if (!Number.isFinite(until)) until = null;
  }
  let waitMs = null;
  if (until !== null) waitMs = Math.max(0, until - nowMs);
  else if (rateLimit.retryAfter !== null) waitMs = Math.max(0, rateLimit.retryAfter * 1000);
  else if (rateLimit.reset !== null) waitMs = Math.max(0, rateLimit.reset * 1000);

  return {
    status: 429,
    error: typeof body?.error === "string" ? body.error : null,
    scope: typeof body?.scope === "string" ? body.scope : null,
    until,
    untilIso: until === null ? null : new Date(until).toISOString(),
    waitMs,
    rateLimit,
  };
}

/**
 * Fetch one URL and respect a 429's `until`/headers rather than hammering it.
 * At most one deferred attempt, made only after the instructed wait. No loop beyond that.
 */
async function fetchWith429Wait(url, init, { fetchImpl, sleep, now }) {
  const events = [];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetchImpl(url, init);
    const rateLimit = extractRateLimit(response.headers);
    if (response.status !== 429) {
      return { response, attempts: attempt, rateLimit, rateLimitEvents: events, final429: null };
    }
    let bodyText = "";
    try {
      bodyText = await response.text();
    } catch {
      /* keep the headers even if the body cannot be read */
    }
    const info = parse429Body(bodyText, response.headers, now());
    events.push({ url, attempt, ...info });
    if (attempt >= 2 || info.waitMs === null) {
      return { response: null, attempts: attempt, rateLimit, rateLimitEvents: events, final429: info };
    }
    if (info.waitMs > 0) await sleep(info.waitMs);
  }
  /* unreachable: the loop always returns on attempt 2 */
  throw new Error("x402helper-discovery: 429 backoff loop exited unexpectedly");
}

/** The returned route entries only — never the echoed query text, which contains "paystage". */
function collectReturnedRoutes(payload) {
  const routes = [];
  const plan = Array.isArray(payload?.plan) ? payload.plan : [];
  for (const step of plan) {
    for (const entry of Array.isArray(step?.routes) ? step.routes : []) {
      const route = entry?.route ?? entry ?? {};
      routes.push({
        routeId: entry?.routeId ?? null,
        method: route.method ?? null,
        url: route.url ?? null,
        description: route.description ?? null,
      });
    }
  }
  if (routes.length === 0 && Array.isArray(payload?.routes)) {
    for (const entry of payload.routes) {
      const route = entry?.route ?? entry ?? {};
      routes.push({
        routeId: entry?.routeId ?? null,
        method: route.method ?? null,
        url: route.url ?? null,
        description: route.description ?? null,
      });
    }
  }
  return routes;
}

function routeText(route) {
  return [route.routeId, route.method, route.url, route.description].filter(Boolean).join(" ").toLowerCase();
}

/** Inspect the discovery response. Matches only returned routes, never the echoed query. */
export function inspectDiscoveryPayload(payload, query) {
  const routes = collectReturnedRoutes(payload);
  const matches = routes.filter((route) => {
    const text = routeText(route);
    return text.includes(APP_MARKER) || text.includes(APP_ROUTE_FRAGMENT);
  });
  return {
    query,
    inDiscovery: matches.length > 0,
    routesConsidered: finiteNumber(payload?.meta?.routesConsidered) ?? routes.length,
    returnedRoutes: routes.length,
    matchedRoutes: matches,
  };
}

async function inspectDiscovery(response, query) {
  const text = await response.text();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    return {
      status: response.status,
      inDiscovery: null,
      routesConsidered: null,
      returnedRoutes: null,
      matchedRoutes: [],
      error: `unparseable discovery body (${text.length} chars): ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return { status: response.status, ...inspectDiscoveryPayload(payload, query) };
}

/** Stream the manifest and search for the marker, keeping only the head for `generatedAt`. */
export async function inspectManifestResponse(response, marker = APP_MARKER) {
  const needle = marker.toLowerCase();
  const keep = Math.max(0, needle.length - 1);
  let searchTail = "";
  let head = "";
  let bytes = 0;
  let found = false;
  let occurrences = 0;

  const feed = (text) => {
    if (!text) return;
    if (head.length < 8192) head += text.slice(0, 8192 - head.length);
    const combined = searchTail + text.toLowerCase();
    let index = 0;
    while ((index = combined.indexOf(needle, index)) !== -1) {
      found = true;
      occurrences += 1;
      index += needle.length;
    }
    searchTail = keep > 0 ? combined.slice(Math.max(0, combined.length - keep)) : "";
  };

  const decoder = new TextDecoder();
  const body = response.body;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (typeof value === "string") {
        bytes += Buffer.byteLength(value, "utf8");
        feed(value);
      } else if (value && typeof value.byteLength === "number") {
        bytes += value.byteLength;
        feed(decoder.decode(value, { stream: true }));
      }
    }
    feed(decoder.decode());
  } else if (body && typeof body[Symbol.asyncIterator] === "function") {
    for await (const chunk of body) {
      if (typeof chunk === "string") {
        bytes += Buffer.byteLength(chunk, "utf8");
        feed(chunk);
      } else if (chunk && typeof chunk.byteLength === "number") {
        bytes += chunk.byteLength;
        feed(decoder.decode(chunk, { stream: true }));
      }
    }
    feed(decoder.decode());
  } else {
    const text = await response.text();
    bytes = Buffer.byteLength(text, "utf8");
    feed(text);
  }

  const generatedMatch = /"generatedAt"\s*:\s*"([^"]+)"/.exec(head);
  return {
    status: response.status,
    generatedAt: generatedMatch ? generatedMatch[1] : null,
    containsApp: found,
    markerOccurrences: occurrences,
    bytes,
  };
}

export function readEntries(statePath = STATE_FILE) {
  if (!existsSync(statePath)) return [];
  const raw = readFileSync(statePath, "utf8");
  return raw
    .split("\n")
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() !== "")
    .map(({ line, index }) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`${statePath}: line ${index + 1} is not JSON (${error instanceof Error ? error.message : String(error)})`);
      }
    });
}

/** First UTC date each surface showed the app, derived from the append-only history. */
export function deriveFirstAppearance(entries) {
  let discovery = null;
  let manifest = null;
  for (const entry of entries) {
    if (!discovery && entry?.inDiscovery === true) discovery = entry.date ?? null;
    if (!manifest && entry?.manifestContainsApp === true) manifest = entry.date ?? null;
  }
  return { discovery, manifest };
}

export function formatEntryLine(entry) {
  const yesNo = (value) => (value === true ? "yes" : value === false ? "no" : "unknown");
  const first = entry.firstAppearance ?? {};
  return (
    `${entry.date}  inDiscovery=${yesNo(entry.inDiscovery)}  ` +
    `manifestContainsApp=${yesNo(entry.manifestContainsApp)}  ` +
    `manifestGeneratedAt=${entry.manifestGeneratedAt ?? "unknown"}  ` +
    `firstDiscovery=${first.discovery ?? "not yet"}  firstManifest=${first.manifest ?? "not yet"}  ` +
    `(one semantic query; "no" means not returned for this query, not absence from the index)`
  );
}

const defaultSleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

/**
 * Run one day's check. Injectable clock/fetch/sleep make the whole flow offline-testable.
 */
export async function runDailyCheck(options = {}) {
  const {
    statePath = STATE_FILE,
    fetchImpl = globalThis.fetch,
    sleep = defaultSleep,
    now = () => Date.now(),
    query = DEFAULT_QUERY,
    marker = APP_MARKER,
    log = console.log,
  } = options;

  const nowMs = now();
  const date = todayUtc(nowMs);
  const entries = readEntries(statePath);
  const existing = entries.find((entry) => entry.date === date);
  if (existing) {
    log(`x402helper-discovery: ${date} already recorded — no request sent (one check per day)`);
    return { skipped: true, reason: "already-checked-today", date, entry: existing, entries };
  }

  const prior = entries.length > 0 ? entries[entries.length - 1] : null;
  const priorEvents = Array.isArray(prior?.rateLimitEvents) ? prior.rateLimitEvents : [];
  const priorUntil = [...priorEvents].reverse().find((event) => Number.isFinite(event?.until))?.until ?? null;
  let waitedForPrior429 = 0;
  if (priorUntil !== null && priorUntil > nowMs) {
    waitedForPrior429 = priorUntil - nowMs;
    await sleep(waitedForPrior429);
  }

  const headers = {
    "content-type": "application/json",
    "user-agent": "paystage/1.0 (+https://paystage.xyz) x402helper-daily-check",
  };

  let discovery;
  try {
    const result = await fetchWith429Wait(
      DISCOVERY_URL,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ queries: [query], maxRoutesPerQuery: MAX_ROUTES_PER_QUERY }),
      },
      { fetchImpl, sleep, now },
    );
    if (result.final429) {
      discovery = {
        status: 429,
        inDiscovery: null,
        routesConsidered: null,
        returnedRoutes: null,
        matchedRoutes: [],
        error: `HTTP 429 not lifted after wait: ${JSON.stringify(result.final429)}`,
        rateLimit: result.rateLimit,
        rateLimitEvents: result.rateLimitEvents,
      };
    } else {
      const inspected = await inspectDiscovery(result.response, query);
      discovery = {
        ...inspected,
        rateLimit: result.rateLimit,
        rateLimitEvents: result.rateLimitEvents,
      };
    }
  } catch (error) {
    discovery = {
      status: null,
      inDiscovery: null,
      routesConsidered: null,
      returnedRoutes: null,
      matchedRoutes: [],
      error: error instanceof Error ? error.message : String(error),
      rateLimit: null,
      rateLimitEvents: [],
    };
  }

  let manifest;
  if (discovery.status === 429 && discovery.inDiscovery === null) {
    // Still rate-limited after the stated wait: do not add a second endpoint to the same ban.
    manifest = {
      status: null,
      generatedAt: null,
      containsApp: null,
      markerOccurrences: null,
      bytes: null,
      error: "skipped after /discovery stayed 429",
      rateLimit: null,
      rateLimitEvents: [],
    };
  } else {
    try {
      const result = await fetchWith429Wait(
        MANIFEST_URL,
        { method: "GET", headers: { "user-agent": headers["user-agent"] } },
        { fetchImpl, sleep, now },
      );
      if (result.final429) {
        manifest = {
          status: 429,
          generatedAt: null,
          containsApp: null,
          markerOccurrences: null,
          bytes: null,
          error: `HTTP 429 not lifted after wait: ${JSON.stringify(result.final429)}`,
          rateLimit: result.rateLimit,
          rateLimitEvents: result.rateLimitEvents,
        };
      } else {
        const inspected = await inspectManifestResponse(result.response, marker);
        manifest = {
          ...inspected,
          rateLimit: result.rateLimit,
          rateLimitEvents: result.rateLimitEvents,
        };
      }
    } catch (error) {
      manifest = {
        status: null,
        generatedAt: null,
        containsApp: null,
        markerOccurrences: null,
        bytes: null,
        error: error instanceof Error ? error.message : String(error),
        rateLimit: null,
        rateLimitEvents: [],
      };
    }
  }

  const firstAppearance = deriveFirstAppearance(entries);
  if (discovery.inDiscovery === true && !firstAppearance.discovery) firstAppearance.discovery = date;
  if (manifest.containsApp === true && !firstAppearance.manifest) firstAppearance.manifest = date;

  const priorGeneratedAt = prior?.manifestGeneratedAt ?? null;
  const manifestRebuilt =
    priorGeneratedAt !== null && manifest.generatedAt !== null ? priorGeneratedAt !== manifest.generatedAt : null;

  const entry = {
    date,
    checkedAt: new Date(now()).toISOString(),
    query,
    inDiscovery: discovery.inDiscovery,
    discoveryStatus: discovery.status,
    routesConsidered: discovery.routesConsidered,
    matchedRoutes: discovery.matchedRoutes,
    manifestContainsApp: manifest.containsApp,
    manifestStatus: manifest.status,
    manifestGeneratedAt: manifest.generatedAt,
    manifestBytes: manifest.bytes,
    manifestRebuilt,
    firstAppearance,
    rateLimit: {
      discovery: discovery.rateLimit ?? null,
      manifest: manifest.rateLimit ?? null,
    },
    rateLimitEvents: [...discovery.rateLimitEvents, ...manifest.rateLimitEvents],
    waitedForPrior429Ms: waitedForPrior429,
    errors: [discovery.error, manifest.error].filter(Boolean),
  };

  mkdirSync(dirname(statePath), { recursive: true });
  appendFileSync(statePath, `${JSON.stringify(entry)}\n`, "utf8");
  log(formatEntryLine(entry));
  return { skipped: false, date, entry, entries: [...entries, entry] };
}

/** Offline validation of the committed append-only log. */
export function validateEntries(entries) {
  const problems = [];
  const seenDates = new Set();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const where = `line ${index + 1}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(entry?.date ?? ""))) problems.push(`${where}: missing date YYYY-MM-DD`);
    if (seenDates.has(entry?.date)) problems.push(`${where}: duplicate date ${entry?.date} (the check runs once a day)`);
    seenDates.add(entry?.date);
    if (![true, false, null].includes(entry?.inDiscovery)) {
      problems.push(`${where}: inDiscovery must be true, false, or null`);
    }
    if (![true, false, null].includes(entry?.manifestContainsApp)) {
      problems.push(`${where}: manifestContainsApp must be true, false, or null`);
    }
    if (!entry?.firstAppearance || typeof entry.firstAppearance !== "object") {
      problems.push(`${where}: missing firstAppearance object`);
      continue;
    }
    const expected = deriveFirstAppearance(entries.slice(0, index + 1));
    if (entry.firstAppearance.discovery !== expected.discovery) {
      problems.push(
        `${where}: firstAppearance.discovery is ${entry.firstAppearance.discovery} but the history derives ${expected.discovery}`,
      );
    }
    if (entry.firstAppearance.manifest !== expected.manifest) {
      problems.push(
        `${where}: firstAppearance.manifest is ${entry.firstAppearance.manifest} but the history derives ${expected.manifest}`,
      );
    }
  }
  return problems;
}

function parseArgs(argv) {
  const options = { statePath: STATE_FILE, check: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--check") options.check = true;
    else if (arg === "--state") {
      const value = argv[++i];
      if (!value) {
        console.error("x402helper-discovery: --state needs a file path");
        process.exit(2);
      }
      options.statePath = resolve(value);
    } else {
      console.error(`x402helper-discovery: unknown argument ${arg}`);
      process.exit(2);
    }
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(`usage: node scripts/check-x402helper-discovery.mjs [--check] [--state <file>]

  (no flags)   one query + one manifest grep for today (no-op if today's line exists)
  --check      validate the committed log: one line per day, first appearance matches history
  --state      use an alternate log file`);
    process.exit(0);
  }
  if (options.check) {
    let entries;
    try {
      if (!existsSync(options.statePath)) {
        console.error(`x402helper-discovery: no log at ${options.statePath} — a check that never ran has no dated line`);
        process.exit(2);
      }
      entries = readEntries(options.statePath);
    } catch (error) {
      console.error(`x402helper-discovery: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(2);
    }
    const problems = validateEntries(entries);
    if (problems.length > 0) {
      console.error(`x402helper-discovery: ${problems.length} problem(s) in ${options.statePath}:`);
      for (const problem of problems) console.error(`  ${problem}`);
      process.exit(1);
    }
    const first = deriveFirstAppearance(entries);
    console.log(
      `x402helper-discovery: ${entries.length} dated line(s), one per day — ` +
        `first inDiscovery=${first.discovery ?? "not yet"}, first manifest=${first.manifest ?? "not yet"}`,
    );
    process.exit(0);
  }
  try {
    await runDailyCheck({ statePath: options.statePath });
    process.exit(0);
  } catch (error) {
    console.error(`x402helper-discovery: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
