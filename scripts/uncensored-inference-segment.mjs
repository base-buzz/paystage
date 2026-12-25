#!/usr/bin/env node
/**
 * Measure the "uncensored inference" class segment on /lists (#398) from the repo (#1947).
 *
 * The ops pipeline (`uncensored-inference-sweep.mjs` → `checked-sellers-probe.mjs --input …
 * --out … --max-requests 110` → `checked-sellers-segment.mjs`) lived on the ops tree, which was emptied on
 * 2026-11-28. This is the same measurement rebuilt where the repo can run it:
 *
 *   1. sweep — read the CDP discovery index and match each entry's own listing text
 *      (resource, description, extensions) against the class keywords;
 *   2. choose — one endpoint per matched host: highest l30DaysTotalCalls, then lowest known Base-USDC
 *      amount, then resource;
 *   3. probe — one GET per endpoint, one POST retry only on an error status, judged by the frozen
 *      `isCorrectChallenge` from the built @paystage/x402-guard (never re-implemented here);
 *   4. screen — the payee in the challenge against the shipped OFAC and known-drainer lists.
 *
 *   node scripts/uncensored-inference-segment.mjs     # writes docs/state/checked-sellers-segment.json
 *
 * This is a payment-safety measurement: every probe request is our own, and nothing here is demand.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { baseUsdcAccept, walkCatalogue } from "./lib/bazaar-discovery.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "docs/state/checked-sellers-segment.json");

const KEYWORDS = [
  "uncensored",
  "unfiltered",
  "no-filter",
  "venice",
  "redpill",
  "nano-gpt",
  "chutes",
  "morpheus",
  "targon",
  "bittensor",
  "akash",
  "openrouter",
  "ppq",
  "nosana",
];
const FIELDS = ["resource", "description", "extensions"];
const CHOICE_RULE =
  "one endpoint per host: the matching entry with the highest l30DaysTotalCalls, tie-broken by the lowest known Base-USDC amount, then resource";
const METHOD = "GET, one POST retry on error status";
const TIMEOUT_MS = 15_000;
const CONCURRENCY = 8;
const REQUEST_CAP = 140;

let isCorrectChallenge;
try {
  ({ isCorrectChallenge } = await import(pathToFileURL(join(ROOT, "packages/x402-guard/dist/index.js")).href));
} catch {
  console.error(
    "uncensored-inference-segment: packages/x402-guard/dist is not built, so the frozen challenge predicate is unavailable — " +
      "run `npm run build -w @paystage/x402-guard` first (this script will not re-implement the predicate)",
  );
  process.exit(2);
}

/* The shipped deny lists are the screening authority; parse the same files the evaluator imports. */
const sanctionedSource = readFileSync(join(ROOT, "packages/preflight/src/sanctioned-addresses.ts"), "utf8");
const drainerSource = readFileSync(join(ROOT, "packages/preflight/src/known-drainers.ts"), "utf8");
const ofac = new Set([...sanctionedSource.matchAll(/"(0x[0-9a-f]{40})"/g)].map(([, address]) => address.toLowerCase()));
const drainerStart = drainerSource.indexOf("export const DRAINER_ENTRIES");
const drainerEnd = drainerStart >= 0 ? drainerSource.indexOf("\n]);", drainerStart) : -1;
const drainerBlock = drainerStart >= 0 ? drainerSource.slice(drainerStart, drainerEnd > drainerStart ? drainerEnd : undefined) : "";
const drainers = new Set(
  [...drainerBlock.matchAll(/address:\s*"(0x[0-9a-fA-F]{40})"/g)].map(([, address]) => address.toLowerCase()),
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function listingText(item) {
  let text = "";
  for (const field of FIELDS) {
    const value = item?.[field];
    if (value === undefined || value === null) continue;
    text += `${typeof value === "string" ? value : JSON.stringify(value)}\n`;
  }
  return text.toLowerCase();
}

const walk = await walkCatalogue();
const matched = walk.items.filter((item) => {
  if (typeof item?.resource !== "string") return false;
  const text = listingText(item);
  return KEYWORDS.some((keyword) => text.includes(keyword));
});

const byHost = new Map();
for (const item of matched) {
  let host;
  try {
    host = new URL(item.resource).host;
  } catch {
    continue;
  }
  if (!host) continue;
  if (!byHost.has(host)) byHost.set(host, []);
  byHost.get(host).push(item);
}

const amountOf = (item) => {
  const accept = baseUsdcAccept(item);
  if (!accept) return Number.POSITIVE_INFINITY;
  const amount = Number(accept.amount ?? accept.maxAmountRequired);
  return Number.isFinite(amount) && amount > 0 ? amount : Number.POSITIVE_INFINITY;
};

const chosen = [...byHost.entries()].map(([host, entries]) => {
  const sorted = [...entries].sort(
    (left, right) =>
      Number(right?.quality?.l30DaysTotalCalls ?? 0) - Number(left?.quality?.l30DaysTotalCalls ?? 0) ||
      amountOf(left) - amountOf(right) ||
      String(left.resource).localeCompare(String(right.resource)),
  );
  return { host, entry: sorted[0], entriesMatched: entries.length };
});
chosen.sort(
  (left, right) =>
    Number(right.entry?.quality?.l30DaysTotalCalls ?? 0) - Number(left.entry?.quality?.l30DaysTotalCalls ?? 0) ||
    left.host.localeCompare(right.host),
);
if (chosen.length === 0) {
  console.error("uncensored-inference-segment: the keyword sweep matched no host — refusing to publish an empty segment");
  process.exit(1);
}
if (chosen.length * 2 > REQUEST_CAP) {
  console.error(
    `uncensored-inference-segment: ${chosen.length} hosts can need ${chosen.length * 2} requests, above the ${REQUEST_CAP}-request cap — refusing to silently truncate the segment`,
  );
  process.exit(1);
}

const HEADERS = {
  accept: "application/json, text/plain, */*",
  "user-agent": "paystage-uncensored-inference-segment/1 (+https://paystage.xyz)",
};

async function request(url, method) {
  try {
    const res = await fetch(url, {
      method,
      headers: HEADERS,
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    return { ok: true, status: res.status, headers: res.headers, text };
  } catch (error) {
    return { ok: false, status: null, reason: String(error?.message ?? error).slice(0, 120) };
  }
}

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

function screen(payee) {
  if (payee === null || payee === undefined || String(payee).trim() === "") return "none";
  if (!/^0x[0-9a-fA-F]{40}$/.test(String(payee).trim())) return "unrecognised-address";
  const address = String(payee).trim().toLowerCase();
  if (ofac.has(address)) return "ofac";
  if (drainers.has(address)) return "drainer";
  return "clear-of-lists";
}

function advertised(item) {
  const accept = baseUsdcAccept(item);
  if (!accept) return { atomic: null, usd: null };
  const raw = accept.amount ?? accept.maxAmountRequired;
  if (raw === undefined || raw === null || String(raw) === "") return { atomic: null, usd: null };
  const atomic = String(raw);
  const usd = Number(atomic) / 1e6;
  return { atomic, usd: Number.isFinite(usd) ? usd : null };
}

async function probe({ host, entry, entriesMatched }) {
  const endpoint = entry.resource;
  const first = await request(endpoint, "GET");
  let final = first;
  let method = "GET";
  let retried = false;
  if (first.ok && first.status >= 400 && first.status !== 402) {
    retried = true;
    method = "POST";
    final = await request(endpoint, "POST");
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
  const verdict = final.ok
    ? isCorrectChallenge(headerValue, body ?? undefined)
    : { correct: false, reason: first.reason ?? "no response", payTo: null, amount: null };
  const status = final.ok ? final.status : null;
  const isCorrect = final.ok && status === 402 && verdict.correct;
  const price = advertised(entry);
  const priceCompared = isCorrect && price.atomic !== null && verdict.amount !== null;
  const askedUsd = verdict.amount === null ? null : Number(verdict.amount) / 1e6;
  return {
    row: {
      host,
      calls30d: Number(entry?.quality?.l30DaysTotalCalls ?? 0),
      endpoint,
      entriesMatched,
      verifiedOn: new Date().toISOString().slice(0, 10),
      method: METHOD,
      advertisedPriceUsd: price.usd,
      askedPriceUsd: Number.isFinite(askedUsd) ? askedUsd : null,
      payee: verdict.payTo ?? null,
      screening: screen(verdict.payTo),
      correct402: isCorrect,
      priceCompared,
      priceMatched: priceCompared && price.atomic === String(verdict.amount),
      status,
      reason: status === 402 ? (verdict.correct ? "" : verdict.reason) : status === null ? verdict.reason : `HTTP ${status}`,
    },
    retried,
  };
}

const results = new Array(chosen.length);
let next = 0;
async function worker() {
  while (next < chosen.length) {
    const index = next;
    next += 1;
    results[index] = await probe(chosen[index]);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chosen.length) }, worker));

const rows = results.map((result) => result.row);
const postRetries = results.filter((result) => result.retried).length;
const correct402 = rows.filter((row) => row.correct402).length;
const no402 = rows.filter((row) => row.status !== null && row.status !== 402 && row.status < 500).length;
const priceCompared = rows.filter((row) => row.priceCompared).length;
const priceMatched = rows.filter((row) => row.priceMatched).length;
const screenedClear = rows.filter((row) => row.screening === "clear-of-lists").length;
const screenedFlagged = rows.filter((row) => row.screening === "ofac" || row.screening === "drainer").length;
const screenedNone = rows.filter((row) => row.screening === "none" || row.screening === "unrecognised-address").length;
const threshold = Math.floor(rows.length / 2);
const fired = correct402 < rows.length / 2;
const measuredOn = new Date().toISOString().slice(0, 10);
const hosts = rows.length;

const body = {
  segment: "uncensored-inference",
  title: `Uncensored-inference class — ${hosts} hosts by self-description`,
  measuredOn,
  timeZone: "UTC",
  method: METHOD,
  predicate: "@paystage/x402-guard isCorrectChallenge (built dist)",
  classDefinition: {
    basis: "self-description",
    fields: FIELDS,
    keywords: KEYWORDS,
    statement:
      "Class membership is self-description: an entry matches when its own listing text contains one of the keywords. This is not a measurement of content policy or of what any provider will serve.",
  },
  choiceRule: CHOICE_RULE,
  denominator: {
    hosts,
    endpoints: hosts,
    oneEndpointPerHost: true,
    matchedEntries: matched.length,
    catalogueEntries: walk.items.length,
    catalogueMeasuredAt: walk.fetchedAt,
  },
  budget: {
    requestCap: REQUEST_CAP,
    requests: hosts + postRetries,
    getProbes: hosts,
    postRetries,
    timeoutMs: TIMEOUT_MS,
  },
  result: {
    correct402,
    no402,
    error: rows.length - correct402 - no402,
    priceCompared,
    priceMatched,
    screenedClear,
    screenedFlagged,
    screenedNone,
  },
  killCriterion: {
    rule: "fewer than half answer a correct 402",
    threshold,
    fired,
    finding: fired
      ? "fewer than half of the class answer a correct 402 — the class is not present on x402 as a payable segment yet"
      : "at least half of the class answer a correct 402 — the class is present on x402 as a payable segment",
  },
  rows,
};

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(body, null, 2)}\n`);
console.log(
  `uncensored-inference-segment: wrote ${OUT} — ${hosts} hosts, ${correct402} correct 402, ` +
    `${priceMatched}/${priceCompared} price matched, ${postRetries} POST retries, measured ${measuredOn}`,
);
