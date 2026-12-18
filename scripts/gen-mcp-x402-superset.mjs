#!/usr/bin/env node
/**
 * #1293 — the MCP x402 superset.
 *
 * Builds one dated list of every MCP endpoint that accepts x402 (or is listed as one) across four sources:
 *
 *   (a) host manifests — /.well-known/mcp.json and a JSON-RPC initialize POST to /mcp on the known host population;
 *   (b) the official MCP registry's `search=x402` matches (every page, latest record per server);
 *   (c) CDP and Circle x402 discovery resources with type=mcp;
 *   (d) the tools atlas's MCP tools (ops/docs/state/tools-atlas.jsonl).
 *
 * Each source is written as its own artifact under data/mcp-x402-superset/<YYYY-MM-DD>/ and then merged, deduped by
 * endpoint URL, into index.json. The console imports a copy at apps/console/src/lib/mcp-x402-superset.generated.json.
 *
 * The list is published, not probed: a row says whether our host-manifest pass called it. It is not a liveness claim.
 *
 *   node scripts/gen-mcp-x402-superset.mjs
 *   node scripts/gen-mcp-x402-superset.mjs --host-limit 100 --no-write
 *   MCP_SUPERSET_ATLAS=/path/to/tools-atlas.jsonl node scripts/gen-mcp-x402-superset.mjs
 *
 * Exit 0 wrote the dated snapshot · 2 a source was unreadable.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATE = new Date().toISOString().slice(0, 10);
const OUT_DIR = join(ROOT, "data/mcp-x402-superset", DATE);
const LIB_OUT = join(ROOT, "apps/console/src/lib/mcp-x402-superset.generated.json");
const ATLAS_PATH = process.env.MCP_SUPERSET_ATLAS ?? "/work/ops/docs/state/tools-atlas.jsonl";
const LISTINGS_PATH = process.env.MCP_SUPERSET_LISTINGS ?? "/work/ops/docs/state/listings.json";
const CANDIDATES_PATH = process.env.MCP_SUPERSET_CANDIDATES ?? "/work/ops/docs/state/host-candidates-2026-12-15.json";
const HOST_LIMIT = process.argv.includes("--host-limit")
  ? Number(process.argv[process.argv.indexOf("--host-limit") + 1])
  : 0;
const NO_WRITE = process.argv.includes("--no-write");
const MERGE_ONLY = process.argv.includes("--merge-only");
const CONCURRENCY = Number(process.env.MCP_SUPERSET_CONCURRENCY ?? 60);
const TIMEOUT_MANIFEST = Number(process.env.MCP_SUPERSET_TIMEOUT_MANIFEST ?? 4000);
const TIMEOUT_MCP = Number(process.env.MCP_SUPERSET_TIMEOUT_MCP ?? 5000);
const UA = "PayStage-MCP-x402-Superset/1.0 (+https://paystage.xyz; published list, not a liveness probe)";

const REGISTRY_BASE = "https://registry.modelcontextprotocol.io/v0/servers";
const CDP_BASE = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources";
const CIRCLE_BASE = "https://api.circle.com/v2/x402/discovery/resources";

const fail = (message) => {
  console.error(`mcp-x402-superset: ${message}`);
  process.exit(2);
};

async function fetchJson(url, timeoutMs = 30_000, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { accept: "application/json", "user-agent": UA },
        redirect: "follow",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  throw new Error(`${url} — ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

/** Retry an immediate fetch failure (connection reset / DNS) once; a timeout is not retried because dead hosts would double the scan. */
async function fetchWithNetworkRetry(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (/timeout|abort/i.test(String(error))) throw error;
    await new Promise((r) => setTimeout(r, 250));
    return fetch(url, options);
  }
}

/** Lowercase scheme+host, drop a default port and a trailing slash on the root only. Paths stay case-sensitive. */
export function normalizeUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("stdio://") || trimmed.startsWith("registry://")) return trimmed;
  try {
    const u = new URL(trimmed);
    u.hash = "";
    const scheme = u.protocol.toLowerCase();
    const host = u.hostname.toLowerCase();
    const port = u.port && !((scheme === "https:" && u.port === "443") || (scheme === "http:" && u.port === "80")) ? `:${u.port}` : "";
    let path = u.pathname || "/";
    if (path === "/") path = "";
    return `${scheme}//${host}${port}${path}${u.search}`;
  } catch {
    return trimmed;
  }
}

const USDC_DECIMALS = 6;
function amountToUsd(amount, asset) {
  if (amount == null) return null;
  const n = Number(amount);
  if (!Number.isFinite(n)) return null;
  // The x402 exact scheme's stablecoin amounts are atomic USDC (6 decimals) on Base and Solana.
  if (asset && typeof asset === "string" && asset.startsWith("EPj")) return n / 10 ** USDC_DECIMALS;
  return n / 10 ** USDC_DECIMALS;
}

