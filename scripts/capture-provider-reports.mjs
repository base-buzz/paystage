#!/usr/bin/env node
/**
 * Capture the observatory's per-host provider report for the payout-set and daily-income fields (#1798).
 *
 * The `/v1/observatory/providers` snapshot carries only the upstream `payoutAddressShared` boolean and no
 * address set, and R728 showed that boolean is wrong for bitrefill (false while sharing moonbeam's payout
 * set). The provider report (`POST https://logicnodes.io/v1/tools/x402_provider_report`) carries
 * `payoutAddresses` (address + network), `incomeOnBase.days` (transfers + usdc per day) and the same
 * provider totals. This script pins a dated slim capture of those fields so the derivation is offline.
 *
 *   node scripts/capture-provider-reports.mjs \
 *     --snapshot /work/ops/docs/state/market-snapshots/2026-12-20-<hash>.json.gz \
 *     --min-income 10
 *
 * The public endpoint allows 120 requests/minute per IP, so the capture is paced (default one request every
 * 520 ms) and retries a 429 after its Retry-After. Output defaults to
 * `apps/console/src/lib/provider-reports.capture.json`. Exit 0 written · 2 unreadable input or write error.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback;
};
const SNAPSHOT = value("--snapshot");
const OUT = resolve(value("--out", join(ROOT, "apps/console/src/lib/provider-reports.capture.json")));
const MIN_INCOME = Number(value("--min-income", "10"));
const MAX_HOSTS = Number(value("--max-hosts", "0"));
const INTERVAL_MS = Number(value("--interval-ms", "520"));
const TIMEOUT_MS = Number(value("--timeout-ms", "20000"));
const SOURCE_URL = value("--source-url", "https://logicnodes.io/v1/tools/x402_provider_report");

const fail = (code, message) => {
  console.error(`capture-provider-reports: ${message}`);
  process.exit(code);
};
if (!SNAPSHOT) fail(2, "missing --snapshot <market-snapshot.json[.gz]>");
if (!existsSync(SNAPSHOT)) fail(2, `snapshot is missing at ${SNAPSHOT}`);
if (!(INTERVAL_MS >= 0)) fail(2, "interval-ms must be non-negative");

let snapshot;
try {
  const bytes = readFileSync(SNAPSHOT);
  snapshot = JSON.parse((SNAPSHOT.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8"));
} catch (error) {
  fail(2, `snapshot is unreadable — ${error instanceof Error ? error.message : String(error)}`);
}
const snapshotRows = Array.isArray(snapshot) ? snapshot : snapshot?.rows ?? snapshot?.providers;
if (!Array.isArray(snapshotRows)) fail(2, "snapshot has no rows array");

const selected = snapshotRows
  .filter((row) => row && typeof row.host === "string" && Number(row.income7dUsd) >= MIN_INCOME)
  .map((row) => row.host.trim().toLowerCase())
  .filter((host, index, all) => host !== "" && all.indexOf(host) === index)
  .sort();
const hosts = MAX_HOSTS > 0 ? selected.slice(0, MAX_HOSTS) : selected;
if (hosts.length === 0) fail(2, `no host in the snapshot has income7dUsd >= ${MIN_INCOME}`);

const readAt = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
let next = 0;
let done = 0;
let failed = 0;
const results = new Array(hosts.length);
const started = Date.now();

async function fetchOne(host) {
  let lastError = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const response = await fetch(SOURCE_URL, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ host }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "1");
        await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : 1000);
        continue;
      }
      if (!response.ok) {
        if (response.status >= 500) {
          await sleep(300 * (attempt + 1));
          continue;
        }
        return { host, error: `HTTP ${response.status}` };
      }
      const body = await response.json();
      const report = body?.value ?? body;
      if (!report || report.error) {
        return { host, error: String(report?.error?.code ?? report?.error?.message ?? body?.error?.message ?? "no report value") };
      }
      const provider = report.provider ?? {};
      return {
        host,
        readAt,
        payoutAddresses: (report.payoutAddresses ?? []).map((entry) => ({
          address: String(entry?.address ?? ""),
          network: String(entry?.network ?? ""),
        })),
        incomeOnBase: {
          days: (report.incomeOnBase?.days ?? []).map((day) => ({
            day: String(day?.day ?? ""),
            transfers: Number(day?.transfers ?? 0),
            usdc: String(day?.usdc ?? "0"),
          })),
          note: String(report.incomeOnBase?.note ?? ""),
        },
        provider: {
          income7dUsd: String(provider.income7dUsd ?? ""),
          transfers7d: Number(provider.transfers7d ?? 0),
          payers7d: Number(provider.payers7d ?? 0),
          payoutAddressShared: provider.payoutAddressShared === true,
          largeValueAddress: provider.largeValueAddress === true,
          cheapestUsd: String(provider.cheapestUsd ?? ""),
          name: String(provider.name ?? ""),
          networks: Array.isArray(provider.networks) ? provider.networks : [],
        },
      };
    } catch (error) {
      lastError = error;
      await sleep(300 * (attempt + 1));
    }
  }
  return { host, error: String(lastError?.message ?? lastError ?? "fetch failed") };
}

// One paced loop: the endpoint allows 120 requests/minute per IP, so the default 520 ms gap stays under it.
for (let index = 0; index < hosts.length; index += 1) {
  const startedRequest = Date.now();
  results[index] = await fetchOne(hosts[index]);
  done += 1;
  if (results[index].error) failed += 1;
  if (done % 25 === 0 || done === hosts.length) {
    console.error(`capture-provider-reports: ${done}/${hosts.length} (failed ${failed}, ${((Date.now() - started) / 1000).toFixed(0)}s)`);
  }
  const wait = INTERVAL_MS - (Date.now() - startedRequest);
  if (wait > 0) await sleep(wait);
}

const errors = results.filter((row) => row?.error).map((row) => ({ host: row.host, error: row.error }));
const rows = results
  .filter((row) => row && !row.error)
  .sort((a, b) => a.host.localeCompare(b.host));
if (rows.length === 0) fail(2, `every provider report failed (${errors.length} errors): ${errors.slice(0, 3).map((e) => `${e.host} ${e.error}`).join("; ")}`);

const capture = {
  schema: "paystage-provider-reports/v1",
  capturedAt: readAt,
  source: {
    operation: `POST ${SOURCE_URL}`,
    snapshot: SNAPSHOT.startsWith(ROOT) ? SNAPSHOT.slice(ROOT.length + 1) : SNAPSHOT,
    snapshotAt: /(\d{4}-\d{2}-\d{2})/.exec(SNAPSHOT)?.[1] ?? null,
    selection: `hosts with income7dUsd >= ${MIN_INCOME}${MAX_HOSTS > 0 ? `, capped at ${MAX_HOSTS}` : ""}`,
  },
  requested: hosts.length,
  captured: rows.length,
  errors,
  windowless: {
    "rows[].incomeOnBase.days[].transfers":
      "per-day transfer count in the provider report's incomeOnBase.days; the sibling day field names the day",
  },
  rows,
};
writeFileSync(OUT, `${JSON.stringify(capture, null, 1)}\n`);
console.log(`capture-provider-reports: wrote ${OUT} — ${rows.length}/${hosts.length} hosts captured, ${errors.length} error(s)`);
