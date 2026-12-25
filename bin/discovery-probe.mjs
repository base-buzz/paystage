#!/usr/bin/env node
/**
 * Probe the six discovery files on the top sellers and record, per host, what is really there (#1247).
 *
 * R344 measured four files on the top 20 sellers (llms.txt, sitemap.xml, /.well-known/x402, /openapi.json).
 * R363 then found the set mismatch: our own hosts assert a different four, and the two files their route
 * headers call the MCP crawler's first look (`/.well-known/mcp.json`, `/.well-known/agent-registration.json`)
 * were never probed on anyone else. This one probe covers all six, tags each with the client family that
 * reads it first, and writes a dated JSON so the measurement is an artefact rather than a paragraph.
 *
 *   node bin/discovery-probe.mjs                         # probe top 20 sellers, write docs/state/discovery-probe-YYYY-MM-DD.json
 *   node bin/discovery-probe.mjs --json                  # machine-readable snapshot on stdout
 *   node bin/discovery-probe.mjs --hosts-file hosts.json # fixture / alternate host list
 *   node bin/discovery-probe.mjs --limit 20 --timeout 8000 --concurrency 4
 *
 * "real" uses the R344 predicate, extended to the two files it did not cover: HTTP 200, not the HTML
 * homepage, and structurally valid for that file's type. A 200 that serves the site's HTML shell is not
 * a discovery file, and a network error records status 0 with real false (never a fabricated absent).
 *
 * The payment client is not in the table because it reads no discovery file: `@x402/fetch` calls the
 * resource URL and parses the 402 challenge (R363).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DISCOVERY_FILES, normalizeDiscoveryFile } from "./lib/discovery-set.mjs";

export { DISCOVERY_FILES };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const DEFAULT_TIMEOUT_MS = 8000;
export const DEFAULT_LIMIT = 20;
export const DEFAULT_CONCURRENCY = 4;

export const DEFAULTS = {
  out: null,
  date: null,
  hostsFile: null,
  limit: DEFAULT_LIMIT,
  timeoutMs: DEFAULT_TIMEOUT_MS,
  concurrency: DEFAULT_CONCURRENCY,
  scheme: "https",
  json: false,
  help: false,
};

export function parseArgs(argv) {
  const o = { ...DEFAULTS };
  const next = (flag, i) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out") o.out = next(a, i++);
    else if (a === "--date") o.date = next(a, i++);
    else if (a === "--hosts-file") o.hostsFile = next(a, i++);
    else if (a === "--limit") o.limit = Math.floor(Number(next(a, i++)));
    else if (a === "--timeout") o.timeoutMs = Math.floor(Number(next(a, i++)));
    else if (a === "--concurrency") o.concurrency = Math.floor(Number(next(a, i++)));
    else if (a === "--scheme") o.scheme = next(a, i++);
    else if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (o.help) return o;
  if (o.date !== null && !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw new Error("--date must be YYYY-MM-DD");
  if (!Number.isInteger(o.limit) || o.limit <= 0) throw new Error("--limit must be a positive integer");
  if (!Number.isInteger(o.timeoutMs) || o.timeoutMs <= 0) throw new Error("--timeout must be a positive integer in ms");
  if (!Number.isInteger(o.concurrency) || o.concurrency <= 0) throw new Error("--concurrency must be a positive integer");
  if (!["https", "http"].includes(o.scheme)) throw new Error("--scheme must be https or http");
  return o;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const parseJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const looksHtml = (contentType, body) =>
  /text\/html/i.test(contentType ?? "") || /^\s*<(!doctype\s+html|html\b)/i.test(body ?? "");

/** The R344 "real" predicate, extended to the MCP server card and the agent-registration file. */
export function isStructurallyValid(file, { status, contentType = "", body = "" } = {}) {
  if (status !== 200) return false;
  const text = String(body ?? "");
  if (looksHtml(contentType, text)) return false;
  const path = normalizeDiscoveryFile(file?.path ?? file?.file ?? file);

  if (path === "/llms.txt") {
    return text.trim().length >= 50 && !/^application\/json/i.test(contentType ?? "");
  }
  if (path === "/sitemap.xml") {
    return /<urlset\b|<sitemapindex\b/i.test(text);
  }
  if (path === "/openapi.json") {
    const json = parseJson(text);
    return isObject(json) && (typeof json.openapi === "string" || typeof json.swagger === "string");
  }
  if (path === "/.well-known/x402") {
    const json = parseJson(text);
    if (!isObject(json)) return false;
    if (typeof json.x402Version === "number" || Array.isArray(json.accepts) || Array.isArray(json.resources)) return true;
    // Other measured manifest shapes (#1384, #1630): tools/routes/bazaar.routes/pricing/enabled and openapi/mcp pointers.
    if (Array.isArray(json.tools) || Array.isArray(json.routes) || Array.isArray(json.items)) return true;
    if (isObject(json.bazaar) && Array.isArray(json.bazaar.routes)) return true;
    if (Object.prototype.hasOwnProperty.call(json, "pricing")) return true;
    if (typeof json.endpoint === "string" || isObject(json.endpoint)) return true;
    if (Object.prototype.hasOwnProperty.call(json, "enabled")) {
      return (
        typeof json.payTo === "string" ||
        Array.isArray(json.protocols) ||
        typeof json.totalPaidTools === "number"
      );
    }
    if (typeof json.openapi === "string" || typeof json.mcp === "string" || isObject(json.openapi)) return true;
    return false;
  }
  if (path === "/.well-known/mcp.json") {
    const json = parseJson(text);
    if (!isObject(json)) return false;
    if (typeof json.$schema === "string" && /mcp-server-card/i.test(json.$schema)) return true;
    if (isObject(json.mcpServers) && Object.keys(json.mcpServers).length > 0) return true;
    const hasName = typeof json.name === "string" && json.name.trim().length > 0;
    const hasEndpoint =
      (Array.isArray(json.transports) && json.transports.length > 0) ||
      (Array.isArray(json.remotes) && json.remotes.length > 0) ||
      typeof json.url === "string" ||
      typeof json.endpoint === "string";
    return hasName && hasEndpoint;
  }
  if (path === "/.well-known/agent-registration.json") {
    const json = parseJson(text);
    if (!isObject(json)) return false;
    if (typeof json.schema === "string" && typeof json.name === "string" && typeof json.url === "string") return true;
    if (typeof json.type === "string" && /8004/i.test(json.type)) return true;
    if (Array.isArray(json.registrations)) return true;
    if (typeof json.agentId !== "undefined" || typeof json.agentWallet !== "undefined") return true;
    if (Array.isArray(json.services) || isObject(json.services)) return true;
    return false;
  }
  return false;
}