/** Keep the fields the list promises: network, amount, asset, payTo, scheme. */
function cleanAccepts(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const accept = {
      scheme: item.scheme ?? null,
      network: item.network ?? null,
      amount: item.amount != null ? String(item.amount) : null,
      asset: item.asset ?? null,
      payTo: item.payTo ?? null,
    };
    if (item.maxTimeoutSeconds != null) accept.maxTimeoutSeconds = item.maxTimeoutSeconds;
    const key = JSON.stringify(accept);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(accept);
  }
  return out;
}

function priceFromAccepts(accepts) {
  const prices = (accepts ?? []).map((a) => amountToUsd(a.amount, a.asset)).filter((n) => n != null && Number.isFinite(n));
  if (prices.length === 0) return null;
  return Math.min(...prices);
}

function cleanTransport(value, fallback = "streamable-http") {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object") {
    const inner = value.type ?? value.transport ?? value.name ?? value.kind;
    if (typeof inner === "string" && inner.trim()) return inner.trim();
  }
  return fallback;
}

function decodePaymentRequired(headers) {
  const raw = headers.get("payment-required") ?? headers.get("x-payment-required") ?? headers.get("PAYMENT-REQUIRED");
  if (!raw) return null;
  const candidates = [raw];
  try {
    const decoded = Buffer.from(raw, "base64").toString("utf8");
    candidates.unshift(decoded);
  } catch {
    /* not base64 */
  }
  for (const text of candidates) {
    try {
      const parsed = JSON.parse(text);
      const accepts = cleanAccepts(parsed.accepts ?? parsed.paymentRequirements ?? []);
      if (accepts.length > 0 || parsed.x402Version != null) return { parsed, accepts };
    } catch {
      /* next */
    }
  }
  return null;
}

/* ------------------------------------------------------------------ (d) tools atlas */

function readAtlas() {
  if (!existsSync(ATLAS_PATH)) throw new Error(`tools atlas is missing at ${ATLAS_PATH}`);
  let text;
  try {
    text = readFileSync(ATLAS_PATH, "utf8");
  } catch (error) {
    throw new Error(`tools atlas could not be read — ${error instanceof Error ? error.message : String(error)}`);
  }
  const rows = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      throw new Error(`tools atlas is not JSONL — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (rows.length === 0) throw new Error("tools atlas is empty");
  const readAt = new Date().toISOString();
  const endpoints = [];
  let mcpOrigins = 0;
  let mcpTools = 0;
  for (const row of rows) {
    if (!row || typeof row.origin !== "string") continue;
    const tools = Array.isArray(row.tools) ? row.tools : [];
    const mcp = tools.filter((t) => t && String(t.method ?? "").toUpperCase() === "MCP");
    if (mcp.length === 0 && !(row.sources && Number(row.sources.mcp) > 0)) continue;
    mcpOrigins += 1;
    mcpTools += mcp.length;
    const origin = row.origin.replace(/\/+$/, "");
    const prices = mcp.map((t) => Number(t.price)).filter((n) => Number.isFinite(n) && n >= 0);
    endpoints.push({
      server: new URL(origin).hostname,
      url: normalizeUrl(`${origin}/mcp`),
      transport: "streamable-http",
      accepts: [],
      priceUsd: prices.length ? Math.min(...prices) : null,
      x402Basis: "atlas MCP tools",
      toolCount: mcp.length,
      date: typeof row.at === "string" ? row.at.slice(0, 10) : DATE,
      sourceDate: typeof row.at === "string" ? row.at : readAt,
      probeNote: "atlas recovered MCP tools on 2026-11-29; x402 terms not captured by the atlas",
    });
  }
  return {
    source: "tools-atlas",
    label: "Tools atlas — MCP tools",
    file: "tools-atlas.json",
    path: ATLAS_PATH,
    readAt,
    measuredAt: typeof rows[0]?.at === "string" ? rows[0].at.slice(0, 10) : null,
    measuredAtFull: rows[0]?.at ?? null,
    readable: true,
    records: rows.length,
    origins: new Set(rows.map((r) => r.origin).filter(Boolean)).size,
    mcpOrigins,
    mcpTools,
    endpoints,
  };
}

/* ------------------------------------------------------------------ (b) official MCP registry */

async function readRegistry() {
  const readAt = new Date().toISOString();
  const all = [];
  let cursor = null;
  let pages = 0;
  for (let i = 0; i < 40; i += 1) {
    const url = `${REGISTRY_BASE}?search=x402&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const body = await fetchJson(url);
    if (!body || !Array.isArray(body.servers)) throw new Error("official registry answered without a servers array");
    all.push(...body.servers);
    pages += 1;
    cursor = body.metadata?.nextCursor ?? null;
    if (!cursor) break;
  }
  if (pages === 0) throw new Error("official registry returned no pages");
  const latest = new Map();
  for (const record of all) {
    const server = record?.server;
    if (!server || typeof server.name !== "string") continue;
    const meta = record?._meta?.["io.modelcontextprotocol.registry/official"] ?? {};
    if (meta.isLatest) latest.set(server.name, { server, meta });
  }
  if (latest.size === 0) throw new Error("official registry returned no latest server records for search=x402");
  const endpoints = [];
  for (const [name, { server, meta }] of latest) {
    const remotes = Array.isArray(server.remotes) ? server.remotes : [];
    const packages = Array.isArray(server.packages) ? server.packages : [];
    const status = meta.status ?? null;
    const date = typeof meta.updatedAt === "string" ? meta.updatedAt.slice(0, 10) : DATE;
    const base = {
      server: name,
      url: null,
      transport: "streamable-http",
      accepts: [],
      priceUsd: null,
      x402Basis: "official registry search=x402 match; accepts not declared in registry",
      registryVersion: server.version ?? null,
      registryStatus: status,
      date,
      sourceDate: meta.updatedAt ?? readAt,
    };
    if (remotes.length > 0) {
      for (const remote of remotes) {
        if (!remote?.url) continue;
        endpoints.push({
          ...base,
          url: normalizeUrl(remote.url),
          transport: remote.type ?? "streamable-http",
          registryStatus: status,
        });
      }
    } else if (packages.length > 0) {
      for (const pkg of packages) {
        if (!pkg?.identifier) continue;
        endpoints.push({
          ...base,
          url: `stdio://${pkg.registryType ?? "package"}/${pkg.identifier}`,
          transport: pkg.transport?.type ?? "stdio",
          registryPackage: pkg.identifier,
        });
      }
    } else {
      endpoints.push({
        ...base,
        url: normalizeUrl(server.websiteUrl ?? `registry://${name}`),
        transport: "unknown",
        probeNote: "registry record lists no remote or package endpoint; website URL shown",
      });
    }
  }
  return {
    source: "mcp-registry",
    label: "Official MCP registry — search=x402",
    file: "official-registry.json",
    url: `${REGISTRY_BASE}?search=x402&limit=100`,
    readAt,
    readable: true,
    pages,
    totalRecords: all.length,
    distinctServers: new Set(all.map((r) => r?.server?.name).filter(Boolean)).size,
    latestServers: latest.size,
    endpoints,
  };
}

