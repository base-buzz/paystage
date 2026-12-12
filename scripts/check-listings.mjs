#!/usr/bin/env node
/**
 * Listing freshness: does each distribution surface still describe the server we ship?
 *
 * The site said nine tools while mcp.so listed one, and nothing noticed. Every directory is a copy of
 * a copy, and the copies do not update themselves in step — some crawl our README, some are manual,
 * some are a PR nobody merged yet.
 *
 *   node scripts/check-listings.mjs            # report
 *   node scripts/check-listings.mjs --json
 *
 * It can only DETECT. Which of these we can push ourselves is in the output per entry, because
 * "stale" and "fixable by us" are different facts and conflating them wastes a cycle.
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { REGISTRY_ORIGIN, latestVersionFromListing, registryUrl } from "./lib/registry.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function expectedTools() {
  const src = readFileSync(join(ROOT, "packages/mcp/src/tools.ts"), "utf8");
  const block = src.slice(src.indexOf("export const TOOL_NAMES"), src.indexOf("] as const", src.indexOf("export const TOOL_NAMES")));
  return [...block.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
}

const tools = expectedTools();

/**
 * The inventory is the source of truth: `ops/docs/state/distribution.json`.
 *
 * A hardcoded list here meant the checker and the record could disagree — the checker would pass
 * while a surface we had forgotten about stayed stale. It now reads the inventory, so adding a
 * surface is a data edit and forgetting one shows up as a missing row rather than as silence.
 */
const INVENTORY = process.env.PAYSTAGE_DISTRIBUTION ?? '/work/ops/docs/state/distribution.json';

function loadInventory() {
  try {
    const raw = readFileSync(INVENTORY, 'utf8');
    return JSON.parse(raw).surfaces ?? [];
  } catch {
    return null;
  }
}

/**
 * Surfaces we can read anonymously.
 *
 * `mode` is the point. A tool-name grep is only meaningful where the surface lists tool names.
 * The npm registry documents and the MCP registry's search payload do not, so grepping them produced
 * "0/9" on the first run — a false positive that would have sent someone to republish a package that
 * was already correct. Those surfaces are checked for version alignment instead.
 */
const SURFACES = [
  { name: "npm @paystage/mcp", url: "https://registry.npmjs.org/@paystage%2Fmcp/latest", mode: "json-version", owner: "us — publish a version" },
  /**
   * The **exact entry**, read as a membership test on the listing (#620, #1090).
   *
   * This surface used to read `…/v0/servers/{name}/versions`, which 404s when the name is not there —
   * and that 404 is the trap: **a deleted name and a never-listed name return the same 404**, so it
   * cannot answer "does this exist". The listing is the crawl's own index: we ask for it with
   * `include_deleted=true` (a withdrawn server is a tombstone the default view omits), filter to the
   * exact `server.name`, and treat "not in the listing" as *unknown/not current*, never as "never
   * existed". The same rule is applied to the inventory-driven URL below.
   */
  { name: "MCP registry (remote entry)", url: `https://${REGISTRY_ORIGIN}/v0/servers?search=io.github.base-buzz%2Fx402-payment-safety&limit=100&include_deleted=true`, mode: "json-version", owner: "us — mcp-publisher" },
  { name: "mcp.so", url: "https://mcp.so/servers/paystage-6d8a8f", mode: "names", owner: "them — /submit, or wait for a crawl" },
  { name: "Glama", url: "https://glama.ai/mcp/servers/base-buzz/paystage", mode: "names", owner: "them — crawls the registry" },
  { name: "GitHub README", url: "https://raw.githubusercontent.com/base-buzz/paystage/main/README.md", mode: "names", owner: "us — commit" },
];

async function fetchText(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { "user-agent": "PayStage-listing-check/1.0" } });
    if (!res.ok) return { text: null, status: res.status };
    return { text: await res.text(), status: res.status };
  } catch (err) {
    return { text: null, status: String(err.message ?? err).slice(0, 60) };
  }
}

const inventory = loadInventory();
const fromInventory = (inventory ?? [])
  .filter((s) => s.probe && s.probe.type !== "none" && s.url)
  .map((s) => ({
    name: s.name,
    // `probe.url` when the machine-readable endpoint differs from the page a reader should visit: npm's human page 403s a
    // scraper, while the registry JSON answers — and the copy check compares the human URL against README and lander.
    // Every registry request is normalised through `registryUrl`: tombstones are requested, and a `status=` filter throws
    // because the API ignores it and returns the unfiltered list.
    url: registryUrl(s.probe?.url ?? s.url),
    mode:
      s.probe.type === "names" ? "names"
      : s.probe.type === "npm-version" ? "json-version"
      : s.probe.type === "pr" ? "pr"
      : "http",
    pr: s.probe.type === "pr" ? s.probe : undefined,
    owner: s.owner === "us" ? "us" : s.owner === "operator" ? "the operator" : "them",
    state: s.state,
  }));

const rows = [];
/**
 * Falling back to the five hardcoded surfaces is a degradation, not a pass.
 *
 * The inventory is the only list that can notice a surface we forgot; the 2026-11-28 deletion removed it, and this script
 * then went green while mcp.so read 3/10, LobeHub 4 tools and x402scan 2/10 — nine surfaces unchecked, a clean report. The
 * check still runs (five surfaces are better than none) but it says out loud what it could not see.
 */