async function fetchSurface(url, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": USER_AGENT, accept: "*/*" },
    });
    const contentType = res.headers.get("content-type") ?? "";
    const body = await res.text();
    return { status: res.status, contentType, body };
  } catch {
    return { status: 0, contentType: "", body: "" };
  }
}

/** Fetch one file for one host and return the four recorded fields. */
export async function probeFile(host, file, { scheme = "https", timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const path = normalizeDiscoveryFile(file.path ?? file.file);
  const url = `${scheme}://${String(host).replace(/^https?:\/\//, "").replace(/\/+$/, "")}${path}`;
  const fetched = await fetchSurface(url, { timeoutMs, fetchImpl });
  return {
    file: file.file,
    status: fetched.status,
    real: isStructurallyValid(file, fetched),
    clientFamily: file.clientFamily,
  };
}

/** Probe all six files on one host. */
export async function probeHost(hostEntry, opts = {}) {
  const host = typeof hostEntry === "string" ? hostEntry : hostEntry.host;
  const results = await Promise.all(DISCOVERY_FILES.map((file) => probeFile(host, file, opts)));
  const record = { host, results };
  if (typeof hostEntry === "object" && hostEntry !== null) {
    if (Number.isInteger(hostEntry.rank)) record.rank = hostEntry.rank;
    if (typeof hostEntry.operator === "string") record.operator = hostEntry.operator;
  }
  return record;
}

/** Run `worker` over `items` with a fixed concurrency, preserving input order in the returned array. */
async function pool(items, concurrency, worker) {
  const out = new Array(items.length);
  let index = 0;
  const run = async () => {
    while (true) {
      const i = index;
      index += 1;
      if (i >= items.length) return;
      out[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return out;
}

/** Probe a list of host entries and return the per-host records in input order. */
export async function probeHosts(hostEntries, opts = {}) {
  const concurrency = opts.concurrency ?? DEFAULT_CONCURRENCY;
  return pool(hostEntries, concurrency, (entry) => probeHost(entry, opts));
}

function hostFromUrl(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

function entriesFromBuyerList(doc, limit) {
  const list = Array.isArray(doc?.operatorsList) ? doc.operatorsList : [];
  return list.slice(0, limit).map((o, i) => {
    const host = hostFromUrl(o.contact) ?? (Array.isArray(o.hosts) ? o.hosts[0] : null);
    if (!host) throw new Error(`buyer-list operator ${o.operator ?? i + 1} has no host or contact URL`);
    return { host, rank: i + 1, operator: o.operator ?? host };
  });
}

function entriesFromSellerChannels(doc, limit) {
  const list = Array.isArray(doc?.sellers) ? doc.sellers : [];
  return list.slice(0, limit).map((s, i) => {
    const host = hostFromUrl(s.listedContact) ?? hostFromUrl(s.contact) ?? s.operator;
    if (!host) throw new Error(`seller entry ${i + 1} has no host`);
    return { host, rank: Number(s.rank) || i + 1, operator: s.operator ?? host };
  });
}

function entriesFromDirectory(doc, limit) {
  const rows = Array.isArray(doc?.rows) ? doc.rows : [];
  const hosts = [...new Set(rows.map((row) => row.host).filter(Boolean))];
  return hosts.slice(0, limit).map((host, i) => ({ host, rank: i + 1, operator: host }));
}

function entriesFromFile(path, limit) {
  const doc = JSON.parse(readFileSync(path, "utf8"));
  if (Array.isArray(doc)) {
    return doc.slice(0, limit).map((item, i) => {
      if (typeof item === "string") return { host: item, rank: i + 1 };
      const host = item?.host ?? hostFromUrl(item?.contact) ?? hostFromUrl(item?.url) ?? hostFromUrl(item?.listedContact) ?? item?.hosts?.[0];
      if (!host) throw new Error(`host fixture entry ${i + 1} has no host`);
      return { host, rank: item?.rank ?? i + 1, ...(item?.operator ? { operator: item.operator } : {}) };
    });
  }
  if (Array.isArray(doc?.operatorsList)) return entriesFromBuyerList(doc, limit);
  if (Array.isArray(doc?.sellers)) return entriesFromSellerChannels(doc, limit);
  if (Array.isArray(doc?.hosts)) {
    return doc.hosts.slice(0, limit).map((item, i) => {
      if (typeof item === "string") return { host: item, rank: i + 1 };
      const host = item?.host ?? hostFromUrl(item?.contact) ?? hostFromUrl(item?.url);
      if (!host) throw new Error(`host fixture entry ${i + 1} has no host`);
      return { host, rank: item?.rank ?? i + 1 };
    });
  }
  throw new Error("hosts file must be an array of hosts, {hosts:[]}, {operatorsList:[]} or {sellers:[]}");
}

/** The default population: the top sellers by 7-day income from the committed buyer list. */
export function loadTopSellers({ root = ROOT, limit = DEFAULT_LIMIT, hostsFile = null } = {}) {
  if (hostsFile) return entriesFromFile(resolve(hostsFile), limit);
  const buyerList = join(root, "docs/state/buyer-list.json");
  if (existsSync(buyerList)) {
    return entriesFromBuyerList(JSON.parse(readFileSync(buyerList, "utf8")), limit);
  }
  const stateDir = join(root, "docs/state");
  const sellerFile = existsSync(stateDir)
    ? readdirSync(stateDir).filter((f) => /^seller-channels-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)
    : null;
  if (sellerFile) {
    return entriesFromSellerChannels(JSON.parse(readFileSync(join(stateDir, sellerFile), "utf8")), limit);
  }
  const directory = join(root, "apps/console/src/lib/directory.generated.json");
  if (existsSync(directory)) {
    return entriesFromDirectory(JSON.parse(readFileSync(directory, "utf8")), limit);
  }
  throw new Error("no docs/state/buyer-list.json, seller-channels-*.json or directory snapshot — pass --hosts-file");
}

export function summarize(hosts) {
  const all = hosts.flatMap((h) => h.results);
  const perFile = {};
  for (const file of DISCOVERY_FILES) {
    const rows = all.filter((r) => r.file === file.file);
    perFile[file.file] = {
      status200: rows.filter((r) => r.status === 200).length,
      real: rows.filter((r) => r.real).length,
    };
  }
  const anyReal = hosts.filter((h) => h.results.some((r) => r.real)).length;
  return {
    hosts: hosts.length,
    files: DISCOVERY_FILES.length,
    perFile,
    anyReal,
    noneReal: hosts.length - anyReal,
  };
}

export function buildSnapshot({ hosts, date, probedAt = new Date().toISOString(), source }) {
  return {
    schema: "discovery-probe/1",
    probedAt,
    date,
    source,
    files: DISCOVERY_FILES.map((f) => ({ file: f.file, path: f.path, clientFamily: f.clientFamily })),
    hosts,
    summary: summarize(hosts),
  };
}

function printHelp() {
  console.log(`discovery probe (#1247) — six files on the top sellers

  node bin/discovery-probe.mjs [--json] [--limit N] [--timeout MS] [--concurrency N]
                              [--hosts-file FILE] [--out FILE] [--date YYYY-MM-DD]

  files: ${DISCOVERY_FILES.map((f) => f.file).join(", ")}
  default population: top 20 sellers by 7-day income in docs/state/buyer-list.json
  default output: docs/state/discovery-probe-YYYY-MM-DD.json`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return 0;
  }
  const date = opts.date ?? new Date().toISOString().slice(0, 10);
  const hostEntries = loadTopSellers({ limit: opts.limit, hostsFile: opts.hostsFile });
  const source = opts.hostsFile
    ? `${opts.hostsFile} (${hostEntries.length} host(s))`
    : `docs/state/buyer-list.json — top ${hostEntries.length} sellers by income7dUsd (operatorsList)`;
  const hosts = await probeHosts(hostEntries, {
    scheme: opts.scheme,
    timeoutMs: opts.timeoutMs,
    concurrency: opts.concurrency,
  });
  const snapshot = buildSnapshot({ hosts, date, source });
  const outPath = opts.out ? resolve(opts.out) : join(ROOT, "docs/state", `discovery-probe-${date}.json`);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n");

  if (opts.json) {
    console.log(JSON.stringify(snapshot, null, 2));
    return 0;
  }
  console.log(`discovery probe ${date} — ${snapshot.summary.hosts} hosts × ${snapshot.summary.files} files`);
  for (const file of DISCOVERY_FILES) {
    const stat = snapshot.summary.perFile[file.file];
    console.log(
      `  ${file.file.padEnd(38)} 200 ${String(stat.status200).padStart(2)}/${snapshot.summary.hosts} · real ${String(stat.real).padStart(2)}/${snapshot.summary.hosts} · ${file.clientFamily}`,
    );
  }
  console.log(
    `  ${snapshot.summary.anyReal}/${snapshot.summary.hosts} publish at least one real file; ${snapshot.summary.noneReal}/${snapshot.summary.hosts} publish none (402 challenge is the universal read)`,
  );
  console.log(`  wrote ${outPath}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(`discovery-probe: ${error.message}`);
      process.exit(2);
    },
  );
}