/* ------------------------------------------------------------------ (c) discovery indexes */

async function readDiscovery({ source, label, file, base, pagesExpected }) {
  const readAt = new Date().toISOString();
  const items = [];
  let offset = 0;
  let pages = 0;
  let serverTotal = null;
  for (let i = 0; i < pagesExpected; i += 1) {
    const url = `${base}?type=mcp&limit=100&offset=${offset}`;
    const body = await fetchJson(url);
    const rows = Array.isArray(body?.items) ? body.items : Array.isArray(body?.resources) ? body.resources : null;
    if (rows === null) throw new Error(`${source} answered without an items array`);
    if (body.pagination && typeof body.pagination.total === "number") serverTotal = body.pagination.total;
    items.push(...rows);
    pages += 1;
    if (rows.length < 100) break;
    offset += 100;
  }
  if (pages === 0) throw new Error(`${source} returned no pages`);
  if (serverTotal !== null && items.length < serverTotal) {
    throw new Error(`${source} truncated — ${items.length} of ${serverTotal} type=mcp resources read`);
  }
  const endpoints = [];
  for (const item of items) {
    if (!item?.resource) continue;
    const accepts = cleanAccepts(item.accepts ?? item.paymentRequirements ?? []);
    const hash = item.resource.includes("#") ? item.resource.slice(item.resource.indexOf("#") + 1) : "";
    let toolName = null;
    if (hash) {
      try {
        toolName = decodeURIComponent(hash);
      } catch {
        toolName = hash;
      }
    }
    endpoints.push({
      server: deriveServer(item),
      url: normalizeUrl(item.resource),
      transport: "streamable-http",
      accepts,
      priceUsd: priceFromAccepts(accepts),
      x402Basis: accepts.length > 0 ? "declares x402 accepts" : "listed as type=mcp without accepts",
      toolName,
      date: typeof item.lastUpdated === "string" ? item.lastUpdated.slice(0, 10) : DATE,
      sourceDate: item.lastUpdated ?? readAt,
      discoveryType: item.type ?? "mcp",
    });
  }
  return {
    source,
    label,
    file,
    url: `${base}?type=mcp`,
    readAt,
    readable: true,
    pages,
    paginationTotal: serverTotal ?? items.length,
    resources: items.length,
    endpoints,
  };
}

