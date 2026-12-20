#!/usr/bin/env node
/**
 * The host-liveness atlas probe: probe a host's root, its `/.well-known/x402` discovery file, and
 * the resources that file lists (#1379).
 *
 *   node scripts/atlas-probe.mjs --input data/host-liveness/2026-12-16.json --out data/host-liveness/2026-12-17.json
 *   node scripts/atlas-probe.mjs --hosts api.cleave.fi,detect.halowerk.com --sample 50 --out /tmp/hosts.json
 *   node scripts/atlas-probe.mjs --hosts no-manifest.example --known-routes routes.json --out tmp/x.json
 *
 * Input hosts come from `--hosts` (comma-separated) or `--input` (a host-liveness snapshot with a
 * `hosts[]` array, the root-dead recovery snapshot with a `discovery[]` array, a capture with a
 * `rows[]` or `results[]` array, a JSON list of hosts, or JSONL rows carrying `host` or `origin`).
 * The root and discovery file are fetched with GET, redirects followed; the discovery file's
 * resources are resolved against the origin and a deterministic every-nth sample (default 400 of
 * the unique URLs, sorted) is fetched with GET. No payment is made.
 *
 * Each probed resource that answers 402 also carries its atlas 402 record: the challenge's valid
 * `payTo` addresses, or the `payTo: zero` label when the challenge names the zero address. The host
 * row carries the folded host-level payee record (one payee, its sample count, and the `multiPayee`
 * flag only when a second distinct payTo is seen on a second sampled route) from
 * `scripts/lib/atlas-402-record.mjs`.
 *
 * The snapshot it writes is the input to `scripts/gen-host-liveness.mjs`, and the classifier is
 * `scripts/lib/host-state.mjs` — the probe does not decide what "live" means.
 *
 * Exit 0 wrote the snapshot · 1 no hosts · 2 unreadable input or bad arguments.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  DISCOVERY_PATH,
  HOST_LIVENESS_SCHEMA,
  ROOT_PATH,
  buildHostLiveness,
  discoveryUrl,
  extractManifestResources,
  normalizeHost,
  rootUrl,
} from "./lib/host-state.mjs";
import { aggregateHostPayee, recordRoute402 } from "./lib/atlas-402-record.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_UA = "PayStage host-liveness probe (+https://402board.com/method)";

function hostOf(value) {
  if (typeof value === "string") return normalizeHost(value);
  if (value && typeof value === "object") {
    for (const field of ["host", "origin", "url", "name"]) {
      if (typeof value[field] === "string" && value[field].trim() !== "") {
        try {
          const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(value[field]) ? new URL(value[field]) : null;
          return normalizeHost(candidate ? candidate.host : value[field]);
        } catch {
          return normalizeHost(value[field]);
        }
      }
    }
  }
  return "";
}

/** Read a host list from any of the committed snapshot shapes, a plain array, or JSONL. */
export function parseHostList(input) {
  const texts = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? [input]
      : [JSON.stringify(input)];
  const text = texts.join("\n").trim();
  if (text === "") return [];
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  let items = [];
  if (parsed !== null) {
    if (Array.isArray(parsed)) items = parsed;
    else if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.hosts)) items = parsed.hosts;
      else if (Array.isArray(parsed.discovery)) items = parsed.discovery;
      else if (Array.isArray(parsed.rows)) items = parsed.rows;
      else if (Array.isArray(parsed.results)) items = parsed.results;
      else if (typeof parsed.host === "string") items = [parsed];
    }
  } else {
    for (const line of text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "") continue;
      try {
        items.push(JSON.parse(trimmed));
      } catch {
        items.push(trimmed);
      }
    }
  }
  const hosts = [];
  const seen = new Set();
  for (const item of items) {
    const host = hostOf(item);
    if (host === "" || seen.has(host)) continue;
    seen.add(host);
    hosts.push(host);
  }
  return hosts.sort((a, b) => a.localeCompare(b));
}

function errorName(error) {
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return "timeout";
  return String(error?.message ?? error).slice(0, 120);
}

