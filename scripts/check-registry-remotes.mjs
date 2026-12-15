#!/usr/bin/env node
/**
 * Every published PayStage MCP server must name either a remote endpoint or why it is stdio-only.
 *
 * R364/#1251 measured `search=paystage` and found 11 entries, `packages` in 11 of 11 and
 * `remotes` in 0 of 11. Two facts were missed in that reading: the registry search matches
 * server NAMES only (so `search=paystage` returned only the frozen retired DNS entries
 * `xyz.paystage/*`), while the canonical OIDC entries under `io.github.base-buzz/*` already
 * carry the Streamable HTTP remote — `io.github.base-buzz/x402-payment-safety` since 0.8.14
 * (2026-11-18).
 *
 * The retired `xyz.paystage/*` namespace cannot be republished from this repo: its DNS proof
 * private key is not held here or in the vault, and .github/workflows/registry-dns.yml is
 * inert. A forced new listing under another name would duplicate the server, so it is not
 * done. What this check enforces instead is the invariant an agent needs:
 *
 *   every PayStage server on the registry (latest version per server) carries `remotes`,
 *   or has a stated reason it is stdio-only in registry/mcp-servers.json; and every local
 *   packages/*\/server.json follows the same rule so the next publish cannot regress it.
 *
 *   node scripts/check-registry-remotes.mjs             # structural + live registry
 *   node scripts/check-registry-remotes.mjs --offline   # structural only (no network)
 *   node scripts/check-registry-remotes.mjs --json
 *
 * Exit 0 clean (or network SKIP with structural rules passing) · 1 a violation · 2 unreadable input.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = join(ROOT, "registry/mcp-servers.json");
const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
const CANONICAL_REMOTE = { type: "streamable-http", url: "https://api.paystage.xyz/mcp" };
const CANONICAL_NAME = "io.github.base-buzz/x402-payment-safety";
const PAYSTAGE_NAMESPACES = ["io.github.base-buzz/", "xyz.paystage/"];
const MIN_REASON_CHARS = 20;

const isPayStageName = (name) => PAYSTAGE_NAMESPACES.some((prefix) => String(name).startsWith(prefix));

export function compareVersions(a, b) {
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

/** One entry per server name: the official isLatest flag first, then the highest version as fallback. */
export function latestByName(entries) {
  const latest = new Map();
  for (const entry of entries) {
    const server = entry?.server ?? entry;
    const name = server?.name;
    if (!name || !isPayStageName(name)) continue;
    const meta = entry?._meta?.["io.modelcontextprotocol.registry/official"];
    const candidate = { name, version: server.version ?? "0", server, entry, isLatest: Boolean(meta?.isLatest) };
    const current = latest.get(name);
    if (!current) {
      latest.set(name, candidate);
      continue;
    }
    if (candidate.isLatest && !current.isLatest) latest.set(name, candidate);
    else if (candidate.isLatest === current.isLatest && compareVersions(candidate.version, current.version) > 0) {
      latest.set(name, candidate);
    }
  }
  return latest;
}

function isHttpsUrl(value) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function validateRemoteList(remotes, label) {
  const problems = [];
  if (!Array.isArray(remotes) || remotes.length === 0) {
    problems.push(`${label}: remotes must be a non-empty array`);
    return problems;
  }
  for (const [index, remote] of remotes.entries()) {
    if (!remote || typeof remote !== "object") {
      problems.push(`${label}: remotes[${index}] is not an object`);
      continue;
    }
    if (!remote.type || typeof remote.type !== "string") problems.push(`${label}: remotes[${index}].type is missing`);
    if (!isHttpsUrl(remote.url)) problems.push(`${label}: remotes[${index}].url must be an https URL, got ${JSON.stringify(remote.url)}`);
  }
  return problems;
}

export function validateDeclaration(name, declaration) {
  const problems = [];
  if (!declaration || typeof declaration !== "object") return [`${name}: no declaration in registry/mcp-servers.json`];
  if (declaration.namespace !== undefined && declaration.namespace !== String(name).split("/")[0]) {
    problems.push(`${name}: declaration namespace ${JSON.stringify(declaration.namespace)} does not match the name`);
  }
  if (!/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/.test(name)) problems.push(`${name}: malformed server name`);
  if (declaration.transport === "remote") {
    problems.push(...validateRemoteList(declaration.remotes, `${name} declaration`));
    if (declaration.stdioOnlyReason !== undefined) problems.push(`${name}: declaration says remote but also carries stdioOnlyReason`);
  } else if (declaration.transport === "stdio-only") {
    const reason = typeof declaration.stdioOnlyReason === "string" ? declaration.stdioOnlyReason.trim() : "";
    if (reason.length < MIN_REASON_CHARS) {
      problems.push(`${name}: stdio-only declaration must state why (stdioOnlyReason ≥ ${MIN_REASON_CHARS} chars), got ${JSON.stringify(reason)}`);
    }
    if (Array.isArray(declaration.remotes) && declaration.remotes.length > 0) {
      problems.push(`${name}: declaration says stdio-only but lists remotes`);
    }
  } else {
    problems.push(`${name}: declaration transport must be "remote" or "stdio-only", got ${JSON.stringify(declaration.transport)}`);
  }
  return problems;
}

