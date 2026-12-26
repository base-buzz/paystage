#!/usr/bin/env node
/**
 * Re-read every directory resource's live 402 and store the quote as a dated observation (#1910 / R833).
 *
 * The directory's `priceUsd` is one flat number, but the 402 is the authority: R833 found
 * `orth-predictleads` at a flat $0.04 against a live $0.872 (dynamic) and `agent402.tools` at $0.002
 * against $0.001 (a fixed price that changed). This script:
 *
 *   - calls each row's resource twice (placeholders filled with `--value`, default `1`);
 *   - decodes the challenge from `PAYMENT-REQUIRED` or the body (`scripts/lib/challenge-reader.mjs`);
 *   - marks a row `dynamic` when its path has a placeholder or its two quotes differ, and keeps the
 *     flat number only as a dated quote for it;
 *   - for a fixed row, records `agrees` when the 402 matches and `refreshed` after replacing a stale
 *     number with the live one;
 *   - records `unreadable` with its cause rather than dropping the row or inventing a price.
 *
 * It writes `quotedAt` / `dynamic` / `live` on every row and re-sorts rows by the stored price, so
 * `check-directory.mjs` still reads an ascending table.
 *
 *   node scripts/refresh-directory-prices.mjs            # probe every row, write the snapshot
 *   node scripts/refresh-directory-prices.mjs --dry-run  # probe and print, write nothing
 *
 * Network: one or two unpaid GETs per row, no payment, no key. Exit 0 wrote/printed · 1 the snapshot
 * is unreadable · 2 bad argument.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readChallenge } from "./lib/challenge-reader.mjs";
import { amountFromAccepts, concretize, hasPlaceholder, verdictFor } from "./lib/directory-prices.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/directory.generated.json");
const argv = process.argv.slice(2);
const DRY = argv.includes("--dry-run");
const arg = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const VALUE = arg("value") ?? "1";
const CONCURRENCY = Number(arg("concurrency") ?? "8");
const TIMEOUT_MS = Number(arg("timeout") ?? "15000");
if (!Number.isInteger(CONCURRENCY) || CONCURRENCY < 1 || CONCURRENCY > 24) {
  console.error("refresh-directory-prices: --concurrency must be 1..24");
  process.exit(2);
}
if (!Number.isFinite(TIMEOUT_MS) || TIMEOUT_MS < 1000) {
  console.error("refresh-directory-prices: --timeout must be >= 1000 ms");
  process.exit(2);
}

let snapshot;
try {
  snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
} catch (error) {
  console.error(`refresh-directory-prices: cannot read ${SNAPSHOT}: ${error.message}`);
  process.exit(1);
}
if (!Array.isArray(snapshot.rows)) {
  console.error("refresh-directory-prices: snapshot has no rows");
  process.exit(1);
}

const USER_AGENT = "PayStage directory price probe (+https://paystage.xyz/method; #1910)";

/** One unpaid request, with the row's own method: a POST seller is not readable through a GET. */
async function probe(url, method = "GET") {
  const readAt = new Date().toISOString();
  const isPost = String(method).toUpperCase() === "POST";
  try {
    const res = await fetch(url, {
      method: isPost ? "POST" : "GET",
      headers: {
        accept: "application/json, text/plain, */*",
        "user-agent": USER_AGENT,
        ...(isPost ? { "content-type": "application/json" } : {}),
      },
      body: isPost ? "{}" : undefined,
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    const parsed = readChallenge({ body, headers: res.headers });
    const amount = amountFromAccepts(parsed.accepts);
    return {
      readAt,
      status: res.status,
      source: parsed.source,
      version: parsed.version,
      amountAtomic: amount?.amountAtomic ?? null,
      amountUsd: amount?.amountUsd ?? null,
      network: amount?.network ?? null,
      cause: amount === null ? `HTTP ${res.status}, no readable 6-decimal accepts[]` : null,
    };
  } catch (error) {
    return {
      readAt,
      status: null,
      source: null,
      version: null,
      amountAtomic: null,
      amountUsd: null,
      network: null,
      cause: error?.name === "TimeoutError" ? `timeout after ${TIMEOUT_MS} ms` : `unreachable: ${error?.message ?? String(error)}`,
    };
  }
}

async function refreshRow(row) {
  const url = concretize(row.resource, [VALUE]);
  const [first, second] = [await probe(url, row.method), await probe(url, row.method)];
  const probes = [first, second];
  const readable = probes.filter((p) => p.amountUsd !== null);
  const amounts = new Set(readable.map((p) => Math.round(p.amountUsd * 1_000_000)));
  const dynamic = hasPlaceholder(row.resource) || amounts.size > 1;
  const live = readable[0] ?? null;
  const verdict = verdictFor({
    dynamic,
    directoryUsd: row.priceUsd,
    liveUsd: live?.amountUsd ?? null,
    readable: live !== null,
    refreshed: !dynamic && live !== null && Math.round(live.amountUsd * 1_000_000) !== Math.round(row.priceUsd * 1_000_000),
  });
  /**
   * `quotedAt` dates the stored number, not the probe: a refreshed or agreeing fixed row was read now,
   * while a dynamic row's flat number and an unreadable row's number keep the date they came from.
   */
  const quotedAt =
    live !== null && !dynamic && (verdict === "agrees" || verdict === "refreshed") ? live.readAt : (row.quotedAt ?? row.lastVerifiedOn);
  const refreshedPrice = !dynamic && live !== null && verdict === "refreshed" ? live.amountUsd : row.priceUsd;
  return {
    ...row,
    priceUsd: refreshedPrice,
    quotedAt,
    dynamic,
    live: {
      readAt: quotedAt,
      verdict,
      amountAtomic: live?.amountAtomic ?? null,
      amountUsd: live?.amountUsd ?? null,
      network: live?.network ?? null,
      cause: live === null ? probes.map((p) => p.cause).find(Boolean) ?? "no readable 402" : null,
      probes: probes.map(({ readAt: at, status, source, version, amountAtomic, amountUsd, network, cause }) => ({
        readAt: at,
        status,
        source,
        version,
        amountAtomic,
        amountUsd,
        network,
        cause,
      })),
    },
  };
}

const rows = [...snapshot.rows];
const out = new Array(rows.length);
let next = 0;
async function worker() {
  while (next < rows.length) {
    const index = next;
    next += 1;
    out[index] = await refreshRow(rows[index]);
    const row = out[index];
    console.error(
      `… ${row.host}: ${row.live.verdict}${row.dynamic ? " (dynamic)" : ""} ${
        row.live.amountUsd === null ? row.live.cause : `$${row.live.amountUsd} vs directory $${row.priceUsd}`
      }`,
    );
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));

const refreshed = out.filter((row) => row.live.verdict === "refreshed").length;
const varying = out.filter((row) => row.dynamic).length;
const unreadable = out.filter((row) => row.live.verdict === "unreadable").length;
const sorted = out.sort((a, b) => a.priceUsd - b.priceUsd || a.host.localeCompare(b.host) || a.resource.localeCompare(b.resource));

if (!DRY) {
  const capturedOn = new Date().toISOString().slice(0, 10);
  snapshot.rows = sorted;
  snapshot.ordering = {
    ...snapshot.ordering,
    reason:
      "Price is the one field comparable across unlike services; the order is not a ranking of quality, and nobody paid to be listed. A dynamic row's stored number is only its last quote — the live 402 is the authority.",
  };
  snapshot.source = {
    ...snapshot.source,
    prices: {
      capturedOn,
      method: "Two unpaid calls per resource (placeholders filled with 1); the amount is the first 6-decimal accepts[] entry of the decoded challenge. A row is dynamic when its path has a placeholder or its two quotes differ; a fixed row's stale number is replaced by the live one.",
      script: "scripts/refresh-directory-prices.mjs",
    },
  };
  writeFileSync(SNAPSHOT, `${JSON.stringify(snapshot, null, 2)}\n`);
}
console.log(
  `refresh-directory-prices: ${sorted.length} rows — ${varying} dynamic, ${refreshed} fixed price refreshed, ${unreadable} unreadable` +
    (DRY ? " (dry run, nothing written)" : `; wrote ${SNAPSHOT}`),
);
