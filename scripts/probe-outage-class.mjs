#!/usr/bin/env node
/**
 * #1627 — re-probe the `outage` class and keep it apart from dead.
 *
 *   node scripts/probe-outage-class.mjs            # probe the committed class, print the counts, write nothing
 *   node scripts/probe-outage-class.mjs --write    # probe and append a dated re-probe to the committed record
 *   node scripts/probe-outage-class.mjs --check    # offline: re-derive every count from the committed record
 *
 * Per host it asks for: the root, the three discovery files, and every resource the discovery file
 * lists (or the paid route the record names when the file lists none). A paid route answering 5xx
 * with a serving root/discovery keeps the host an outage; a 402 clears it (live again); a host whose
 * root and discovery both answer 404 is dead. The probe never writes a live flag from the
 * observatory's lastCheck, and it never calls a 5xx host dead.
 *
 * Exit 0 probed / in step · 1 the committed record disagrees with itself · 2 an input is unreadable.
 * A network probe is not a gate: --check is the offline half CI runs.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DISCOVERY_FILES,
  OUTAGE_CLASS_SCHEMA,
  assertOutageClassRecord,
  classifyOutageRecord,
  latestReprobe,
  outageSentence,
  summarizeOutageClass,
} from "./lib/outage-class.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RECORD = join(ROOT, "data/host-liveness/outage-themonexus-2026-12-18.json");
const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const WRITE = args.includes("--write");
const TIMEOUT_MS = 20_000;
const USER_AGENT = "PayStage outage re-probe (+https://paystage.xyz/method)";

const fail = (code, message) => {
  console.error(`outage-class: ${message}`);
  process.exit(code);
};

if (!existsSync(RECORD)) fail(2, `no committed record at ${RECORD}`);
let record;
try {
  record = JSON.parse(readFileSync(RECORD, "utf8"));
} catch (error) {
  fail(2, `the committed record is not readable JSON — ${error instanceof Error ? error.message : String(error)}`);
}
if (record?.schema !== OUTAGE_CLASS_SCHEMA) fail(2, `the committed record schema is ${JSON.stringify(record?.schema)}`);

let summary;
try {
  summary = assertOutageClassRecord(record);
} catch (error) {
  fail(1, `the committed record does not re-derive — ${error instanceof Error ? error.message : String(error)}`);
}
const rows = classifyOutageRecord(record);

if (CHECK) {
  console.log(
    `outage-class: in step — ${summary.hosts} host(s): ${summary.outage} outage, ${summary.dead} dead, ${summary.unknown} unknown; ` +
      `${summary.originCount} origin, ${summary.payeeCount} payee; re-probe ${summary.cleared} cleared, ${summary.stillOutage} still outage`,
  );
  console.log(`outage-class: ${outageSentence(record, rows)}`);
  process.exit(0);
}

/** One request. Never throws: a transport failure is a recorded null status. */
async function get(url) {
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json, */*", "user-agent": USER_AGENT },
      cache: "no-store",
    });
    await response.text().catch(() => "");
    return Number.isInteger(response.status) ? response.status : null;
  } catch {
    return null;
  }
}

async function discoveryResources(host) {
  try {
    const response = await fetch(`https://${host}/.well-known/x402`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      cache: "no-store",
    });
    const body = await response.json();
    const list = Array.isArray(body?.resources) ? body.resources : [];
    return list.map((item) => (typeof item === "string" ? item : item?.url)).filter((url) => typeof url === "string" && url !== "");
  } catch {
    return [];
  }
}

const results = {};
for (const row of record.hosts) {
  const host = row.host;
  const rootStatus = await get(`https://${host}/`);
  const discovery = {};
  for (const file of DISCOVERY_FILES) discovery[file] = await get(`https://${host}${file}`);
  const resources = await discoveryResources(host);
  const urls = resources.length > 0 ? resources : row.paidRoute?.url ? [row.paidRoute.url] : [];
  const paidStatuses = [];
  for (const url of urls) paidStatuses.push(await get(url));
  const paidRouteStatus = paidStatuses.find((status) => status === 402) ?? paidStatuses.find((status) => status >= 500) ?? paidStatuses[0] ?? null;
  results[host] = {
    paidRouteStatus,
    paidRouteStatuses: paidStatuses,
    rootStatus,
    discoveryStatus: discovery["/.well-known/x402"] ?? null,
    discovery,
    resourcesProbed: urls.length,
  };
  console.log(
    `${host}: root ${rootStatus ?? "no answer"} · discovery ${discovery["/.well-known/x402"] ?? "no answer"} · ` +
      `paid ${paidStatuses.length === 0 ? "not probed" : paidStatuses.join(",")}`,
  );
}

const at = new Date().toISOString();
const measuredOn = at.slice(0, 10);
const folded = record.hosts.map((row) => ({ ...row, reprobe: { at, ...results[row.host] } }));
const probed = summarizeOutageClass(folded);
console.log(
  `outage-class: probed ${probed.hosts} host(s) at ${at} — ${probed.cleared} cleared (402), ` +
    `${probed.stillOutage} still outage (5xx), ${probed.reprobeCounts.dead} dead; never called dead for a 5xx`,
);

if (WRITE) {
  const reprobes = Array.isArray(record.reprobes) ? record.reprobes.filter((entry) => String(entry.at ?? "").slice(0, 10) !== measuredOn) : [];
  reprobes.push({ at, measuredOn, method: "scripts/probe-outage-class.mjs", results });
  reprobes.sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? "")));
  writeFileSync(RECORD, `${JSON.stringify({ ...record, reprobes }, null, 2)}\n`);
  console.log(`outage-class: wrote the ${measuredOn} re-probe to ${RECORD} (latest ${latestReprobe({ reprobes })?.at ?? "none"})`);
}
