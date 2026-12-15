#!/usr/bin/env node
/**
 * Guard for #1200: the raw 402 challenge archive re-derives, and no probe records a 402 bare.
 *
 * Read-only and offline. It refuses the change when:
 *
 *   1. an archived entry is malformed, not a 402, stores HTML or a non-JSON body, exceeds the 64 KiB
 *      cap, carries a header outside the challenge allowlist, or its body SHA-256 does not match;
 *   2. a day directory or either manifest (daily and top-level) stops re-deriving count, bytes or the
 *      oldest entry per day;
 *   3. a probe artefact written with the archive marker records a 402 without a `challengeArchive`
 *      pointer, or a pointer does not resolve to a matching archived challenge;
 *   4. a probe script no longer routes a 402 through the archive writer.
 *
 *   node scripts/check-challenge-archive.mjs   # exit 0 clean · 1 unsupported
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ARCHIVE_REQUIRED_FROM_DATE,
  DEFAULT_ARCHIVE_ROOT,
  auditChallengeArchive,
  auditProbeArtefact,
} from "./lib/challenge-archive.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARCHIVE_ROOT = DEFAULT_ARCHIVE_ROOT;
const problems = [];
const fail = (message) => problems.push(message);

/** Read one committed probe artefact and normalise its 402 records. */
const PROBE_ARTEFACTS = [
  {
    label: "payee-sweep",
    path: "apps/console/src/lib/payee-sweep.generated.json",
    records: (doc) =>
      (Array.isArray(doc?.rows) ? doc.rows : []).map((row) => ({
        host: row.host,
        url: row.url,
        path: row.path,
        method: row.method,
        status: row.status,
        readAt: row.readAt,
        challengeArchive: row.challengeArchive ?? null,
      })),
  },
  {
    label: "advertised-prices",
    path: "apps/console/src/lib/advertised-prices.generated.json",
    records: (doc) =>
      (Array.isArray(doc?.probes) ? doc.probes : []).map((probe) => ({
        host: probe.host,
        url: probe.url,
        path: probe.path,
        method: probe.method,
        status: probe.status,
        readAt: probe.readAt,
        challengeArchive: probe.challengeArchive ?? null,
      })),
  },
  {
    label: "unvisited-probe",
    path: "apps/console/src/lib/unvisited-probe.generated.json",
    records: (doc) =>
      (Array.isArray(doc?.rows) ? doc.rows : [])
        .filter((row) => row?.probe && typeof row.probe === "object")
        .map((row) => ({
          host: row.host,
          url: row.url,
          path: row.path,
          method: row.method,
          status: row.probe.status,
          readAt: row.probe.readAt ?? row.probe.readOn,
          challengeArchive: row.probe.challengeArchive ?? null,
        })),
  },
  {
    label: "provider-paths",
    path: "scripts/fixtures/r127-provider-paths.json",
    records: (doc) => {
      const out = [];
      for (const provider of Array.isArray(doc?.providers) ? doc.providers : []) {
        for (const path of Array.isArray(provider?.paths) ? provider.paths : []) {
          if (!path?.probe || typeof path.probe !== "object") continue;
          out.push({
            host: provider.host,
            url: path.url,
            path: path.path,
            method: path.method,
            status: path.probe.pathStatus,
            readAt: path.probe.readOn,
            challengeArchive: path.probe.challengeArchive ?? null,
          });
        }
      }
      return out;
    },
  },
  {
    label: "host-visits",
    path: "scripts/fixtures/r137-host-visits.json",
    records: (doc) =>
      (Array.isArray(doc?.targets) ? doc.targets : [])
        .filter((target) => target?.probe && typeof target.probe === "object")
        .map((target) => ({
          host: target.host,
          url: target.probe.url ?? target.listedPath?.url,
          path: target.probe.path ?? target.listedPath?.path,
          method: target.probe.method ?? target.listedPath?.method,
          status: target.probe.status,
          readAt: target.probe.readOn ?? target.probe.readAt,
          challengeArchive: target.probe.challengeArchive ?? null,
        })),
  },
  {
    label: "challenge-declarations",
    path: "apps/console/src/lib/challenge-declarations.capture.json",
    records: (doc) =>
      (Array.isArray(doc?.entries) ? doc.entries : []).map((entry) => ({
        host: entry.host,
        url: entry.url,
        path: (() => {
          try {
            return new URL(entry.url).pathname || "/";
          } catch {
            return null;
          }
        })(),
        method: "GET",
        status: entry.status,
        readAt: entry.readAt,
        challengeArchive: entry.challengeArchive ?? null,
      })),
  },
  {
    label: "provider-resources-verify",
    path: "apps/console/src/lib/provider-resources.verify.json",
    optional: true,
    records: (doc) =>
      (Array.isArray(doc?.results) ? doc.results : []).map((result) => ({
        host: result.host,
        url: result.url,
        path: (() => {
          try {
            return new URL(result.url).pathname || "/";
          } catch {
            return null;
          }
        })(),
        method: result.method ?? "GET",
        status: result.status,
        readAt: result.readAt ?? doc?.checkedOn ?? null,
        challengeArchive: result.challengeArchive ?? null,
      })),
  },
];

