#!/usr/bin/env node
/**
 * The host-liveness atlas probe: probe a host's root, its `/.well-known/x402` discovery file, and
 * the resources that file lists (#1379).
 *
 *   node scripts/atlas-probe.mjs --input data/host-liveness/2026-12-16.json --out data/host-liveness/2026-12-17.json
 *   node scripts/atlas-probe.mjs --hosts api.cleave.fi,detect.halowerk.com --sample 50 --out /tmp/hosts.json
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
import { fetchRecorded } from "./lib/fetch-recording.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_UA = "PayStage host-liveness probe (+https://402board.com/method)";
const MCP_PATH = "/mcp";
const MCP_TOOLS_LIST_METHOD = "tools/list";
const MCP_TIMEOUT_MS = 5_000;

async function probeMcp(host, options = {}) {
  const url = `https://${host.replace(/^https?:\/\//, "")}${MCP_PATH}`;
  // MCP `tools/list` over Streamable HTTP: send a JSON-RPC POST; the response may be 200/201
  // with the tools array at either the top level or under `result.tools`.
  let result;
  try {
    const res = await (options.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "user-agent": options.userAgent ?? DEFAULT_UA },
      body: JSON.stringify({ jsonrpc: "2.0", method: MCP_TOOLS_LIST_METHOD, id: 1 }),
      signal: AbortSignal.timeout(options.timeoutMs ?? MCP_TIMEOUT_MS),
      cache: "no-store",
    });
    result = { status: res.status, body: await res.text().catch(() => ""), error: null };
  } catch (error) {
    result = { status: null, body: "", error: errorName(error) };
  }
  if (result.status === null || result.error) {
    return { status: result.status, toolsCount: null, error: result.error ?? "no answer" };
  }
  try {
    const parsed = JSON.parse(result.body);
    if (parsed && typeof parsed === "object") {
      const tools =
        Array.isArray(parsed.tools)
          ? parsed.tools
          : Array.isArray(parsed.result?.tools)
            ? parsed.result.tools
            : null;
      if (tools) return { status: result.status, toolsCount: tools.length, error: null };
    }
    return { status: result.status, toolsCount: 0, error: "no tools array" };
  } catch {
    return { status: result.status, toolsCount: null, error: "cannot parse tools/list response" };
  }
}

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
  const result = await fetchRecorded(url, {
    method: "GET",
    headers: { accept: "application/json, */*", "user-agent": userAgent },
    redirect: "follow",
    timeoutMs,
    fetchImpl,
    attempts: 2,
    retryDelayMs: 500,
    okStatuses: (status) => status >= 100 && status < 600,
    allowEmptyBody: true,
  });
  return {
    status: result.status,
    body: result.body,
    headers: result.headers,
    error: result.outcome === "timeout" ? result.error : (result.status === null ? result.error : null),
    outcome: result.outcome,
    rateLimit: result.rateLimit ?? null,
  };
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

