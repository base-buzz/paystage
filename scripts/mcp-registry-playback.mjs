#!/usr/bin/env node
/**
 * Play back a registry entry: call the hosted endpoint named in its `remotes`, with no package installed.
 *
 * Done-when #1251 asks that "the played-back entry can be called by a client that has never
 * installed the package". This script is that client: it imports only Node built-ins, reads
 * the registry entry (live `xyz.paystage/mcp` by default, or `--entry <file>` for a saved
 * playback fixture), takes the Streamable HTTP remote from `remotes`, and speaks MCP
 * `initialize` -> `tools/list` -> `tools/call` over raw fetch. It never resolves or imports
 * `@paystage/mcp`.
 *
 *   node scripts/mcp-registry-playback.mjs                         # live search=paystage compatibility entry
 *   node scripts/mcp-registry-playback.mjs --name io.github.base-buzz/x402-payment-safety
 *   node scripts/mcp-registry-playback.mjs --entry registry/entries/io.github.base-buzz-x402-payment-safety.json
 *   node scripts/mcp-registry-playback.mjs --json
 *
 * Exit 0 every check passed · 1 a protocol/value check failed · 2 the entry or endpoint could not be read.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const DEFAULT_NAME = "xyz.paystage/mcp";
const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
const DRAINER = "0x6160000000000000000000000000000000003757";
const TREASURY = "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE";
const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const TIMEOUT_MS = 20_000;

const policy = {
  version: 1,
  max_amount: { value: "5", asset: "USDC", decimals: 6 },
  allowed_pay_to: [TREASURY],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const drainerChallenge = {
  x402Version: 2,
  accepts: [{ scheme: "exact", network: "eip155:8453", amount: "2000", asset: USDC, payTo: DRAINER, maxTimeoutSeconds: 300 }],
};

function parseArgs(argv) {
  const out = { entry: null, name: DEFAULT_NAME, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--entry" && argv[i + 1]) {
      out.entry = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--entry=")) out.entry = arg.slice("--entry=".length);
    else if (arg === "--name" && argv[i + 1]) {
      out.name = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--name=")) out.name = arg.slice("--name=".length);
    else if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: node scripts/mcp-registry-playback.mjs [--name <registry-server-name>] [--entry <registry-entry.json>] [--json]");
      process.exit(0);
    } else {
      console.error(`mcp-registry-playback: unknown argument ${arg}`);
      process.exit(2);
    }
  }
  return out;
}

function compareVersions(a, b) {
  const pa = String(a).split(/[.-]/);
  const pb = String(b).split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? "0";
    const y = pb[i] ?? "0";
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** Accept a version-detail response, a raw server detail, or a servers list (latest wins). */
export function entryServer(body) {
  if (body?.server) return body.server;
  if (body?.name && (body.version || body.remotes || body.packages)) return body;
  const list = Array.isArray(body?.servers) ? body.servers : null;
  if (!list || list.length === 0) return null;
  let best = null;
  for (const item of list) {
    const server = item?.server ?? item;
    if (!server?.name) continue;
    if (!best) {
      best = server;
      continue;
    }
    const bestLatest = Boolean(best._meta?.["io.modelcontextprotocol.registry/official"]?.isLatest);
    const itemLatest = Boolean(item?._meta?.["io.modelcontextprotocol.registry/official"]?.isLatest);
    if (itemLatest && !bestLatest) best = server;
    else if (itemLatest === bestLatest && compareVersions(server.version ?? "0", best.version ?? "0") > 0) best = server;
  }
  return best;
}

async function loadServer({ entry, name }) {
  if (entry) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(entry, "utf8"));
    } catch (error) {
      throw new Error(`cannot read --entry ${entry}: ${error.message}`);
    }
    const server = entryServer(parsed);
    if (!server) throw new Error(`--entry ${entry} holds no MCP server entry`);
    return { server, source: entry };
  }
  const url = `${REGISTRY}/${encodeURIComponent(name)}/versions/latest`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": "PayStage-mcp-playback/1.0" },
  });
  if (!response.ok) throw new Error(`registry answered HTTP ${response.status} for ${url}`);
  const body = await response.json();
  const server = entryServer(body);
  if (!server) throw new Error("registry entry has no server detail");
  return { server, source: url };
}