function deriveServer(item) {
  const meta = item.metadata ?? {};
  const provider = meta.provider ?? {};
  return (
    item.serviceName ??
    meta.serviceName ??
    provider.name ??
    meta.serviceName ??
    (item.resource ? new URL(item.resource).hostname : "unknown")
  );
}

/* ------------------------------------------------------------------ (a) host manifests */

function loadHostPopulation(registry, cdp, circle, atlas) {
  const hosts = new Set();
  const files = [];
  const add = (raw) => {
    if (!raw || typeof raw !== "string") return;
    let host = raw.trim().toLowerCase();
    if (!host) return;
    try {
      if (host.includes("://")) host = new URL(host).hostname.toLowerCase();
    } catch {
      return;
    }
    host = host.replace(/^www\./, "").replace(/\.$/, "");
    if (!host || host.includes("/") || host.includes(" ") || host === "localhost") return;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return;
    hosts.add(host);
  };
  if (existsSync(LISTINGS_PATH)) {
    try {
      const data = JSON.parse(readFileSync(LISTINGS_PATH, "utf8"));
      const rows = Array.isArray(data.listings) ? data.listings : [];
      for (const row of rows) add(row?.host);
      files.push(`${LISTINGS_PATH} (${rows.length} listings)`);
    } catch {
      /* optional extra population; the mandatory populations below still load */
    }
  }
  if (existsSync(CANDIDATES_PATH)) {
    try {
      const data = JSON.parse(readFileSync(CANDIDATES_PATH, "utf8"));
      const rows = Array.isArray(data.candidates) ? data.candidates : [];
      for (const row of rows) add(row?.host);
      files.push(`${CANDIDATES_PATH} (${rows.length} candidates)`);
    } catch {
      /* optional */
    }
  }
  for (const ep of atlas.endpoints) add(ep.url);
  for (const ep of registry.endpoints) {
    if (ep.url?.startsWith("http")) add(ep.url);
  }
  for (const ep of [...cdp.endpoints, ...circle.endpoints]) add(ep.url);
  for (const seed of ["api.paystage.xyz", "paystage.xyz", "x402helper.xyz", "nginx402.com", "byfaro.ai"]) add(seed);
  files.push("tools atlas origins + registry remotes + CDP/Circle resources + seeds");
  return { hosts: [...hosts].sort(), files };
}

