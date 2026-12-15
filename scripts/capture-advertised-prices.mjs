#!/usr/bin/env node
/**
 * Capture the price sellers advertise in their 402 challenge (#773).
 *
 * R122 found that 17 of 22 probed quote routes charged for the quote, and that the price
 * was already public in the unpaid challenge: every `accepts[]` entry names the scheme,
 * network, asset, payee and amount before anyone signs. The product is therefore a
 * *presentation* of the challenge, not a quote endpoint.
 *
 * This script is the only thing that touches the network. It probes the quote paths in the
 * committed provider record (plus the two routes R122 named by hand), decodes the challenge
 * from `PAYMENT-REQUIRED` or the response body, and writes every probe — including a probe
 * that answered something other than a 402 and one whose 402 carried no readable `accepts[]`.
 * A failed parse is a row on the page, never a silent omission.
 *
 * #788/R131: every probe goes through `scripts/lib/fetch-recording.mjs`, so each row carries the
 * HTTP status, byte count, attempt number and outcome. A 200 with 0 bytes or an unparseable body is
 * a `fetch_failure` with that status and size, a 404 is `not_found`, and a timeout is `timeout` —
 * an empty `accepts[]` is never reported as "the seller advertises nothing".
 *
 *   node scripts/capture-advertised-prices.mjs
 *
 * The committed output is `apps/console/src/lib/advertised-prices.generated.json`. Tests and
 * the page read that file only; they never call this script and never need network.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRecorded, recordOf } from "./lib/fetch-recording.mjs";
import { classifyChallenge, readChallenge, summariseChallenges } from "./lib/challenge-reader.mjs";
import {
  ARCHIVE_MARKER,
  DEFAULT_ARCHIVE_ROOT,
  archiveChallenge,
  assertProbeChallengesArchived,
  challengeArchivePointer,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROVIDERS = join(ROOT, "apps/console/src/lib/provider-resources.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/advertised-prices.generated.json");
const TIMEOUT_MS = 15_000;
const USER_AGENT = "PayStage advertised-price probe (+https://paystage.xyz/method)";

/** The two routes R122 read by hand, kept so the capture names them even if the record moves. */
const R122_EXTRAS = [
  { host: "www.api-xpay.com", path: "/x402/quote", method: "GET", url: "https://www.api-xpay.com/x402/quote" },
  { host: "agent402.tools", path: "/api/x402-quote", method: "GET", url: "https://agent402.tools/api/x402-quote" },
];

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function targetsOf(providers) {
  const rows = Array.isArray(providers.providers) ? providers.providers : [];
  const targets = rows
    .filter((row) => typeof row.path === "string" && /quote/i.test(row.path) && typeof row.url === "string")
    .map((row) => ({
      host: row.host,
      path: row.path,
      method: String(row.method || "GET").toUpperCase(),
      url: row.url,
      source: "provider-resources.generated.json (quote path)",
    }));
  const seen = new Set(targets.map((target) => target.url));
  for (const extra of R122_EXTRAS) {
    if (seen.has(extra.url)) continue;
    targets.push({ ...extra, source: "R122 (read by hand 2026-12-04)" });
    seen.add(extra.url);
  }
  return targets;
}

