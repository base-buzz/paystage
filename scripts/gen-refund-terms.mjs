#!/usr/bin/env node
/**
 * Build the committed refund-term snapshot the 402board seller pages read (#1163).
 *
 *   node scripts/gen-refund-terms.mjs            # probe every host in directory.generated.json and write
 *   node scripts/gen-refund-terms.mjs --check    # validate the committed snapshot without the network
 *
 * For each host the probe does one read-only request to `https://<host>/.well-known/x402-refund`. A host
 * counts as `published` only when the response is a JSON document whose schema, ES256 signature, key set and
 * host/payee scope all verify through `@paystage/receipt-verify` — anything else is `not-published`, `invalid` or
 * `unreadable`. The board renders a published term; every other host reads exactly `not published`.
 *
 * The snapshot records `probes` per host and the counts sum to `probed`, so `--check` can reject a hand edit.
 * The verifier package must be built (`npm run build`) before this script runs.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readRefundPromise } from "./check-refund-convention.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_OUT = join(ROOT, "apps/console/src/lib/refund-terms.generated.json");
const DOCUMENT_PATH = "/.well-known/x402-refund";
const KEYS_PATH = "/.well-known/x402-refund-keys.json";
const SCHEMA = "paystage.refund-terms.v1";

export function directoryHosts(root = ROOT) {
  const directory = JSON.parse(readFileSync(join(root, "apps/console/src/lib/directory.generated.json"), "utf8"));
  return [...new Set(directory.rows.map((row) => row.host))].sort();
}

/** A compact, renderable term derived from the verified payload; the signature fields stay in the original document. */
export function termFromVerified(host, result) {
  const promise = result.promise;
  return {
    host,
    documentUrl: result.documentUrl,
    checkedAt: result.checkedAt,
    digest: result.digest,
    keySource: result.keySource,
    promiseId: promise.promise_id,
    issuedAt: promise.issued_at,
    validUntil: promise.valid_until ?? null,
    hosts: promise.hosts,
    payees: promise.payees,
    networks: promise.networks,
    assets: promise.assets,
    seller: promise.seller,
    terms: promise.terms,
    obligations: promise.obligations,
  };
}

/** Pure summary over probe results, so the tests can drive every branch without a socket. */
export function summarizeProbe(hosts, results, generatedAt) {
  const probes = {};
  const terms = {};
  const counts = { published: 0, notPublished: 0, invalid: 0, unreadable: 0 };
  for (const host of hosts) {
    const result = results.get(host);
    if (!result) {
      probes[host] = { status: "unreadable", reason: "probe did not return a result" };
      counts.unreadable += 1;
      continue;
    }
    if (result.status === "valid") {
      probes[host] = { status: "valid" };
      terms[host] = termFromVerified(host, result);
      counts.published += 1;
    } else if (result.status === "not-published") {
      probes[host] = { status: "not-published", reason: result.reason };
      counts.notPublished += 1;
    } else if (result.status === "invalid") {
      probes[host] = { status: "invalid", reason: result.reason };
      counts.invalid += 1;
    } else {
      probes[host] = { status: "unreadable", reason: result.reason };
      counts.unreadable += 1;
    }
  }
  return {
    schema: SCHEMA,
    documentPath: DOCUMENT_PATH,
    keysPath: KEYS_PATH,
    generatedAt,
    source: "scripts/gen-refund-terms.mjs",
    method:
      `Read-only HTTPS GET to ${DOCUMENT_PATH} on each host in directory.generated.json, one request per host, ` +
      `bounded timeout 8s, redirects not followed. A host counts as published only when the response is JSON and ` +
      `schema, ES256 signature against ${KEYS_PATH} on the same host and host scope all verify. ` +
      `No funds are held; a published term is an unsecured seller promise, not backing.`,
    population: hosts.length,
    probed: Object.keys(probes).length,
    ...counts,
    probes,
    terms,
  };
}