const degraded = fromInventory.length === 0;
const surfaces = degraded ? SURFACES : fromInventory;
if (degraded) {
  console.error(
    `listings: DEGRADED — no inventory at ${INVENTORY}; checking ${SURFACES.length} hardcoded surface(s). Every other listing is UNCHECKED, so a green result below is not clearance.`,
  );
}
for (const surface of surfaces) {
  const { text, status } = await fetchText(surface.url);
  if (text === null) {
    rows.push({ ...surface, found: null, status, note: "unreadable" });
    continue;
  }
  if (surface.mode === "pr") {
    // A pull request is not a listing: grepping its page for tool names measured the wrong thing and
    // reported twelve stale rows that were simply open PRs awaiting review. The meaningful state is
    // whether it is still open.
    let state = null;
    try {
      const out = execFileSync("gh", ["api", `repos/${surface.pr.repo}/pulls/${surface.pr.number}`, "--jq", ".state"], {
        encoding: "utf8", timeout: 30_000,
      }).trim();
      state = out;
    } catch (err) {
      rows.push({ ...surface, found: null, status: "unreadable", note: String(err).slice(0, 60) });
      continue;
    }
    const merged = state === "closed" ? "closed-or-merged" : state.toLowerCase();
    rows.push({
      ...surface,
      found: state === "open" ? tools.length : 0,
      status: state,
      note: `PR ${merged} (#${surface.pr.number})`,
    });
    continue;
  }

  if (surface.mode === "json-version") {
    // Version alignment only: these payloads do not carry tool names, so a name count here would be
    // measuring the wrong thing and reporting a false failure.
    let version = null;
    let absentFromListing = false;
    try {
      const parsed = JSON.parse(text);
      if (surface.url.includes(REGISTRY_ORIGIN)) {
        // Membership in the listing, not a by-name 404. Deleted rows are excluded from the *current*
        // version answer; a missing row says "not in this listing", never "never listed".
        version = latestVersionFromListing(parsed, "io.github.base-buzz/x402-payment-safety");
        absentFromListing = version === null;
      } else {
        const versions = (parsed.servers ?? []).map((x) => x?.server?.version).filter(Boolean);
        version = parsed.version ?? (versions.length ? versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1) : null);
      }
    } catch {}
    const local = JSON.parse(readFileSync(join(ROOT, "packages/mcp/package.json"), "utf8")).version;
    const aligned = version === local;
    rows.push({
      ...surface,
      found: aligned ? tools.length : 0,
      status,
      note: aligned
        ? `version ${version} aligned`
        : absentFromListing
          ? "no live entry in the registry listing — it is either deleted or was never listed, and the registry cannot tell them apart"
          : `version ${version ?? "?"} vs local ${local}`,
    });
    continue;
  }

  /**
   * `http` mode asserts reachability, not tool names.
   *
   * It fell through to the name grep, so a surface declared `{type: "http", expect: 200}` was scored on how many tool
   * identifiers appeared in its HTML — paystage.xyz reported 9/10 for exactly that reason. Reachability and content
   * coverage are different questions; the lander's tool coverage is already checked by check-claims, which compares the
   * page's list against the registry.
   */
  if (surface.mode === "http") {
    const expected = surface.state === "live" ? 200 : null;
    const ok = expected === null ? status < 400 : status === expected;
    rows.push({ ...surface, found: ok ? tools.length : 0, status, note: ok ? `HTTP ${status}` : `HTTP ${status}, expected ${expected}` });
    continue;
  }

  const found = tools.filter((t) => text.includes(t));
  const missing = tools.filter((t) => !text.includes(t));
  rows.push({
    ...surface,
    found: found.length,
    missing,
    status,
    note: found.length === tools.length ? "current" : `missing ${missing.length}: ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? "…" : ""}`,
  });
}

// The lander check: every surface marked `surfaceOnLander` must be discoverable from paystage.xyz.
//
// It exists because the AI SDK shipped as a package with a docs page and the lander never mentioned
// it — zero references. A listing nobody can find from our own front page is a listing for people who
// were already looking.
let landerReport = null;
if (process.argv.includes("--lander") || true) {
  const landerUrl = process.env.PAYSTAGE_LANDER ?? "https://paystage.xyz";
  const surfaces = (loadInventory() ?? []).filter((x) => x.surfaceOnLander);
  if (surfaces.length > 0) {
    try {
      const res = await fetch(landerUrl, { signal: AbortSignal.timeout(20_000) });
      const html = await res.text();
      const missing = surfaces.filter((x) => {
        const host = new URL(x.url).host.replace(/^www\./, "");
        return !html.includes(host);
      });
      landerReport = { checked: surfaces.length, missing: missing.map((x) => x.name) };
    } catch (err) {
      landerReport = { checked: surfaces.length, missing: [], error: String(err).slice(0, 60) };
    }
  }
}

const stale = rows.filter((r) => r.found !== null && r.found < tools.length);
const payload = { tools: tools.length, at: new Date().toISOString(), stale: stale.length, rows };

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(payload, null, 2));
} else {
  for (const r of rows) {
    const mark = r.found === null ? "??" : r.found === tools.length ? "ok" : "STALE";
    console.log(`${mark.padEnd(6)} ${r.name.padEnd(28)} ${r.found ?? "-"}/${tools.length}  ${r.note}`);
    if (r.found !== null && r.found < tools.length) console.log(`       → ${r.owner}`);
  }
  if (landerReport) {
    if (landerReport.error) {
      console.log(`\nlander: unreadable (${landerReport.error})`);
    } else if (landerReport.missing.length === 0) {
      console.log(`\nlander: all ${landerReport.checked} recorded surfaces are linked from paystage.xyz`);
    } else {
      console.log(`\nlander: ${landerReport.missing.length} of ${landerReport.checked} recorded surfaces are NOT linked from paystage.xyz:`);
      for (const name of landerReport.missing) console.log(`  - ${name}`);
    }
  }
  console.log(`\n${stale.length} stale of ${rows.length} readable surfaces (${tools.length} tools expected)`);
}
const landerOk = !landerReport || landerReport.missing.length === 0;
process.exit(stale.length === 0 && landerOk ? 0 : 1);
