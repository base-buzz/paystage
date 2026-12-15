#!/usr/bin/env node
/**
 * Re-fetch a sample of recorded resource paths and check the live 402 quotes the price the record
 * carries (#774). This is the observable half of "a price can be re-checked": the record is not trusted,
 * its path is called and the challenge is compared to the recorded micro-USD.
 *
 *   node scripts/verify-provider-resources.mjs --sample 25            # print a verdict table
 *   node scripts/verify-provider-resources.mjs --sample 25 --write    # also write the committed verify block
 *
 * It is **not** a CI gate: another party's endpoint can be down or change its price, and a red build on
 * that would be a gate people learn to bypass. The static guard reads the committed result instead.
 *
 * Verdicts: `matched` (an accept quotes the recorded amount), `mismatch` (a 402 answered with a
 * different amount — the price moved), `no-challenge` (the path answered without a 402), `error`.
 * Exit 0 all sampled prices matched · 10 at least one did not · 2 the record is unreadable.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARCHIVE_MARKER,
  DEFAULT_ARCHIVE_ROOT,
  archiveChallenge,
  assertProbeChallengesArchived,
  challengeArchivePointer,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/provider-resources.verify.json");

const args = process.argv.slice(2);
const sampleIndex = args.indexOf("--sample");
const sampleSize = Math.max(1, Number(sampleIndex >= 0 ? args[sampleIndex + 1] : "10"));
const write = args.includes("--write");

let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  console.error(`verify-provider-resources: cannot read ${RECORD} — ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
const providers = record.providers ?? [];
if (providers.length === 0) {
  console.error("verify-provider-resources: the record has no providers");
  process.exit(2);
}

/** Evenly spaced across the price-sorted record, so a sample is not just the cheapest or the first. */
const stride = Math.max(1, Math.floor(providers.length / sampleSize));
const sample = [];
for (let i = 0; i < providers.length && sample.length < sampleSize; i += stride) sample.push(providers[i]);

/** Every amount the challenge offers, in the observatory's micro-USD unit. */
function amountsFromChallenge(body) {
  if (!body || typeof body !== "object") return [];
  const accepts = Array.isArray(body.accepts) ? body.accepts : [];
  const amounts = accepts
    .map((accept) => Number(accept?.amount ?? accept?.maxAmountRequired ?? NaN))
    .filter((n) => Number.isInteger(n) && n >= 0);
  if (amounts.length === 0 && Number.isInteger(Number(body.maxAmountRequired))) amounts.push(Number(body.maxAmountRequired));
  return amounts;
}

async function check(provider) {
  const method = String(provider.method || "GET").toUpperCase();
  const readAt = new Date().toISOString();
  try {
    const response = await fetch(provider.url, {
      method,
      headers: method === "POST" ? { "content-type": "application/json" } : undefined,
      body: method === "POST" ? "{}" : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    const path = (() => {
      try {
        return new URL(provider.url).pathname || "/";
      } catch {
        return "/";
      }
    })();
    /** #1200: every 402 challenge is archived verbatim before the result is reported or written. */
    const challengeArchive =
      response.status === 402
        ? challengeArchivePointer(
            archiveChallenge({
              root: DEFAULT_ARCHIVE_ROOT,
              host: provider.host,
              url: provider.url,
              path,
              method,
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
              body: text,
              readAt,
              source: "verify-provider-resources",
            }),
          )
        : null;
    if (response.status !== 402) {
      return { host: provider.host, url: provider.url, method, readAt, priceMicroUsd: provider.priceMicroUsd, status: response.status, verdict: "no-challenge", challengeArchive };
    }
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    /**
     * x402 v2 allows the challenge to travel in a base64 `payment-required` header with an empty or
     * `{}` body — three of the first sample's "no amount" rows were this shape, not a price change.
     * Read the header before calling it a mismatch.
     */
    if (amountsFromChallenge(body).length === 0) {
      const header = response.headers.get("payment-required") ?? response.headers.get("x-payment-required");
      if (header) {
        try {
          body = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
        } catch {
          /** A malformed header is left as the body, and the verdict stays `mismatch`, not a crash. */
        }
      }
    }
    const amounts = amountsFromChallenge(body);
    const okay = amounts.includes(provider.priceMicroUsd);
    return {
      host: provider.host,
      url: provider.url,
      method,
      readAt,
      priceMicroUsd: provider.priceMicroUsd,
      status: response.status,
      verdict: okay ? "matched" : "mismatch",
      observedMicroUsd: amounts.length ? Math.min(...amounts) : null,
      challengeArchive,
    };
  } catch (error) {
    return {
      host: provider.host,
      url: provider.url,
      method,
      readAt,
      priceMicroUsd: provider.priceMicroUsd,
      status: null,
      verdict: "error",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const results = [];
for (const provider of sample) results.push(await check(provider));
assertProbeChallengesArchived(results, { label: "verify-provider-resources" });

const matched = results.filter((r) => r.verdict === "matched").length;
for (const r of results) {
  const observed = r.verdict === "mismatch" ? ` (observed ${r.observedMicroUsd} µUSD)` : r.verdict === "no-challenge" ? ` (HTTP ${r.status})` : "";
  console.log(`${r.verdict.padEnd(12)} ${r.host} — recorded ${r.priceMicroUsd} µUSD${observed}`);
}
console.log(`${matched}/${results.length} sampled prices re-fetched and matched on ${new Date().toISOString().slice(0, 10)}`);

if (write) {
  writeFileSync(
    OUT,
    `${JSON.stringify(
      {
        challengeArchive: ARCHIVE_MARKER,
        note: "A dated re-fetch of recorded resource paths: each row called the path and compared the live 402 amount to the recorded micro-USD. Not a CI gate — the endpoint belongs to another party.",
        checkedOn: new Date().toISOString().slice(0, 10),
        checked: results.length,
        matched,
        results,
      },
      null,
      2,
    )}\n`,
  );
  console.error(`verify-provider-resources: wrote ${OUT}`);
}

process.exit(matched === results.length ? 0 : 10);