/** One request through the shared recorder; an empty challenge is a `parse_failure`, never "no price". */
async function probe(target) {
  const readAt = new Date().toISOString();
  const readDate = readAt.slice(0, 10);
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
    attempts: 3,
    retryDelayMs: 500,
    // Parse any answered status so a 200/403 challenge body is still read; `challengeClass` below records
    // that it was not the expected 402. A 404 and a retryable status never reach the parser.
    okStatuses: (status) => status >= 200 && status < 500,
    parse: (text, response) => readChallenge({ body: text, headers: response?.headers }),
    /** R131: an empty parse is a fetch failure with its status and size, not a seller with no option. */
    isEmpty: (parsed) => !parsed || !Array.isArray(parsed.accepts) || parsed.accepts.length === 0,
  });

  const parsed = result.parsed ?? { source: null, version: null, accepts: [], payload: null };
  const classification = classifyChallenge(result, parsed, { listed: true });
  /** #1200: keep the 402 challenge verbatim in the dated archive. */
  const challengeArchive =
    result.status === 402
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
            source: "capture-advertised-prices",
          }),
        )
      : null;
  let failure = null;
  if (result.outcome === "not_found") {
    failure = `page-listed path answered HTTP 404 — stale path, not a price failure (${result.bytes} bytes, ${result.attempts} attempt(s))`;
  } else if (result.outcome === "timeout") {
    failure = `no answer within ${TIMEOUT_MS / 1000} seconds after ${result.attempts} attempt(s)`;
  } else if (result.status !== 402) {
    failure = `answered HTTP ${result.status ?? "no status"} with ${result.bytes} bytes, not a 402 challenge`;
  } else if (parsed.accepts.length === 0) {
    failure = `answered 402 without a readable accepts[] block (${result.bytes} bytes)`;
  } else if (result.outcome !== "ok") {
    failure = `${result.outcome}: ${result.error} (HTTP ${result.status ?? "no status"}, ${result.bytes} bytes)`;
  }

  return {
    ...target,
    readAt,
    readDate,
    ...recordOf(result),
    challengeSource: parsed.source,
    /** #790/R132: the version is on the parsed result, so the page can state the v1/v2 split. */
    x402Version: parsed.version,
    challengeClass: classification.class,
    challengeSha256: parsed.payload === null ? null : sha256(JSON.stringify(parsed.payload)),
    accepts: parsed.accepts,
    failure,
    challengeArchive,
  };
}

async function main() {
  const providers = JSON.parse(readFileSync(PROVIDERS, "utf8"));
  const targets = targetsOf(providers);
  const startedAt = new Date().toISOString();
  const probes = [];
  for (const target of targets) {
    process.stdout.write(`probe ${target.method} ${target.url} … `);
    const result = await probe(target);
    probes.push(result);
    const status = result.status === null ? result.outcome : `HTTP ${result.status}`;
    console.log(`${status} · ${result.bytes} bytes · ${result.accepts.length > 0 ? `${result.accepts.length} accepts` : result.failure ?? "ok"}`);
  }
  assertProbeChallengesArchived(probes, { label: "capture-advertised-prices" });
  const finishedAt = new Date().toISOString();
  const readDates = probes.map((p) => p.readDate).sort();
  const artefact = {
    schema: "paystage-advertised-prices/v1",
    challengeArchive: ARCHIVE_MARKER,
    note: "One row per probe; each accepts[] entry is the seller's advertised payment option, never a settled price.",
    targetSource: {
      name: "provider-resources.generated.json quote paths + R122's two named routes",
      capturedOn: providers?.source?.capturedOn ?? null,
      readFrom: "apps/console/src/lib/provider-resources.generated.json",
    },
    capture: {
      startedAt,
      finishedAt,
      window: { from: readDates[0] ?? null, to: readDates.at(-1) ?? null },
      targets: targets.length,
      probes: probes.length,
      /** #788/R131: a probe without a status and size may not be read as "no advertised price". */
      recording: "status, bytes, elapsedMs, attempt and attempts on every probe",
    },
    probes,
  };
  writeFileSync(OUT, `${JSON.stringify(artefact, null, 2)}\n`);
  const split = summariseChallenges(probes);
  console.log(`\nwrote ${OUT}`);
  console.log(
    `${probes.length} probes · ${new Set(probes.map((p) => p.host)).size} sellers · ` +
      `${split.readable} readable (${split.v2} v2, ${split.v1} v1) · ${split.unreadable} unreadable ` +
      `(${split.stale_path} stale_path · ${split.parse_failure} parse_failure · ${split.unreachable} unreachable · ${split.wrong_state} wrong_state) · ` +
      `${readDates[0]} to ${readDates.at(-1)}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
