#!/usr/bin/env node
/**
 * Probe the three discovery files for every seller on 402board's seller list (#1165, from R345).
 *
 *   node scripts/probe-seller-discovery.mjs
 *   node scripts/probe-seller-discovery.mjs --out apps/console/src/lib/seller-discovery.generated.json
 *
 * Input population: the hosts in `apps/console/src/lib/directory.generated.json` — the same 30 probed sellers the
 * 402board `/sellers` page renders. Output: one entry per host, one entry per file, with published, numericPrice,
 * payee and the non-token payee addresses. No combined score is stored.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DISCOVERY_FILES,
  factsForResponse,
  tokenContractList,
} from "./lib/seller-discovery.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIRECTORY = join(ROOT, "apps/console/src/lib/directory.generated.json");
const DEFAULT_OUT = join(ROOT, "apps/console/src/lib/seller-discovery.generated.json");
const USER_AGENT = "402board-probe/1 (+https://402board.com/method)";
const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_CONCURRENCY = 6;

function arg(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

async function fetchFile(host, file, timeoutMs) {
  try {
    const res = await fetch(`https://${host}${file.path}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "*/*", "user-agent": USER_AGENT },
      cache: "no-store",
    });
    const text = await res.text();
    return { status: res.status, contentType: res.headers.get("content-type") ?? "", text };
  } catch {
    return { status: 0, contentType: "", text: "" };
  }
}

async function probeHost(host, timeoutMs) {
  const responses = await Promise.all(DISCOVERY_FILES.map((file) => fetchFile(host, file, timeoutMs)));
  const facts = {};
  for (let i = 0; i < DISCOVERY_FILES.length; i += 1) {
    facts[DISCOVERY_FILES[i].id] = factsForResponse(DISCOVERY_FILES[i].id, responses[i]);
  }
  return facts;
}

async function pool(items, concurrency, worker) {
  const out = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (true) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      out[index] = await worker(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return out;
}

async function main() {
  const outPath = resolve(arg("--out", DEFAULT_OUT));
  const timeoutMs = Number(arg("--timeout", String(DEFAULT_TIMEOUT_MS)));
  const concurrency = Math.max(1, Number(arg("--concurrency", String(DEFAULT_CONCURRENCY))) || DEFAULT_CONCURRENCY);
  const directory = JSON.parse(readFileSync(DIRECTORY, "utf8"));
  const hosts = [...new Set(directory.rows.map((row) => row.host))].sort();
  if (hosts.length === 0) {
    console.error("probe-seller-discovery: the directory snapshot has no hosts");
    process.exit(2);
  }

  const measuredAt = new Date().toISOString();
  const results = await pool(hosts, concurrency, (host) => probeHost(host, timeoutMs));
  const hostRecords = Object.fromEntries(hosts.map((host, index) => [host, results[index]]));

  const snapshot = {
    schema: "paystage-seller-discovery/v1",
    measuredOn: measuredAt.slice(0, 10),
    measuredAt,
    population: `the ${hosts.length} hosts in apps/console/src/lib/directory.generated.json (the sellers on 402board /sellers)`,
    method:
      "one GET per file per host, 8 s timeout, redirects followed; published = 200 and structurally the file (not HTML); " +
      "numeric price = a positive numeric value beside a price-ish key or a positive $ figure; " +
      "payee = a 0x address in a payee-ish field that is not a known token contract",
    files: DISCOVERY_FILES,
    tokenContractsExcluded: tokenContractList(),
    hosts: hostRecords,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`);

  const summary = DISCOVERY_FILES.map((file) => {
    const rows = Object.values(hostRecords).map((host) => host[file.id]);
    return `${file.label}: published ${rows.filter((row) => row.published).length}/${hosts.length}, ` +
      `price ${rows.filter((row) => row.numericPrice).length}, payee ${rows.filter((row) => row.payee).length}`;
  });
  console.log(`probe-seller-discovery: ${hosts.length} host(s), ${measuredAt.slice(0, 10)}`);
  for (const line of summary) console.log(`  ${line}`);
  console.log(`  wrote ${outPath.replace(`${ROOT}/`, "")}`);
}

main().catch((error) => {
  console.error(`probe-seller-discovery: ${error.message}`);
  process.exit(2);
});