export function parseRpcBody(text) {
  const trimmed = String(text ?? "").trim();
  const lines = trimmed.split(/\r?\n/);
  const contentLines = lines.filter((line) => line.trim() !== "" && !line.startsWith(":"));
  if (contentLines.length > 0 && (contentLines[0].startsWith("event:") || contentLines[0].startsWith("data:"))) {
    // SSE: comment lines (`: keepalive`) are ignored; events are separated by blank lines and
    // their data lines are concatenated before JSON parsing, as the SSE stream format specifies.
    const events = [];
    let dataLines = [];
    const flush = () => {
      if (dataLines.length > 0) events.push(dataLines.join(""));
      dataLines = [];
    };
    for (const line of lines) {
      if (line.trim() === "") {
        flush();
        continue;
      }
      if (line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
        continue;
      }
      if (line.startsWith("event:") || line.startsWith("id:") || line.startsWith("retry:")) continue;
    }
    flush();
    let firstParsed = null;
    let firstError = null;
    for (const payload of events) {
      try {
        const parsed = JSON.parse(payload);
        if (parsed && typeof parsed === "object" && ("result" in parsed || "error" in parsed)) return parsed;
        if (firstParsed === null) firstParsed = parsed;
      } catch (error) {
        if (firstError === null) firstError = error;
      }
    }
    if (firstParsed !== null) return firstParsed;
    if (firstError !== null) throw firstError;
    throw new Error("SSE response body carried no data: line");
  }
  return JSON.parse(trimmed);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let server;
  let source;
  try {
    ({ server, source } = await loadServer(args));
  } catch (error) {
    console.error(`mcp-registry-playback: ${String(error?.message ?? error).slice(0, 240)}`);
    process.exit(2);
  }

  const remotes = Array.isArray(server.remotes) ? server.remotes : [];
  const remote = remotes.find((r) => r?.type === "streamable-http" && typeof r.url === "string" && /^https:\/\//.test(r.url));
  if (!remote) {
    const found = remotes.map((r) => `${r?.type ?? "?"} ${r?.url ?? "?"}`).join(", ") || "none";
    const out = {
      ok: false,
      entry: { name: server.name, version: server.version, source },
      error: `entry carries no https streamable-http remote (found: ${found})`,
      checks: [],
    };
    if (args.json) console.log(JSON.stringify(out, null, 2));
    else console.error(`mcp-registry-playback: ${out.error}`);
    process.exit(1);
  }

  const endpoint = remote.url;
  const headers = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "x-paystage-source": "our-probe",
  };
  let sessionId = null;
  const checks = [];
  const record = (name, ok, detail) => checks.push({ name, ok, detail });

  async function rpc(method, params, id) {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { ...headers, ...(sessionId ? { "mcp-session-id": sessionId } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const sid = response.headers.get("mcp-session-id");
    if (sid) sessionId = sid;
    const text = await response.text();
    if (id === undefined) {
      if (!response.ok) throw new Error(`${method} answered HTTP ${response.status}`);
      return null;
    }
    if (!response.ok) throw new Error(`${method} answered HTTP ${response.status}: ${text.slice(0, 120)}`);
    const json = parseRpcBody(text);
    if (json.error) throw new Error(`${method} error: ${JSON.stringify(json.error).slice(0, 160)}`);
    return json.result;
  }

  try {
    const init = await rpc(
      "initialize",
      {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "paystage-registry-playback", version: "1" },
      },
      1,
    );
    record("initialize", Boolean(init?.serverInfo?.name), `server=${init?.serverInfo?.name ?? "?"} v${init?.serverInfo?.version ?? "?"}`);

    await rpc("notifications/initialized", undefined);

    const tools = await rpc("tools/list", {}, 2);
    const names = (tools?.tools ?? []).map((t) => t.name);
    record("tools/list", names.includes("evaluate_mcp_payment"), `${names.length} tool(s)`);

    const call = await rpc(
      "tools/call",
      { name: "evaluate_mcp_payment", arguments: { payment_required: drainerChallenge, policy } },
      3,
    );
    const text = call?.content?.[0]?.text ?? "";
    let verdict = null;
    try {
      verdict = JSON.parse(text);
    } catch {
      /* reported below */
    }
    record("tools/call returns a verdict", verdict !== null, verdict ? `decision=${verdict.decision}` : "unparseable");
    record("refuses a known drainer", verdict?.decision === "do_not_pay", `decision=${verdict?.decision ?? "missing"}`);
    record(
      "drainer denial names the address",
      JSON.stringify(verdict?.reasons ?? "").toLowerCase().includes(DRAINER.slice(2, 10).toLowerCase()),
      String(verdict?.reasons?.[0] ?? "").slice(0, 80),
    );
  } catch (error) {
    record("reachable", false, String(error?.message ?? error).slice(0, 180));
  }

  const failed = checks.filter((c) => !c.ok);
  const out = {
    ok: failed.length === 0,
    entry: { name: server.name, version: server.version, source },
    remote: { type: remote.type, url: remote.url },
    client: "raw fetch in scripts/mcp-registry-playback.mjs; no @paystage package imported or installed",
    endpoint,
    checks,
  };
  if (args.json) {
    console.log(JSON.stringify(out, null, 2));
  } else {
    console.log(`entry: ${out.entry.name}@${out.entry.version} (${source})`);
    console.log(`remote: ${remote.type} ${remote.url}`);
    for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name.padEnd(32)} ${c.detail}`);
    console.log(failed.length === 0 ? "\nplayback: ok" : `\nplayback: ${failed.length} failed`);
  }
  process.exit(failed.length === 0 ? 0 : checks[0]?.name === "reachable" ? 2 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