function manifestReason(server) {
  const publisher = server?._meta?.["io.modelcontextprotocol.registry/publisher-provided"];
  const reason = publisher?.stdioOnlyReason;
  return typeof reason === "string" ? reason.trim() : "";
}

/** Structural checks over packages/*\/server.json and the ledger. No network. */
export function checkLocalManifests(manifestFiles, ledger) {
  const problems = [];
  const servers = ledger?.servers;
  if (!servers || typeof servers !== "object") return ["registry/mcp-servers.json has no servers map"];
  for (const [name, declaration] of Object.entries(servers)) {
    problems.push(...validateDeclaration(name, declaration));
  }
  const seen = new Set();
  for (const file of manifestFiles) {
    let server;
    try {
      server = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      problems.push(`packages/${file}: cannot parse server.json — ${error.message}`);
      continue;
    }
    const rel = file.split(/[\\/]packages[\\/]/).pop();
    const name = server.name;
    seen.add(name);
    const declaration = servers[name];
    if (!declaration) {
      problems.push(`packages/${rel}: ${name} is not listed in registry/mcp-servers.json`);
      continue;
    }
    const hasRemotes = Array.isArray(server.remotes) && server.remotes.length > 0;
    if (hasRemotes) {
      problems.push(...validateRemoteList(server.remotes, `packages/${rel} (${name})`));
      if (declaration.transport !== "remote") problems.push(`packages/${rel} (${name}) has remotes but the ledger calls it ${declaration.transport}`);
      for (const remote of server.remotes ?? []) {
        const declared = (declaration.remotes ?? []).some((d) => d.type === remote?.type && d.url === remote?.url);
        if (!declared) problems.push(`packages/${rel} (${name}) remote ${remote?.type} ${remote?.url} is not listed in registry/mcp-servers.json`);
      }
    } else {
      if (declaration.transport !== "stdio-only") problems.push(`packages/${rel} (${name}) has no remotes but the ledger calls it ${declaration.transport}`);
      const reason = manifestReason(server);
      if (reason.length < MIN_REASON_CHARS) {
        problems.push(`packages/${rel} (${name}) has no remotes and no stated stdio-only reason in _meta (stdioOnlyReason ≥ ${MIN_REASON_CHARS} chars)`);
      }
    }
  }
  // An unpublished canonical entry in the ledger is allowed; a retired xyz entry has no manifest.
  for (const [name, declaration] of Object.entries(servers)) {
    if (isPayStageName(name) && declaration.status === undefined) {
      problems.push(`${name}: declaration has no status (canonical / canonical-legacy / canonical-unpublished / retired-dns-frozen)`);
    }
  }
  return problems;
}

/** Live registry check over the latest version of every PayStage server we found. */
export function evaluatePublishedServers(entries, ledger) {
  const problems = [];
  const notes = [];
  const servers = ledger?.servers ?? {};
  const latest = latestByName(entries);
  const summary = [];
  for (const [name, { version, server }] of latest.entries()) {
    const declaration = servers[name];
    if (!declaration) {
      problems.push(`${name}@${version} is on the registry but not in registry/mcp-servers.json`);
      continue;
    }
    problems.push(...validateDeclaration(name, declaration));
    const remotes = Array.isArray(server.remotes) ? server.remotes : [];
    if (remotes.length > 0) {
      problems.push(...validateRemoteList(remotes, `${name}@${version}`));
      if (declaration.transport !== "remote") {
        problems.push(`${name}@${version} carries remotes but the ledger calls it ${declaration.transport}`);
      }
      for (const remote of remotes) {
        const declared = (declaration.remotes ?? []).some((d) => d.type === remote?.type && d.url === remote?.url);
        if (!declared) problems.push(`${name}@${version} remote ${remote?.type} ${remote?.url} is not listed in registry/mcp-servers.json`);
      }
      summary.push({ name, version, transport: "remote", remotes });
    } else {
      if (declaration.transport !== "stdio-only") {
        problems.push(`${name}@${version} has no remotes but the ledger calls it ${declaration.transport}`);
      }
      const reason = declaration.stdioOnlyReason ?? manifestReason(server);
      if (typeof reason !== "string" || reason.trim().length < MIN_REASON_CHARS) {
        problems.push(`${name}@${version} has no remotes and no stated stdio-only reason`);
      }
      summary.push({ name, version, transport: "stdio-only", reason: typeof reason === "string" ? reason.trim() : null });
    }
  }
  const canonical = latest.get(CANONICAL_NAME);
  if (!canonical) {
    problems.push(`${CANONICAL_NAME} is absent from the registry — the canonical remote entry is the one agents must resolve`);
  } else {
    const has = (canonical.server.remotes ?? []).some((r) => r?.type === CANONICAL_REMOTE.type && r?.url === CANONICAL_REMOTE.url);
    if (!has) {
      problems.push(`${CANONICAL_NAME}@${canonical.version} does not carry the hosted remote ${CANONICAL_REMOTE.type} ${CANONICAL_REMOTE.url}`);
    }
  }
  return { problems, notes, summary, latest };
}