async function fetchGet(url, { fetchImpl = fetch, timeoutMs = 10_000, userAgent = DEFAULT_UA } = {}) {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      headers: { accept: "application/json, */*", "user-agent": userAgent },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    const body = await response.text().catch(() => "");
    return { status: response.status, body, headers: response.headers ?? null, error: null };
  } catch (error) {
    return { status: null, body: "", headers: null, error: errorName(error) };
  }
}

function parseDiscoveryBody(body) {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Probe one host's root and discovery file. Returns the listed resources; it does not probe them yet.
 *
 * `knownRoutes` (a Map of host → URL[], #1751) is a route already known from another capture. It is
 * only used when the discovery file lists nothing, so a seller with no manifest can still be probed
 * at a route somebody recorded: without it a manifestless host has no resource to call and the
 * manifestless count can only ever be zero.
 */
export async function probeHost(host, options = {}) {
  const clean = normalizeHost(host);
  const root = rootUrl(clean);
  const discovery = discoveryUrl(clean);
  const rootResult = await fetchGet(root, options);
  const discoveryResult = await fetchGet(discovery, options);
  let resources = [];
  let routeSource = null;
  if (discoveryResult.status === 200) {
    const manifest = parseDiscoveryBody(discoveryResult.body);
    if (manifest) resources = extractManifestResources(manifest, clean);
    if (resources.length > 0) routeSource = "manifest";
  }
  if (resources.length === 0) {
    const known = options.knownRoutes?.get?.(clean) ?? [];
    if (known.length > 0) {
      resources = known.map((entry) =>
        typeof entry === "string" ? { url: entry } : { url: entry.url, method: entry.method ?? null },
      );
      routeSource = "known-route";
    }
  }
  return {
    host: clean,
    rootUrl: root,
    discoveryUrl: discovery,
    rootStatus: rootResult.status,
    rootError: rootResult.error,
    rootHeaders: rootResult.headers ?? null,
    discoveryStatus: discoveryResult.status,
    discoveryError: discoveryResult.error,
    resourcesTotal: resources.length,
    routeSource,
    resources: resources.map((resource) => ({ url: resource.url, method: resource.method ?? null, status: null, error: null })),
  };
}

/** Deterministic every-nth sample of the unique resources sorted by URL, the shape R459 used. */
export function sampleResources(entries, sampleSize) {
  const list = Array.isArray(entries) ? entries : [];
  if (list.length === 0) return [];
  if (!Number.isInteger(sampleSize) || sampleSize <= 0 || sampleSize >= list.length) return list.map((entry) => ({ ...entry }));
  const step = list.length / sampleSize;
  const picked = [];
  for (let i = 0; i < sampleSize; i += 1) {
    const entry = list[Math.floor(i * step)];
    if (entry) picked.push({ ...entry });
  }
  return picked;
}

async function runPool(items, concurrency, worker) {
  const limit = Math.max(1, Number.isInteger(concurrency) && concurrency > 0 ? concurrency : 16);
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
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return out;
}

/** Probe a list of hosts and return the committed snapshot shape. */
export async function probeSnapshot(hosts, options = {}) {
  const cleanHosts = [...new Set((Array.isArray(hosts) ? hosts : []).map(normalizeHost).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const perHost = await runPool(cleanHosts, options.concurrency ?? 16, (host) => probeHost(host, options));
  const unique = new Map();
  for (const row of perHost) {
    for (const resource of row.resources) {
      if (!unique.has(resource.url)) unique.set(resource.url, { url: resource.url, host: row.host, method: resource.method });
    }
  }
  const allResources = [...unique.values()].sort((a, b) => a.url.localeCompare(b.url));
  const sample = sampleResources(allResources, options.sample ?? 400);
  const probed = await runPool(sample, options.concurrency ?? 16, async (entry) => {
    const result = await fetchGet(entry.url, options);
    const record = recordRoute402({
      url: entry.url,
      method: entry.method ?? null,
      status: result.status,
      headers: result.headers,
      body: result.body,
    });
    return { ...entry, ...record, error: result.error };
  });
  const probedByHost = new Map();
  for (const result of probed) {
    const list = probedByHost.get(result.host) ?? [];
    list.push({
      url: result.url,
      status: result.status,
      error: result.error,
      ...(result.status === 402
        ? {
            payTo: result.payTo,
            payees: result.payees,
            payToLabel: result.payToLabel,
            zeroPayTo: result.zeroPayTo,
            challengeVersion: result.challengeVersion,
            challengeSource: result.challengeSource,
            /** #1751: a 402 with no challenge is a wall, and the header error names a disabled deployment. */
            paymentChallenge: result.paymentChallenge,
            ...(result.xVercelError ? { xVercelError: result.xVercelError } : {}),
          }
        : {}),
    });
    probedByHost.set(result.host, list);
  }
  const snapshotHosts = perHost.map((row) => {
    const resources = (probedByHost.get(row.host) ?? []).slice().sort((a, b) => a.url.localeCompare(b.url));
    const payeeRecord = aggregateHostPayee(resources);
    return {
      host: row.host,
      rootStatus: row.rootStatus,
      discoveryStatus: row.discoveryStatus,
      resourcesTotal: row.resourcesTotal,
      resourcesProbed: resources.length,
      ...(row.routeSource ? { routeSource: row.routeSource } : {}),
      resources,
      ...payeeRecord,
    };
  });
  const at = new Date().toISOString();
  const probeDate = at.slice(0, 10);
  const snapshot = {
    schema: HOST_LIVENESS_SCHEMA,
    at,
    probeDate,
    rootPath: ROOT_PATH,
    discoveryPath: DISCOVERY_PATH,
    method:
      `GET; root https://<host>/, discovery file https://<host>/.well-known/x402, then a deterministic ` +
      `${sample.length}/${allResources.length} sample of the listed resource URLs; ${options.timeoutMs ?? 10_000} ms timeout; no payment was made. ` +
      "A 402's payTo is recorded per route; the zero address is labelled payTo: zero and is never a payee; a host's payee is recorded once with its sample count and multiPayee flips only on a second distinct payTo across routes.",
    sources: {
      generatedBy: "scripts/atlas-probe.mjs",
      probe: "root + discovery file + listed resources",
    },
    summary: {},
    hosts: snapshotHosts,
  };
  const view = buildHostLiveness(snapshot);
  const discoveryStatus = {};
  for (const row of snapshotHosts) {
    const key = row.discoveryStatus === null ? "null" : String(row.discoveryStatus);
    discoveryStatus[key] = (discoveryStatus[key] ?? 0) + 1;
  }
  snapshot.summary = {
    hosts: snapshotHosts.length,
    root404: snapshotHosts.filter((row) => row.rootStatus === 404).length,
    discoveryStatus,
    manifestsWithResources: snapshotHosts.filter((row) => row.resourcesTotal > 0).length,
    resourcesListed: snapshotHosts.reduce((n, row) => n + row.resourcesTotal, 0),
    resourcesProbed: snapshotHosts.reduce((n, row) => n + row.resourcesProbed, 0),
    hostsInSample: snapshotHosts.filter((row) => row.resourcesProbed > 0).length,
    hostsWithPayee: snapshotHosts.filter((row) => row.payee !== null).length,
    multiPayeeHosts: snapshotHosts.filter((row) => row.multiPayee).length,
    zeroPayToRoutes: snapshotHosts.reduce((n, row) => n + row.zeroPayToRoutes, 0),
    states: view.summary.counts,
  };
  return snapshot;
}

function readArg(argv, name) {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : undefined;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(`usage: node scripts/atlas-probe.mjs [--hosts host1,host2] [--input file] [--out file]
       [--sample 400] [--concurrency 16] [--timeout-ms 10000] [--known-routes file]

Probes root https://<host>/, discovery https://<host>/.well-known/x402, and a deterministic
sample of the listed resources with GET. When a host's discovery file lists nothing, a route
from --known-routes (JSON: [{host, url}] or a map) is probed instead, so a seller without a
manifest is still reachable. Writes a paystage-host-liveness-probe/v1 snapshot.
A 402 records whether it carried a payment challenge; one with none is a wall, never a seller.
Exit 0 wrote · 1 no hosts · 2 unreadable input or bad arguments.`);
    return;
  }
  const fail = (code, message) => {
    console.error(`atlas-probe: ${message}`);
    process.exit(code);
  };
  const hostsFlag = readArg(argv, "hosts");
  const inputPath = readArg(argv, "input");
  let hosts = [];
  if (hostsFlag) {
    hosts = parseHostList(hostsFlag.split(",").map((host) => host.trim()).filter(Boolean));
  } else if (inputPath) {
    const resolved = resolve(inputPath);
    if (!existsSync(resolved)) fail(2, `no input file at ${resolved}`);
    let raw;
    try {
      raw = readFileSync(resolved, "utf8");
    } catch (error) {
      fail(2, `cannot read ${resolved}: ${error instanceof Error ? error.message : String(error)}`);
    }
    hosts = parseHostList(raw);
  } else {
    const fallback = join(ROOT, "data/host-liveness/2026-12-16.json");
    if (!existsSync(fallback)) fail(2, "no --hosts or --input given and no committed snapshot to read hosts from");
    hosts = parseHostList(readFileSync(fallback, "utf8"));
  }
  if (hosts.length === 0) fail(1, "no hosts to probe");
  const sample = Number(readArg(argv, "sample") ?? 400);
  const concurrency = Number(readArg(argv, "concurrency") ?? 16);
  const timeoutMs = Number(readArg(argv, "timeout-ms") ?? 10_000);
  if (!Number.isInteger(sample) || sample < 0) fail(2, "--sample must be a non-negative integer");
  if (!Number.isInteger(concurrency) || concurrency < 1) fail(2, "--concurrency must be a positive integer");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) fail(2, "--timeout-ms must be a positive number");
  const knownRoutesPath = readArg(argv, "known-routes");
  let knownRoutes = null;
  if (knownRoutesPath) {
    const resolved = resolve(knownRoutesPath);
    if (!existsSync(resolved)) fail(2, `no known-routes file at ${resolved}`);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(resolved, "utf8"));
    } catch (error) {
      fail(2, `cannot parse ${resolved}: ${error instanceof Error ? error.message : String(error)}`);
    }
    knownRoutes = new Map();
    const entries = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rows) ? parsed.rows : Array.isArray(parsed?.hosts) ? parsed.hosts : [];
    for (const entry of entries) {
      const host = normalizeHost(typeof entry === "string" ? entry : entry?.host);
      const url = typeof entry === "string" ? null : (entry?.url ?? entry?.endpoint ?? null);
      if (!host || !url) continue;
      const list = knownRoutes.get(host) ?? [];
      if (!list.includes(url)) list.push(url);
      knownRoutes.set(host, list);
    }
    if (knownRoutes.size === 0) fail(2, `${resolved} names no host/url route`);
  }
  const out = resolve(readArg(argv, "out") ?? join(ROOT, "data/host-liveness", `${new Date().toISOString().slice(0, 10)}.json`));
  const snapshot = await probeSnapshot(hosts, {
    sample: sample === 0 ? 0 : sample,
    concurrency,
    timeoutMs,
    ...(knownRoutes ? { knownRoutes } : {}),
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
  const states = snapshot.summary.states;
  console.log(
    `atlas-probe: probed ${hosts.length} host(s), ${snapshot.summary.resourcesProbed} resource(s); ` +
      `states live ${states.live} · deployment-disabled ${states["deployment-disabled"]} · non-x402-402 ${states["non-x402-402"]} · ` +
      `discovery-only ${states["discovery-only"]} · discovery-unprobed ${states["discovery-unprobed"]} · ` +
      `dead ${states.dead} · unknown ${states.unknown}; wrote ${out}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