/** Probe scripts that see 402s and must route every one through `archiveChallenge`. */
const INSTRUMENTED_SCRIPTS = [
  "scripts/sweep-payees.mjs",
  "scripts/probe-unvisited-hosts.mjs",
  "scripts/capture-advertised-prices.mjs",
  "scripts/capture-provider-paths.mjs",
  "scripts/capture-host-visits.mjs",
  "scripts/capture-challenge-declarations.mjs",
  "scripts/verify-provider-resources.mjs",
  "scripts/verify-registry.mjs",
];

const audit = auditChallengeArchive(ARCHIVE_ROOT);
for (const problem of audit.problems) fail(problem);

let auditedRows = 0;
let legacyRows = 0;
for (const spec of PROBE_ARTEFACTS) {
  const absolute = join(ROOT, spec.path);
  if (!existsSync(absolute)) {
    if (spec.optional) continue;
    fail(`${spec.label}: probe artefact is missing at ${spec.path}`);
    continue;
  }
  let doc;
  try {
    doc = JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    fail(`${spec.label}: ${spec.path} is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
    continue;
  }
  const marker = doc?.challengeArchive;
  if (marker !== undefined && (marker === null || typeof marker !== "object" || marker.schema === undefined)) {
    fail(`${spec.label}: challengeArchive marker is malformed`);
  }
  const required = marker?.required === true;
  const records = spec.records(doc);
  auditedRows += records.length;
  if (!required) legacyRows += records.filter((record) => record.status === 402).length;
  for (const problem of auditProbeArtefact(records, {
    label: spec.label,
    root: ARCHIVE_ROOT,
    required,
    requiredFromDate: ARCHIVE_REQUIRED_FROM_DATE,
  })) {
    fail(problem);
  }
}

for (const rel of INSTRUMENTED_SCRIPTS) {
  const absolute = join(ROOT, rel);
  if (!existsSync(absolute)) {
    fail(`${rel}: the instrumented probe script is missing`);
    continue;
  }
  const source = readFileSync(absolute, "utf8");
  if (!/challenge-archive\.mjs/.test(source)) fail(`${rel}: does not import the challenge archive module`);
  if (!/archiveChallenge\s*\(/.test(source)) fail(`${rel}: never calls archiveChallenge for a 402 — a probe recording 402 would store no challenge`);
  if (!/assertProbeChallengesArchived\s*\(/.test(source)) fail(`${rel}: does not assert its 402 probes stored their challenge before writing`);
}

if (problems.length > 0) {
  for (const problem of problems.slice(0, 40)) console.error(`  FAIL ${problem}`);
  if (problems.length > 40) console.error(`  …and ${problems.length - 40} more`);
  console.error(`challenge-archive: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `challenge-archive: ${audit.days.length} day(s), ${audit.count} archived challenge(s), ${audit.bytes} bytes, manifest re-derives; ` +
    `${auditedRows} probe row(s) audited` +
    (legacyRows > 0 ? ` (${legacyRows} legacy 402 row(s) predate the archive; new artefacts carry the required marker)` : ""),
);
