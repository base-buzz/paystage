#!/usr/bin/env node
/**
 * #1623 — write the 402board MPP offer record from the dated probe and the census.
 *
 *   node scripts/gen-mpp-offer.mjs            # write apps/console/src/lib/mpp-offer.generated.json
 *   node scripts/gen-mpp-offer.mjs --check    # re-derive; exit 1 when the committed record drifted
 *
 * Inputs are committed bytes only:
 *   - data/mpp-offer/<date>/r601-probe.json      the R601 unauthenticated probe of every MPP service;
 *   - data/mpp-offer/<date>/directory.json       the dated `mpp.dev/api/services` snapshot it probed;
 *   - data/discovery-index/census-hosts-*.json   the board's census host list;
 *   - docs/state/census-payto-*.json             the census payTo snapshot (a second view of the same census).
 *
 * The class is per service and the offer record is per host, so a host with 42 services is one row
 * with 42 classed services. No network, and no number is typed here: the split, the host count and
 * the missed domains are all derived from the probe.
 *
 * Exit 0 wrote or agrees · 1 drifted · 2 unreadable input.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveMppOffer, validateMppOffer } from "./lib/mpp-offer.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EVIDENCE_DIR = join(ROOT, "data/mpp-offer");
const OUTPUT = join(ROOT, "apps/console/src/lib/mpp-offer.generated.json");
const CHECK = process.argv.includes("--check");

const fail = (message, code = 2) => {
  console.error(`gen-mpp-offer: ${message}`);
  process.exit(code);
};

function readJson(path, label) {
  if (!existsSync(path)) fail(`${label} is missing at ${relative(ROOT, path)}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const newest = (dir, pattern) => {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((name) => pattern.test(name)).sort();
  return files.length > 0 ? join(dir, files.at(-1)) : null;
};

const probePath = newest(join(EVIDENCE_DIR, "2026-12-18"), /^r601-probe\.json$/);
if (!probePath) fail("no dated R601 probe in data/mpp-offer/");
const directoryPath = join(dirname(probePath), "directory.json");
const hostsPath = newest(join(ROOT, "data/discovery-index"), /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/);
const paytoPath = newest(join(ROOT, "docs/state"), /^census-payto-\d{4}-\d{2}-\d{2}\.json$/);
if (!hostsPath) fail("no dated census host list in data/discovery-index");
if (!paytoPath) fail("no dated census payTo snapshot in docs/state");

const probe = readJson(probePath, "R601 probe");
const directory = readJson(directoryPath, "MPP directory snapshot");
const hosts = readJson(hostsPath, "census host list");
const payto = readJson(paytoPath, "census payTo snapshot");

const directoryIds = new Set((directory.services ?? []).map((service) => service.id));
const probeIds = new Set((probe.results ?? []).map((row) => row.id));
if (directoryIds.size !== probeIds.size || [...directoryIds].some((id) => !probeIds.has(id))) {
  fail(`the probe does not cover the directory snapshot: ${probeIds.size} probed, ${directoryIds.size} listed`);
}

const at = String(probe.probedAt ?? "").slice(0, 10);
const record = deriveMppOffer({
  probe,
  hostLists: [hosts.hosts ?? hosts, payto.rows ?? payto],
  at,
});
const problems = validateMppOffer(record);
if (problems.length > 0) {
  for (const problem of problems) console.error(`gen-mpp-offer: ${problem}`);
  fail(`derived record is invalid — ${problems.length} problem(s)`, 1);
}

const text = `${JSON.stringify(record, null, 2)}\n`;
if (CHECK) {
  if (!existsSync(OUTPUT)) fail("the record is missing — run `node scripts/gen-mpp-offer.mjs`", 1);
  if (readFileSync(OUTPUT, "utf8") !== text) {
    fail("mpp-offer.generated.json does not re-derive from the committed probe and census — re-run `node scripts/gen-mpp-offer.mjs` and review the diff", 1);
  }
  console.log(
    `gen-mpp-offer: ok — ${record.classes["mpp-only"]} mpp-only · ${record.classes.both} both · ${record.classes["x402-only"]} x402-only · ` +
      `${record.classes.unclassified} unclassified of ${record.total} services on ${record.hosts} hosts; ${record.census.missed.length} mpp-only hosts absent from the census`,
  );
  process.exit(0);
}

writeFileSync(OUTPUT, text);
console.log(
  `gen-mpp-offer: wrote ${record.classes["mpp-only"]} mpp-only · ${record.classes.both} both · ${record.classes["x402-only"]} x402-only · ` +
    `${record.classes.unclassified} unclassified of ${record.total} services on ${record.hosts} hosts → ${relative(ROOT, OUTPUT)}`,
);
