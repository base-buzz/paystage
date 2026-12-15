#!/usr/bin/env node
/**
 * Capture the 402 bodies the income-validity rule needs to read (#810).
 *
 * The zero-address sweep already stores *that* a host published the zero `payTo`; it does not store the body
 * that said it. `api.cleave.fi` is the case that matters: its own 402 says "this is an example offer and can't
 * be paid", and the observatory attributes $1.23 B of income to it. A provider can also declare itself an
 * example, template or demo while publishing a non-zero address, so the test that proves the declaration rule
 * uses a body without the zero address.
 *
 * The targets are read from the committed payee sweep (the rows whose `noAddressCause` is `zero_address`), so
 * the list is evidence, not a hand-written exception. Bodies are stored verbatim with their sha256; the build
 * reads this committed file and never the network. This is a capture tool, not a request-time dependency.
 *
 *   node scripts/capture-challenge-declarations.mjs
 *   node scripts/capture-challenge-declarations.mjs --check
 *
 * Exit 0 written/in step · 1 body unreadable or the committed copy drifted.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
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
const SWEEP = join(ROOT, "apps/console/src/lib/payee-sweep.generated.json");
const OUT = join(ROOT, "apps/console/src/lib/challenge-declarations.capture.json");
export const SCHEMA = "paystage-challenge-declarations/v1";
const MAX_BYTES = 16_384;

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

function targets() {
  const sweep = JSON.parse(readFileSync(SWEEP, "utf8"));
  const rows = (sweep.rows ?? []).filter((row) => row?.noAddressCause === "zero_address" && typeof row.url === "string");
  return rows.map((row) => ({ host: String(row.host).trim().toLowerCase(), url: row.url, sweepStatus: row.status ?? null }));
}

async function capture() {
  const list = targets();
  const entries = [];
  for (const target of list) {
    const response = await fetch(target.url, { headers: { accept: "application/json" }, redirect: "follow" });
    const raw = await response.text();
    const body = raw.slice(0, MAX_BYTES);
    const readAt = new Date().toISOString();
    /** #1200: every 402 challenge is also kept verbatim in the dated challenge archive. */
    const challengeArchive =
      response.status === 402
        ? challengeArchivePointer(
            archiveChallenge({
              root: DEFAULT_ARCHIVE_ROOT,
              host: target.host,
              url: target.url,
              path: (() => {
                try {
                  return new URL(target.url).pathname || "/";
                } catch {
                  return "/";
                }
              })(),
              method: "GET",
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
              body: raw,
              readAt,
              source: "capture-challenge-declarations",
            }),
          )
        : null;
    entries.push({
      host: target.host,
      url: target.url,
      sweepStatus: target.sweepStatus,
      status: response.status,
      readAt,
      sha256: sha256(body),
      body,
      challengeArchive,
    });
  }
  return {
    schema: SCHEMA,
    challengeArchive: ARCHIVE_MARKER,
    at: new Date().toISOString().slice(0, 10),
    targetsFrom: "apps/console/src/lib/payee-sweep.generated.json rows whose noAddressCause is zero_address",
    method:
      "one GET per target URL with redirects followed; the body is stored verbatim (capped at 16 KiB) with its sha256. " +
      "This is the evidence the exclusion reads, not a re-sweep of the market, and the build never fetches it.",
    sourceTotal: list.length,
    fetched: entries.length,
    complete: entries.length === list.length && entries.every((entry) => entry.body.trim() !== ""),
    entries,
  };
}

export function problems(record) {
  const out = [];
  if (record?.schema !== SCHEMA) out.push(`schema is ${String(record?.schema)}, expected ${SCHEMA}`);
  if (!Array.isArray(record?.entries) || record.entries.length === 0) out.push("the capture has no entries");
  if (!Number.isInteger(record?.sourceTotal) || !Number.isInteger(record?.fetched)) out.push("sourceTotal/fetched are not integers");
  if (record?.sourceTotal !== record?.fetched) out.push(`fetched ${record?.fetched} != sourceTotal ${record?.sourceTotal}`);
  if (record?.complete !== true) out.push("complete is not true");
  for (const entry of record?.entries ?? []) {
    if (typeof entry?.host !== "string" || entry.host === "") out.push("an entry has no host");
    if (typeof entry?.url !== "string" || !/^https?:\/\//.test(entry.url)) out.push(`an entry has no URL (${String(entry?.host)})`);
    if (typeof entry?.body !== "string" || entry.body.trim() === "") out.push(`an entry has no body (${String(entry?.host)})`);
    if (entry?.sha256 !== sha256(String(entry?.body ?? ""))) out.push(`sha256 does not match the stored body (${String(entry?.host)})`);
  }
  return out;
}

const invokedDirectly = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  if (process.argv.includes("--check")) {
    if (!existsSync(OUT)) {
      console.error("capture-challenge-declarations: the committed capture is missing");
      process.exit(1);
    }
    const record = JSON.parse(readFileSync(OUT, "utf8"));
    const found = problems(record);
    if (found.length > 0) {
      for (const problem of found) console.error(`  FAIL ${problem}`);
      process.exit(1);
    }
    console.log(`capture-challenge-declarations: ok — ${record.fetched} challenge bodies, ${record.at}`);
    process.exit(0);
  }
  const record = await capture();
  assertProbeChallengesArchived(record.entries, { label: "capture-challenge-declarations" });
  const found = problems(record);
  if (found.length > 0) {
    for (const problem of found) console.error(`  FAIL ${problem}`);
    process.exit(1);
  }
  writeFileSync(OUT, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`capture-challenge-declarations: wrote ${record.fetched} challenge bodies → apps/console/src/lib/challenge-declarations.capture.json`);
}