async function fetchSearch(query) {
  const url = `${REGISTRY}?search=${encodeURIComponent(query)}&limit=100`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { accept: "application/json", "user-agent": "PayStage-registry-remotes/1.0" },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for search=${query}`);
  const body = await response.json();
  return Array.isArray(body.servers) ? body.servers : [];
}

function parseArgs(argv) {
  const args = new Set(argv);
  return { offline: args.has("--offline"), json: args.has("--json") };
}

async function main() {
  const { offline, json } = parseArgs(process.argv.slice(2));
  let ledger;
  try {
    ledger = JSON.parse(readFileSync(LEDGER, "utf8"));
  } catch (error) {
    console.error(`registry-remotes: cannot read registry/mcp-servers.json — ${error.message}`);
    process.exit(2);
  }
  const packagesDir = join(ROOT, "packages");
  let dirs = [];
  try {
    dirs = readdirSync(packagesDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch (error) {
    console.error(`registry-remotes: cannot read packages/ — ${error.message}`);
    process.exit(2);
  }
  const manifestFiles = dirs.map((d) => join(packagesDir, d, "server.json")).filter((f) => existsSync(f));
  const problems = checkLocalManifests(manifestFiles, ledger);
  let networkSummary = "network comparison ran";
  let summary = [];
  let notes = [];

  if (offline) {
    networkSummary = "network comparison SKIPPED (--offline); live entries unverified";
  } else {
    try {
      const [canonicalEntries, paystageEntries] = await Promise.all([fetchSearch("io.github.base-buzz"), fetchSearch("paystage")]);
      const combined = [...canonicalEntries, ...paystageEntries];
      const live = evaluatePublishedServers(combined, ledger);
      problems.push(...live.problems);
      summary = live.summary;
      notes = live.notes;
      const paystageLatest = latestByName(paystageEntries);
      const remoteThere = [...paystageLatest.values()].filter((e) => (e.server.remotes ?? []).length > 0).length;
      if (paystageLatest.size > 0 && remoteThere === 0) {
        notes.push(
          `search=paystage returns ${paystageLatest.size} latest PayStage server(s), 0 with remotes: the registry searches names only, ` +
            `so the substring "paystage" matches the frozen retired xyz.paystage/* entries and never the canonical ` +
            `${CANONICAL_NAME} (which carries the remote and is found by search=io.github.base-buzz).`,
        );
      }
    } catch (error) {
      const reason = String(error?.message ?? error).slice(0, 120);
      networkSummary = `network comparison SKIPPED (${reason}); live entries unverified`;
      notes.push(networkSummary);
    }
  }

  if (json) {
    console.log(JSON.stringify({ ok: problems.length === 0, offline, manifestFiles: manifestFiles.length, summary, notes, problems }, null, 2));
  } else {
    for (const note of notes) console.log(`registry-remotes: note — ${note}`);
    for (const row of summary) {
      if (row.transport === "remote") {
        console.log(`remote     ${row.name}@${row.version}  ${row.remotes.map((r) => `${r.type} ${r.url}`).join(", ")}`);
      } else {
        console.log(`stdio-only ${row.name}@${row.version}  reason stated (${(row.reason ?? "").slice(0, 72)}…)`);
      }
    }
    if (problems.length > 0) {
      console.error(`\nregistry-remotes: FAIL — ${problems.length} problem(s)`);
      for (const problem of problems) console.error(`  · ${problem}`);
      process.exit(1);
    }
    console.log(`\nregistry-remotes: ok — ${manifestFiles.length} local manifest(s) and ${summary.length} published server(s) carry a remote or a stated stdio-only reason. ${networkSummary}.`);
  }
  process.exit(problems.length === 0 ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