/** No-network guard for the committed snapshot. Returns a problem sentence or null. */
export function checkSnapshot(snapshot, hosts) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return "snapshot is not an object";
  if (snapshot.schema !== SCHEMA) return `schema is ${JSON.stringify(snapshot.schema)}, expected ${JSON.stringify(SCHEMA)}`;
  if (snapshot.documentPath !== DOCUMENT_PATH) return `documentPath is ${JSON.stringify(snapshot.documentPath)}`;
  if (snapshot.keysPath !== KEYS_PATH) return `keysPath is ${JSON.stringify(snapshot.keysPath)}`;
  if (typeof snapshot.generatedAt !== "string" || Number.isNaN(Date.parse(snapshot.generatedAt))) {
    return "generatedAt is not a parseable timestamp";
  }
  if (typeof snapshot.method !== "string" || snapshot.method.trim() === "") return "method is empty";
  if (snapshot.source !== "scripts/gen-refund-terms.mjs") return `source is ${JSON.stringify(snapshot.source)}`;
  if (!snapshot.probes || typeof snapshot.probes !== "object" || Array.isArray(snapshot.probes)) return "probes is not an object";
  if (!snapshot.terms || typeof snapshot.terms !== "object" || Array.isArray(snapshot.terms)) return "terms is not an object";
  const probeHosts = Object.keys(snapshot.probes);
  if (snapshot.population !== hosts.length) return `population is ${snapshot.population}, directory has ${hosts.length} hosts`;
  if (snapshot.probed !== probeHosts.length) return `probed is ${snapshot.probed} but probes has ${probeHosts.length} entries`;
  for (const host of hosts) {
    if (!(host in snapshot.probes)) return `host ${host} is missing from probes`;
  }
  for (const host of probeHosts) {
    if (!hosts.includes(host)) return `probes names ${host}, which is not in the directory`;
  }
  const counts = { published: 0, notPublished: 0, invalid: 0, unreadable: 0 };
  for (const [host, probe] of Object.entries(snapshot.probes)) {
    if (!probe || typeof probe !== "object") return `probe for ${host} is not an object`;
    const status = probe.status;
    if (status === "valid") counts.published += 1;
    else if (status === "not-published") counts.notPublished += 1;
    else if (status === "invalid") counts.invalid += 1;
    else if (status === "unreadable") counts.unreadable += 1;
    else return `probe for ${host} has unknown status ${JSON.stringify(status)}`;
    if (status === "valid" && !(host in snapshot.terms)) return `probe for ${host} is valid but terms has no entry`;
    if (status !== "valid" && host in snapshot.terms) return `probe for ${host} is ${status} but terms has an entry`;
  }
  for (const key of Object.keys(counts)) {
    if (snapshot[key] !== counts[key]) return `${key} is ${snapshot[key]} but probes count ${counts[key]}`;
  }
  for (const [host, term] of Object.entries(snapshot.terms)) {
    if (!(host in snapshot.probes)) return `term for ${host} has no probe entry`;
    if (snapshot.probes[host]?.status !== "valid") {
      return `term for ${host} exists but its probe status is ${JSON.stringify(snapshot.probes[host]?.status)}`;
    }
    if (!term || typeof term !== "object") return `term for ${host} is not an object`;
    if (term.host !== host) return `term key ${host} carries host ${JSON.stringify(term.host)}`;
    if (typeof term.digest !== "string" || !/^[0-9a-f]{64}$/.test(term.digest)) return `term for ${host} has no sha256 digest`;
    if (typeof term.documentUrl !== "string" || !term.documentUrl.startsWith("https://")) return `term for ${host} has no https documentUrl`;
    if (typeof term.promiseId !== "string" || term.promiseId === "") return `term for ${host} has no promiseId`;
    if (!term.terms || typeof term.terms !== "object") return `term for ${host} has no terms`;
    if (!term.obligations || typeof term.obligations !== "object") return `term for ${host} has no obligations`;
  }
  return null;
}

async function probeHost(host, now) {
  try {
    return await readRefundPromise({
      documentUrl: `https://${host}${DOCUMENT_PATH}`,
      expectedHost: host,
      now,
      timeoutMs: 8_000,
    });
  } catch (error) {
    return {
      status: "unreadable",
      documentUrl: `https://${host}${DOCUMENT_PATH}`,
      checkedAt: now.toISOString(),
      reason: `probe crashed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function probeAll(hosts, now, concurrency = 8) {
  const results = new Map();
  let next = 0;
  async function worker() {
    while (next < hosts.length) {
      const host = hosts[next++];
      results.set(host, await probeHost(host, now));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, hosts.length) }, () => worker()));
  return results;
}

async function main() {
  const argv = process.argv.slice(2);
  const outIndex = argv.indexOf("--out");
  const out = outIndex > -1 ? resolve(argv[outIndex + 1]) : DEFAULT_OUT;
  const nowIndex = argv.indexOf("--now");
  const now = nowIndex > -1 ? new Date(argv[nowIndex + 1]) : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error("gen-refund-terms: --now is not a parseable timestamp");
    process.exit(2);
  }
  const hosts = directoryHosts();
  if (argv.includes("--check")) {
    if (!existsSync(out)) {
      console.error(`gen-refund-terms: snapshot not found at ${out}`);
      process.exit(2);
    }
    let snapshot;
    try {
      snapshot = JSON.parse(readFileSync(out, "utf8"));
    } catch (error) {
      console.error(`gen-refund-terms: snapshot is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    }
    const problem = checkSnapshot(snapshot, hosts);
    if (problem !== null) {
      console.error(`gen-refund-terms: FAIL — ${problem}`);
      process.exit(1);
    }
    console.log(
      `gen-refund-terms: ok — ${snapshot.probed}/${hosts.length} hosts probed, ${snapshot.published} published, ` +
        `${snapshot.notPublished} not published, ${snapshot.invalid} invalid, ${snapshot.unreadable} unreadable`,
    );
    process.exit(0);
  }
  const results = await probeAll(hosts, now);
  const snapshot = summarizeProbe(hosts, results, now.toISOString());
  writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(
    `gen-refund-terms: wrote ${out} — ${snapshot.probed}/${hosts.length} probed, ${snapshot.published} published, ` +
      `${snapshot.notPublished} not published, ${snapshot.invalid} invalid, ${snapshot.unreadable} unreadable`,
  );
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) await main();