async function scanHosts(population) {
  const readAt = new Date().toISOString();
  const hosts = HOST_LIMIT > 0 ? population.hosts.slice(0, HOST_LIMIT) : population.hosts;
  const initBody = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "paystage-mcp-x402-superset", version: "1.0" } },
  });
  const results = [];
  const called = new Map();
  const started = Date.now();
  let hostIndex = 0;
  let done = 0;
  const worker = async () => {
    for (;;) {
      const i = hostIndex++;
      if (i >= hosts.length) return;
      const host = hosts[i];
      const root = `https://${host}`;
      const manifestUrl = `${root}/.well-known/mcp.json`;
      const mcpUrl = normalizeUrl(`${root}/mcp`);
      const out = { host, manifest: null, mcp: null };
      const manifestPromise = (async () => {
        try {
          const res = await fetchWithNetworkRetry(manifestUrl, {
            headers: { accept: "application/json", "user-agent": UA },
            redirect: "follow",
            signal: AbortSignal.timeout(TIMEOUT_MANIFEST),
          });
          if (!res.ok) return;
          const text = await res.text();
          if (text.length > 200_000) return;
          let json;
          try {
            json = JSON.parse(text);
          } catch {
            return;
          }
          if (!json || typeof json !== "object") return;
          out.manifest = { status: res.status, json };
        } catch {
          /* unreachable host is an expected scan outcome */
        }
      })();
      const mcpPromise = (async () => {
        try {
          const res = await fetchWithNetworkRetry(`${root}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "user-agent": UA },
            body: initBody,
            redirect: "follow",
            signal: AbortSignal.timeout(TIMEOUT_MCP),
          });
          const payment = decodePaymentRequired(res.headers);
          const text = await res.text().catch(() => "");
          let bodyAccepts = null;
          if (!payment && res.status === 402) {
            try {
              const parsed = JSON.parse(text);
              bodyAccepts = cleanAccepts(parsed.accepts ?? parsed.paymentRequirements ?? []);
            } catch {
              /* not JSON */
            }
          }
          const status = res.status;
          out.mcp = {
            status,
            payment,
            bodyAccepts,
            contentType: (res.headers.get("content-type") ?? "").slice(0, 60),
            bodyHead: text.slice(0, 240),
          };
          called.set(mcpUrl, { status, kind: status === 402 ? "402" : status === 200 ? "200" : `http-${status}` });
        } catch (error) {
          out.mcp = { status: null, error: /timeout|abort/i.test(String(error)) ? "timeout" : "unreachable" };
          called.set(mcpUrl, { status: null, kind: /timeout|abort/i.test(String(error)) ? "timeout" : "unreachable" });
        }
      })();
      await Promise.all([manifestPromise, mcpPromise]);
      results.push(out);
      done += 1;
      if (done % 250 === 0) {
        console.error(`  hosts: ${done}/${hosts.length} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, hosts.length) }, worker));
  const endpoints = [];
  const probedUrls = new Set(called.keys());
  for (const { host, manifest, mcp } of results) {
    const manifestJson = manifest?.json ?? null;
    let manifestEndpoint = null;
    if (manifestJson) {
      const candidate = manifestJson.endpoint ?? manifestJson.url ?? manifestJson.mcp?.url ?? manifestJson.serverInfo?.endpoint ?? manifestJson.server?.url;
      if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) manifestEndpoint = normalizeUrl(candidate);
      else if (typeof candidate === "string" && candidate.startsWith("/")) manifestEndpoint = normalizeUrl(`https://${host}${candidate}`);
    }
    const manifestText = manifestJson ? JSON.stringify(manifestJson) : "";
    const manifestX402 = /x402|payTo|payment-required|accepts/i.test(manifestText);
    const manifestAccepts = manifestJson ? cleanAccepts(manifestJson.accepts ?? manifestJson.payment?.accepts ?? []) : [];
    const manifestName = manifestJson?.name ?? manifestJson?.serverInfo?.name ?? manifestJson?.server?.name ?? host;

    // A 402 on the initialize POST is the direct host-manifest x402 signal at /mcp.
    if (mcp?.status === 402 || mcp?.payment) {
      const accepts = mcp.payment?.accepts ?? mcp.bodyAccepts ?? [];
      endpoints.push({
        server: manifestName ?? host,
        url: normalizeUrl(`https://${host}/mcp`),
        transport: "streamable-http",
        accepts,
        priceUsd: priceFromAccepts(accepts),
        x402Basis: accepts.length > 0 ? "402 on POST /mcp initialize" : "402 on POST /mcp initialize (no parseable accepts)",
        date: DATE,
        sourceDate: readAt,
      });
    }
    if (manifestEndpoint) {
      const remoteProbe = called.get(manifestEndpoint);
      const isSelfMcp = manifestEndpoint === normalizeUrl(`https://${host}/mcp`);
      const hasX402 = manifestAccepts.length > 0 || (manifestX402 && !/auth["']?\s*:\s*\{\s*["']type["']\s*:\s*["']none/i.test(manifestText));
      if (hasX402 || remoteProbe?.status === 402) {
        endpoints.push({
          server: manifestName,
          url: manifestEndpoint,
          transport: cleanTransport(manifestJson.transport),
          accepts: manifestAccepts,
          priceUsd: priceFromAccepts(manifestAccepts),
          x402Basis: manifestAccepts.length > 0 ? "declared in /.well-known/mcp.json" : "manifest references x402",
          toolCount: Array.isArray(manifestJson.tools) ? manifestJson.tools.length : undefined,
          date: DATE,
          sourceDate: readAt,
        });
      }
      if (!isSelfMcp && !probedUrls.has(manifestEndpoint)) probedUrls.add(manifestEndpoint);
    }
  }
  return {
    source: "host-manifests",
    label: "Host manifests — /.well-known/mcp.json and /mcp",
    file: "host-manifests.json",
    readAt,
    readable: true,
    population: { hosts: hosts.length, files: population.files },
    counts: {
      hostsProbed: hosts.length,
      manifestsFound: results.filter((r) => r.manifest).length,
      mcp200: results.filter((r) => r.mcp?.status === 200).length,
      mcp402: results.filter((r) => r.mcp?.status === 402).length,
      endpoints: 0,
    },
    endpoints,
    _called: called,
  };
}

/** x402helper's server card at GET /mcp lists its tools (7 on 2026-12-15). Record them on its registry row. */
async function readX402HelperTools() {
  let lastError;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const card = await fetchJson("https://x402helper.xyz/mcp", 20_000, 1);
      if (!card || !Array.isArray(card.tools) || card.tools.length === 0) throw new Error("card has no tools array");
      return { name: card.name ?? "x402helper-mcp", tools: card.tools.map(String), transport: card.transport ?? "streamable-http" };
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
  throw new Error(`x402helper /mcp card unreadable — ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function attachHelperTools(registryEndpoints, hostEndpoints, helper) {
  if (!helper) return;
  for (const ep of registryEndpoints) {
    if (ep.url === "https://x402helper.xyz/mcp" || ep.server === "xyz.x402helper/mcp") {
      ep.tools = helper.tools;
      ep.toolCount = helper.tools.length;
      ep.x402Basis = `x402helper card (GET /mcp) lists ${helper.tools.length} tools; initialize answers without 402, its tools call paid x402 routes`;
    }
  }
  for (const ep of hostEndpoints) {
    if (ep.url === "https://x402helper.xyz/mcp") {
      ep.tools = helper.tools;
      ep.toolCount = helper.tools.length;
    }
  }
}

/* ------------------------------------------------------------------ merge */

function rowKey(url) {
  return normalizeUrl(url);
}

function mergeRows(sources, called) {
  const map = new Map();
  const sourceIds = sources.map((s) => s.source);
  const add = (sourceId, ep) => {
    const url = normalizeUrl(ep.url);
    if (!url) return;
    const key = url;
    let row = map.get(key);
    if (!row) {
      row = {
        server: ep.server ?? null,
        url,
        transport: cleanTransport(ep.transport),
        accepts: [],
        priceUsd: ep.priceUsd ?? null,
        x402Basis: ep.x402Basis ?? null,
        sources: [],
        sourceDates: {},
        date: ep.date ?? DATE,
        called: false,
        calledStatus: null,
        toolCount: ep.toolCount ?? null,
        tools: ep.tools ? [...ep.tools] : undefined,
        registryStatus: ep.registryStatus ?? undefined,
        probeNote: ep.probeNote ?? undefined,
        _acceptKeys: new Set(),
        _toolNames: new Set(ep.toolName ? [ep.toolName] : []),
      };
      map.set(key, row);
    }
    if (ep.server && (!row.server || row.server === new URL(url).hostname)) row.server = ep.server;
    if (!row.transport) row.transport = cleanTransport(ep.transport);
    if (ep.accepts) {
      for (const accept of ep.accepts) {
        const k = JSON.stringify(accept);
        if (row._acceptKeys.has(k)) continue;
        row._acceptKeys.add(k);
        row.accepts.push(accept);
      }
    }
    if (ep.priceUsd != null) row.priceUsd = row.priceUsd == null ? ep.priceUsd : Math.min(row.priceUsd, ep.priceUsd);
    if (Array.isArray(ep.tools) && ep.tools.length) {
      if (!row.tools) row.tools = [];
      for (const name of ep.tools) if (!row.tools.includes(name)) row.tools.push(name);
    }
    if (ep.toolName && !row._toolNames.has(ep.toolName)) row._toolNames.add(ep.toolName);
    if (ep.toolCount != null && (row.toolCount == null || ep.toolCount > row.toolCount)) row.toolCount = ep.toolCount;
    const currentGeneric =
      !row.x402Basis ||
      row.x402Basis.startsWith("official registry") ||
      row.x402Basis.startsWith("listed as type=mcp") ||
      row.x402Basis.startsWith("atlas MCP tools");
    if (ep.x402Basis && (ep.accepts?.length > 0 || currentGeneric)) row.x402Basis = ep.x402Basis;
    if (ep.registryStatus && !row.registryStatus) row.registryStatus = ep.registryStatus;
    if (ep.probeNote && !row.probeNote) row.probeNote = ep.probeNote;
    if (!row.sources.includes(sourceId)) row.sources.push(sourceId);
    row.sourceDates[sourceId] = ep.sourceDate ?? ep.date ?? DATE;
    if (ep.date && ep.date > row.date) row.date = ep.date;
    const call = called.get(url);
    if (call) {
      row.called = true;
      row.calledStatus = call.kind;
    }
  };
  for (const source of sources) {
    for (const ep of source.endpoints) add(source.source, ep);
  }
  const rows = [...map.values()].map((row, idx) => {
    const { _acceptKeys, _toolNames, ...clean } = row;
    clean.id = idx + 1;
    clean.sources.sort((a, b) => sourceIds.indexOf(a) - sourceIds.indexOf(b));
    clean.priceUsd = priceFromAccepts(clean.accepts) ?? clean.priceUsd ?? null;
    clean.price = clean.priceUsd == null ? null : Number(clean.priceUsd.toFixed(6));
    clean.transport = cleanTransport(clean.transport);
    clean.source = clean.sources[0] ?? null;
    const rankedAccepts = [...clean.accepts].sort((a, b) => {
      const av = amountToUsd(a.amount, a.asset) ?? Number.POSITIVE_INFINITY;
      const bv = amountToUsd(b.amount, b.asset) ?? Number.POSITIVE_INFINITY;
      return av - bv;
    });
    const primary = rankedAccepts[0] ?? null;
    clean.payTo = primary?.payTo ?? null;
    clean.amount = primary?.amount ?? null;
    clean.network = primary?.network ?? null;
    if (_toolNames && _toolNames.size > 0) {
      clean.tools = [...new Set([...(clean.tools ?? []), ..._toolNames])];
      clean.toolCount = Math.max(clean.toolCount ?? 0, clean.tools.length);
    }
    return clean;
  });
  rows.sort((a, b) => {
    const as = a.sources.length === 1 ? 1 : 0;
    const bs = b.sources.length === 1 ? 1 : 0;
    return bs - as || (a.server ?? "").localeCompare(b.server ?? "") || a.url.localeCompare(b.url);
  });
  return rows;
}

function buildIndex(sources, rows, extra) {
  const sourceIds = sources.map((s) => s.source);
  const rawBySource = Object.fromEntries(sources.map((s) => [s.source, s.endpoints.length]));
  const contribution = Object.fromEntries(sourceIds.map((id) => [id, rows.filter((r) => r.sources.includes(id)).length]));
  const combos = new Map();
  for (const row of rows) {
    if (row.sources.length < 2) continue;
    const key = [...row.sources].sort((a, b) => sourceIds.indexOf(a) - sourceIds.indexOf(b)).join(" + ");
    combos.set(key, (combos.get(key) ?? 0) + 1);
  }
  const overlapByCombo = [...combos.entries()].map(([sourcesKey, count]) => ({ sources: sourcesKey.split(" + "), count })).sort((a, b) => b.count - a.count);
  const called = rows.filter((r) => r.called).length;
  const bySource = {};
  for (const id of sourceIds) {
    const keeps = rows.filter((r) => r.sources.includes(id));
    bySource[id] = {
      sourceRows: rawBySource[id],
      uniqueRowsInSuperset: contribution[id],
      called: keeps.filter((r) => r.called).length,
      notCalled: keeps.filter((r) => !r.called).length,
    };
  }
  const sourceMeta = sources.map((s) => ({
    id: s.source,
    label: s.label,
    file: s.file,
    url: s.url ?? s.path ?? null,
    readAt: s.readAt,
    readable: s.readable,
    records:
      s.records ??
      s.totalRecords ??
      s.resources ??
      s.paginationTotal ??
      s.population?.hosts ??
      null,
    endpointsListed: s.endpoints.length,
    detail: Object.fromEntries(
      Object.entries(s).filter(([k]) => !["endpoints", "source", "label", "file", "readAt", "readable", "_called"].includes(k)),
    ),
  }));
  return {
    measuredAt: DATE,
    generatedAt: new Date().toISOString(),
    title: "The MCP x402 superset",
    note:
      "One dated list of MCP endpoints that accept x402 (or are listed as one) across host manifests, the official MCP registry's x402 matches, CDP and Circle discovery items with type=mcp, and the tools atlas's MCP tools. Deduped by endpoint URL. A listed endpoint is published, not probed; each row says whether our host-manifest pass called it.",
    sources: sourceMeta,
    counts: {
      totalRows: rows.length,
      multiSourceRows: rows.filter((r) => r.sources.length > 1).length,
      singleSourceRows: rows.filter((r) => r.sources.length === 1).length,
      called,
      notCalled: rows.length - called,
      withAccepts: rows.filter((r) => r.accepts.length > 0).length,
      registryStatuses: rows.reduce((acc, r) => {
        if (r.registryStatus) acc[r.registryStatus] = (acc[r.registryStatus] ?? 0) + 1;
        return acc;
      }, {}),
    },
    bySource,
    overlap: { byCombo: overlapByCombo },
    highlights: extra.highlights,
    rows,
  };
}

function buildHighlights(rows, registry) {
  const helperRow = rows.find((r) => r.url === "https://x402helper.xyz/mcp");
  const helperTools = helperRow?.tools ?? [];
  return {
    x402helper: helperRow
      ? { server: helperRow.server, url: helperRow.url, tools: helperTools, toolCount: helperTools.length }
      : null,
    officialRegistry: {
      totalRecords: registry.totalRecords,
      distinctServers: registry.distinctServers,
      latestServers: registry.latestServers,
      endpoints: registry.endpoints.length,
      examples: ["ai.firmbrain/x402-services", "ai.lattiq/x402-trading-signals", "ai.tensorfeed/x402-base-mcp"],
    },
  };
}

function loadSavedSources() {
  const files = ["host-manifests.json", "official-registry.json", "cdp-discovery.json", "circle-discovery.json", "tools-atlas.json"];
  const loaded = [];
  for (const file of files) {
    const full = join(OUT_DIR, file);
    if (!existsSync(full)) fail(`source ${file.replace(/\.json$/, "")} unreadable — missing ${full}`);
    try {
      const parsed = JSON.parse(readFileSync(full, "utf8"));
      if (!Array.isArray(parsed.endpoints)) throw new Error("no endpoints array");
      loaded.push(parsed);
    } catch (error) {
      fail(`source ${file.replace(/\.json$/, "")} unreadable — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return loaded;
}

function writeSnapshot(sources, index) {
  if (NO_WRITE) return;
  mkdirSync(OUT_DIR, { recursive: true });
  for (const source of sources) {
    const { _called, ...clean } = source;
    if (clean.source === "host-manifests") {
      clean.counts = { ...clean.counts, endpoints: clean.endpoints.length };
      clean.calledUrls = _called ? Object.fromEntries(_called) : (source.calledUrls ?? {});
    }
    writeFileSync(join(OUT_DIR, source.file), `${JSON.stringify(clean, null, 1)}\n`);
  }
  writeFileSync(join(OUT_DIR, "index.json"), `${JSON.stringify(index, null, 1)}\n`);
  mkdirSync(dirname(LIB_OUT), { recursive: true });
  writeFileSync(LIB_OUT, `${JSON.stringify(index, null, 1)}\n`);
}

async function main() {
  const started = Date.now();
  if (MERGE_ONLY) {
    const sources = loadSavedSources();
    const [hosts, registry, cdp, circle, atlas] = sources;
    try {
      const helper = await readX402HelperTools();
      attachHelperTools(registry.endpoints, hosts.endpoints, helper);
    } catch (error) {
      fail(`source x402helper-card unreadable — ${error instanceof Error ? error.message : String(error)}`);
    }
    const called = new Map(Object.entries(hosts.calledUrls ?? {}));
    const rows = mergeRows(sources, called);
    const extra = { highlights: buildHighlights(rows, registry) };
    const index = buildIndex(sources, rows, extra);
    writeSnapshot(sources, index);
    console.error(
      `mcp-x402-superset: merged saved sources — ${rows.length} unique endpoint(s) · overlap ${index.counts.multiSourceRows} · called ${index.counts.called}`,
    );
    return;
  }
  console.error("mcp-x402-superset: reading the sources");
  let atlas;
  let registry;
  let cdp;
  let circle;
  try {
    atlas = readAtlas();
  } catch (error) {
    fail(`source tools-atlas unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    registry = await readRegistry();
  } catch (error) {
    fail(`source mcp-registry unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    cdp = await readDiscovery({
      source: "cdp-discovery",
      label: "CDP x402 discovery — type=mcp",
      file: "cdp-discovery.json",
      base: CDP_BASE,
      pagesExpected: 600,
    });
  } catch (error) {
    fail(`source cdp-discovery unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    circle = await readDiscovery({
      source: "circle-discovery",
      label: "Circle x402 discovery — type=mcp",
      file: "circle-discovery.json",
      base: CIRCLE_BASE,
      pagesExpected: 200,
    });
  } catch (error) {
    fail(`source circle-discovery unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  let helper;
  try {
    helper = await readX402HelperTools();
  } catch (error) {
    fail(`source x402helper-card unreadable — ${error instanceof Error ? error.message : String(error)}`);
  }
  console.error(`mcp-x402-superset: x402helper /mcp card lists ${helper.tools.length} tool(s)`);
  const population = loadHostPopulation(registry, cdp, circle, atlas);
  console.error(`mcp-x402-superset: host-manifest scan over ${HOST_LIMIT > 0 ? Math.min(HOST_LIMIT, population.hosts.length) : population.hosts.length} hosts (concurrency ${CONCURRENCY})`);
  const hosts = await scanHosts(population);
  attachHelperTools(registry.endpoints, hosts.endpoints, helper);
  const called = new Map(hosts._called ?? []);
  const sources = [hosts, registry, cdp, circle, atlas];
  const rows = mergeRows(sources, called);
  const extra = { highlights: buildHighlights(rows, registry) };
  const index = buildIndex(sources, rows, extra);
  writeSnapshot(sources, index);
  console.error(
    `mcp-x402-superset: ${rows.length} unique endpoint(s) · ${Object.entries(index.bySource)
      .map(([id, s]) => `${id} ${s.sourceRows}→${s.uniqueRowsInSuperset}`)
      .join(" · ")} · overlap ${index.counts.multiSourceRows} · called ${index.counts.called} · ${((Date.now() - started) / 1000).toFixed(0)}s${NO_WRITE ? " (no write)" : ` → ${OUT_DIR.replace(ROOT + "/", "")}`}`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => fail(`unexpected failure — ${error instanceof Error ? error.stack ?? error.message : String(error)}`));
}
