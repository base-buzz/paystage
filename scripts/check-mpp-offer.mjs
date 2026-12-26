#!/usr/bin/env node
/**
 * #1623 — the MPP offer record must still match its probe, its census and the live directory.
 *
 *   node scripts/check-mpp-offer.mjs                  # re-read mpp.dev/api/services + the census, then validate
 *   node scripts/check-mpp-offer.mjs --offline        # the committed probe and census only (no socket)
 *   node scripts/check-mpp-offer.mjs --mpp FILE        # a saved directory response instead of the network
 *
 * Fails when:
 *   1. `mpp-offer.generated.json` does not re-derive from the committed probe and census host lists
 *      (a class count, a host row or the split moved);
 *   2. the 54/15/1/73 split disagrees with the record's own per-host rows;
 *   3. the census no longer misses exactly the recorded mpp-only hosts (a domain was added to or
 *      removed from the census, so the record must be re-dated);
 *   4. the directory no longer lists a probed service, or lists it at a different host (a service
 *      that moved is a class reported at the wrong host);
 *   5. the directory response itself is unreadable.
 *
 * A service **added** to the directory is reported, not failed: the class is per service from a
 * dated probe, and a new unprobed service changes no probed service's class. The split always
 * names its population ("of 143 services"), so it is not read as a whole-directory figure. A
 * service that was **removed** or **moved** host does fail, because the record then names a
 * class at a host the directory no longer has. Re-run the probe and `gen-mpp-offer` to re-date.
 *
 * Exit 0 pass · 1 a violation · 2 unreadable input or a failed live fetch.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MPP_OFFER_SCHEMA,
  MPP_OFFER_CLASSES,
  censusHostSet,
  classCounts,
  missedDomains,
  validateMppOffer,
} from "./lib/mpp-offer.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "apps/console/src/lib/mpp-offer.generated.json");
const PROBE = join(ROOT, "data/mpp-offer/2026-12-18/r601-probe.json");
const DIRECTORY_SNAPSHOT = join(ROOT, "data/mpp-offer/2026-12-18/directory.json");
const DISCOVERY_DIR = join(ROOT, "data/discovery-index");
const STATE_DIR = join(ROOT, "docs/state");
const DIRECTORY_URL = "https://mpp.dev/api/services";
const USER_AGENT = "paystage-mpp-offer-check/1 (+https://paystage.xyz)";

const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
const arg = (name) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};

const fail = (message) => {
  console.error(`check-mpp-offer: ${message}`);
  process.exit(message.startsWith("unreadable") ? 2 : 1);
};

function readJson(path, label) {
  if (!existsSync(path)) fail(`unreadable: ${label} is missing at ${relative(ROOT, path)}`);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`unreadable: ${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const newest = (dir, pattern) => {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((name) => pattern.test(name)).sort();
  return files.length > 0 ? join(dir, files.at(-1)) : null;
};

const record = readJson(RECORD, "the MPP offer record");
const probe = readJson(PROBE, "the R601 probe");
const hostsPath = newest(DISCOVERY_DIR, /^census-hosts-\d{4}-\d{2}-\d{2}\.json$/);
const paytoPath = newest(STATE_DIR, /^census-payto-\d{4}-\d{2}-\d{2}\.json$/);
if (!hostsPath) fail("unreadable: no dated census host list in data/discovery-index");
if (!paytoPath) fail("unreadable: no dated census payTo snapshot in docs/state");
const censusHosts = censusHostSet([
  readJson(hostsPath, "the census host list").hosts ?? [],
  readJson(paytoPath, "the census payTo snapshot").rows ?? [],
]);

const problems = [];
const problem = (message) => problems.push(message);

// 1. The record is internally valid and its counts are the probe's.
for (const entry of validateMppOffer(record)) problem(entry);
if (record.schema !== MPP_OFFER_SCHEMA) problem(`the record schema is ${String(record.schema)}, expected ${MPP_OFFER_SCHEMA}`);
const rederived = classCounts(probe.results);
for (const name of MPP_OFFER_CLASSES) {
  if (rederived[name] !== record.classes?.[name]) {
    problem(`classes.${name} is ${String(record.classes?.[name])} but the probe re-derives ${rederived[name]}`);
  }
}
if (record.total !== probe.results.length) problem(`total ${String(record.total)} != the probe's ${probe.results.length} services`);

// 2. The per-host rows must add up to the service split.
const hostSums = Object.fromEntries(MPP_OFFER_CLASSES.map((name) => [name, 0]));
for (const row of record.host_rows ?? []) {
  for (const name of MPP_OFFER_CLASSES) hostSums[name] += row.classes?.[name] ?? 0;
}
for (const name of MPP_OFFER_CLASSES) {
  if (hostSums[name] !== rederived[name]) {
    problem(`the host rows sum to ${hostSums[name]} ${name}, the probe says ${rederived[name]}`);
  }
}

// 3. Exactly the recorded mpp-only hosts are still outside the census.
const missed = missedDomains(probe.results, censusHosts);
const recorded = [...(record.census?.missed ?? [])].sort();
if (missed.join(",") !== recorded.join(",")) {
  const added = missed.filter((host) => !recorded.includes(host));
  const gone = recorded.filter((host) => !missed.includes(host));
  problem(
    `the census no longer misses the recorded set: now ${missed.length} (${missed.join(", ")}), recorded ${recorded.length} ` +
      `(${recorded.join(", ")})${added.length ? `; newly absent: ${added.join(", ")}` : ""}${gone.length ? `; now in the census: ${gone.join(", ")}` : ""}`,
  );
}

// 4. The live directory still lists every probed service at the host the class was reported for.
if (!has("offline") || arg("mpp")) {
  let directory;
  const file = arg("mpp");
  if (file) {
    directory = readJson(resolve(file), "the saved MPP directory response");
  } else {
    try {
      const response = await fetch(DIRECTORY_URL, { headers: { "user-agent": USER_AGENT, accept: "application/json" } });
      if (!response.ok) fail(`unreadable: ${DIRECTORY_URL} answered ${response.status}`);
      directory = await response.json();
    } catch (error) {
      fail(`unreadable: fetching ${DIRECTORY_URL} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const services = Array.isArray(directory?.services) ? directory.services : null;
  if (!services) fail("unreadable: the directory response has no services[]");
  const live = new Map(services.map((service) => [service.id, service]));
  const hostOf = (service) => {
    const raw = service?.serviceUrl || service?.url || "";
    try {
      return new URL(raw).hostname.toLowerCase();
    } catch {
      return "";
    }
  };
  for (const row of probe.results) {
    const service = live.get(row.id);
    if (!service) {
      problem(`the directory no longer lists ${row.id} (probed at ${row.host})`);
      continue;
    }
    const host = hostOf(service);
    if (host !== String(row.host).toLowerCase()) {
      problem(`${row.id} is listed at ${host || "no host"}, the probe classed it at ${row.host}`);
    }
  }
  const probedIds = new Set(probe.results.map((row) => row.id));
  const added = services.map((service) => service.id).filter((id) => !probedIds.has(id)).sort();
  if (added.length > 0) {
    console.log(
      `check-mpp-offer: note — ${added.length} service(s) added to the directory since the ${record.at} probe (${added.join(", ")}); ` +
        "they carry no class and are not counted in the split, which names its 143-service population",
    );
  }
  const snapshot = readJson(DIRECTORY_SNAPSHOT, "the dated directory snapshot");
  const snapshotIds = new Set((snapshot.services ?? []).map((service) => service.id));
  if (snapshotIds.size !== probedIds.size) problem(`the dated snapshot lists ${snapshotIds.size} services, the probe covers ${probedIds.size}`);
}

if (problems.length > 0) {
  for (const entry of problems) console.error(`  FAIL ${entry}`);
  console.error(`check-mpp-offer: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(
  `check-mpp-offer: ok — ${rederived["mpp-only"]} mpp-only · ${rederived.both} both · ${rederived["x402-only"]} x402-only · ` +
    `${rederived.unclassified} unclassified of ${probe.results.length} services on ${record.hosts} hosts; ` +
    `${missed.length} mpp-only hosts absent from the ${censusHosts.size}-host census` +
    (has("offline") && !arg("mpp") ? " (offline: the live directory was not re-read)" : ""),
);