/** Probe one host's root and discovery file. Returns the listed resources; it does not probe them yet. */
export async function probeHost(host, options = {}) {
  const clean = normalizeHost(host);
  const root = rootUrl(clean);
  const discovery = discoveryUrl(clean);
  const rootResult = await fetchGet(root, options);
  const discoveryResult = await fetchGet(discovery, options);
  let resources = [];
  let enabled = null;
  if (discoveryResult.status === 200) {
    const manifest = parseDiscoveryBody(discoveryResult.body);
    if (manifest) {
      resources = extractManifestResources(manifest, clean);
      // The manifest's own `enabled` flag (#1386): false is a claim about the x402 surface, not a
      // verdict on the host. null when the manifest does not state one.
      if (typeof manifest.enabled === "boolean") enabled = manifest.enabled;
    }
  }
  // Probe the MCP endpoint only when the root is 404 (#1386). A root that answers is already a live
  // x402 surface, so an MCP probe there is redundant; a root 404 host may still serve an MCP
  // catalogue, and a disabled manifest is not the last word on whether it does.
  let mcp = null;
  if (rootResult.status === 404) {
    mcp = await probeMcp(clean, options);
  }
  return {
    host: clean,
    rootUrl: root,
    discoveryUrl: discovery,
    rootStatus: rootResult.status,
    rootError: rootResult.error,
    discoveryStatus: discoveryResult.status,
    discoveryError: discoveryResult.error,
    enabled,
    resourcesTotal: resources.length,
    resources: resources.map((resource) => ({ url: resource.url, method: resource.method ?? null, status: null, error: null })),
    mcp,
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

/** The most requests #1508 allows in flight to one host at once: a 20-burst made one of 36 hosts answer 429. */
export const PER_HOST_CONCURRENCY = 8;

/**
 * A per-key concurrency gate (#1508).
 *
 * `runPool` caps the whole run, which is not the same promise: with a global pool of 8 and one host
 * owning 8 of the sampled resources, that host still sees 8 at once, and a global pool raised to 24
 * (the R497 fleet test) would let one host see 24. This gate counts in flight per key, so the cap
 * holds for a host whatever the global pool is:
 *
 *   const gate = createHostGate(8);
 *   await runPool(sample, 24, (entry) => gate.run(hostOf(entry.url), () => probe(entry)));
 *
 * A slot is released in `finally`, so a thrown worker cannot leak it and stall the host's queue.
 */
export function createHostGate(perHost = PER_HOST_CONCURRENCY) {
  const cap = Math.max(1, Number.isInteger(perHost) && perHost > 0 ? perHost : PER_HOST_CONCURRENCY);
  const state = new Map();
  return {
    cap,
    /** Keys with a request in flight right now, for a caller that reports what it did. */
    inFlight() {
      const counts = {};
      for (const [key, entry] of state) if (entry.active > 0) counts[key] = entry.active;
      return counts;
    },
    async run(key, task) {
      const entry = state.get(key) ?? { active: 0, queue: [] };
      state.set(key, entry);
      if (entry.active >= cap) await new Promise((resolve) => entry.queue.push(resolve));
      entry.active += 1;
      try {
        return await task();
      } finally {
        entry.active -= 1;
        const nextInLine = entry.queue.shift();
        if (nextInLine) nextInLine();
      }
    },
  };
}

/** The host a URL belongs to, for the per-host gate; an unparseable URL is its own key. */
export function hostOfUrl(url) {
  try {
    return new URL(String(url)).host;
  } catch {
    return String(url);
  }
}

/** Probe a list of hosts and return the committed snapshot shape. */
export async function probeSnapshot(hosts, options = {}) {
  const cleanHosts = [...new Set((Array.isArray(hosts) ? hosts : []).map(normalizeHost).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
  const hostRows = await runPool(cleanHosts, options.concurrency ?? PER_HOST_CONCURRENCY, (host) => probeHost(host, options));
  const unique = new Map();
  for (const row of hostRows) {
    for (const resource of row.resources) {
      if (!unique.has(resource.url)) unique.set(resource.url, { url: resource.url, host: row.host, method: resource.method });
    }
  }
  const allResources = [...unique.values()].sort((a, b) => a.url.localeCompare(b.url));
  const sample = sampleResources(allResources, options.sample ?? 400);
  /** #1508: the global pool bounds the run; the gate bounds each host inside it. */
  const hostCap = Math.max(1, Number.isInteger(options.perHostConcurrency) ? options.perHostConcurrency : PER_HOST_CONCURRENCY);
  const gate = createHostGate(hostCap);
  const probed = await runPool(sample, options.concurrency ?? 8, (entry) =>
    gate.run(hostOfUrl(entry.url), async () => {
      const result = await fetchRecorded(entry.url, {
        method: entry.method ?? "GET",
        headers: { accept: "application/json, */*" },
        redirect: "follow",
        timeoutMs: options.timeoutMs,
        attempts: 2,
        retryDelayMs: 500,
        okStatuses: (status) => status >= 100 && status < 600,
        allowEmptyBody: true,
        fetchImpl: options.fetchImpl,
      });
      const record = recordRoute402({
        url: entry.url,
        method: entry.method ?? null,
        status: result.status,
        headers: result.headers,
        body: result.body,
      });
      return {
        ...entry,
        ...record,
        status: result.status,
        error: result.error,
        outcome: result.outcome,
        rateLimit: result.rateLimit ?? null,
      };
    }),
  );
  const probedByHost = new Map();
  for (const result of probed) {
    const list = probedByHost.get(result.host) ?? [];
    list.push({
      url: result.url,
      status: result.status,
      error: result.error,
      outcome: result.outcome,
      rateLimit: result.rateLimit ?? null,
      ...(result.status === 402
        ? {
            payTo: result.payTo,
            payees: result.payees,
            payToLabel: result.payToLabel,
            zeroPayTo: result.zeroPayTo,
            challengeVersion: result.challengeVersion,
            challengeSource: result.challengeSource,
          }
        : {}),
    });
    probedByHost.set(result.host, list);
  }
  const snapshotHosts = hostRows.map((row) => {
    const resources = (probedByHost.get(row.host) ?? []).slice().sort((a, b) => a.url.localeCompare(b.url));
    const payeeRecord = aggregateHostPayee(resources);
    return {
      host: row.host,
      rootStatus: row.rootStatus,
      discoveryStatus: row.discoveryStatus,
      resourcesTotal: row.resourcesTotal,
      resourcesProbed: resources.length,
      resources,
      enabled: row.enabled,
      mcp: row.mcp,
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
      `${sample.length}/${allResources.length} sample of the listed resource URLs; ${options.timeoutMs ?? 10_000} ms timeout; ` +
      `${hostCap} requests in flight per host at most (#1508); no payment was made. ` +
      "A root-404 host is also probed at /mcp (JSON-RPC tools/list over POST) and its manifest's enabled flag is recorded; a live MCP catalogue is recorded even when the manifest is disabled. " +
      "A 402's payTo is recorded per route; the zero address is labelled payTo: zero and is never a payee; a host's payee is recorded once with its sample count and multiPayee flips only on a second distinct payTo across routes.",
    sources: {
      generatedBy: "scripts/atlas-probe.mjs",
      probe: "root + discovery file + listed resources + /mcp",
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
    /** #1508: the cap this run kept, so a reader of the snapshot knows what the burst could have been. */
    perHostConcurrency: hostCap,
    globalConcurrency: Math.max(1, Number.isInteger(options.concurrency) ? options.concurrency : 8),
    rateLimitedHosts: snapshotHosts
      .filter((row) => row.resources.some((resource) => resource.status === 429))
      .map((row) => row.host),
    mcpHosts: snapshotHosts.filter((row) => row.mcp?.toolsCount > 0).length,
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
       [--sample 400] [--concurrency 8] [--timeout-ms 10000]

Probes root https://<host>/, discovery https://<host>/.well-known/x402, and a deterministic
sample of the listed resources with GET, keeping at most 8 requests in flight to any one host
(#1508). Writes a paystage-host-liveness-probe/v1 snapshot.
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
  const concurrency = Number(readArg(argv, "concurrency") ?? 8);
  const timeoutMs = Number(readArg(argv, "timeout-ms") ?? 10_000);
  if (!Number.isInteger(sample) || sample < 0) fail(2, "--sample must be a non-negative integer");
  if (!Number.isInteger(concurrency) || concurrency < 1) fail(2, "--concurrency must be a positive integer");
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) fail(2, "--timeout-ms must be a positive number");
  const out = resolve(readArg(argv, "out") ?? join(ROOT, "data/host-liveness", `${new Date().toISOString().slice(0, 10)}.json`));
  const snapshot = await probeSnapshot(hosts, { sample: sample === 0 ? 0 : sample, concurrency, timeoutMs });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(snapshot, null, 2)}\n`);
  const states = snapshot.summary.states;
  console.log(
    `atlas-probe: probed ${hosts.length} host(s), ${snapshot.summary.resourcesProbed} resource(s) at ${concurrency}-parallel, ` +
      `${snapshot.summary.perHostConcurrency} per host at most; ` +
      `states live ${states.live} · discovery-only ${states["discovery-only"]} · discovery-unprobed ${states["discovery-unprobed"]} · ` +
      `dead ${states.dead} · unknown ${states.unknown}` +
      (snapshot.summary.rateLimitedHosts.length > 0
        ? ` · rate-limited ${snapshot.summary.rateLimitedHosts.length} host(s): ${snapshot.summary.rateLimitedHosts.join(", ")}`
        : " · no host rate-limited") +
      `; wrote ${out}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
