#!/usr/bin/env node
/**
 * watchtower-scan — one pass over the curated competitor registry (#1182).
 *
 * POLITENESS RULE, stated because this is a watcher and not a crawler:
 *   * one GET per registry URL per run (`--dry` included); the same URL is fetched once even when
 *     several registry rows point at it (the tier-3 Foundation rows deliberately share one page);
 *   * `robots.txt` is fetched at most once per origin and a disallowed path is skipped, not fetched;
 *   * a truthful User-Agent identifies the project, and no browser header, cookie, referrer or
 *     authentication is sent or spoofed;
 *   * no link following, no pagination, no retries beyond one request per URL, no ToS-gated page.
 *   A registry entry names the one page we may read. If a site wants us to stop, the entry is removed.
 *
 * What a run does:
 *   1. reads `apps/console/src/lib/competitors-registry.json` (cap 30, three tiers);
 *   2. fetches each active competitor's URL once, hashes the exact bytes with sha256;
 *   3. inserts a snapshot only when (competitor_id, url, sha256) is new — same sha means no row,
 *      and there is no UPDATE or PATCH path anywhere in this file;
 *   4. extracts semantic fragments (pricing, spec/version, changelog, dependency, endpoints,
 *      membership) and diffs them against the previous snapshot's fragments;
 *   5. appends one `competitor_changes` row per changed fragment with field/before/after and an
 *      A|B|C classification (A = dependency/tag/changelog we fetched, B = their own notes,
 *      C = third party, stored unverified and never asserted by the UI).
 *
 *   node scripts/watchtower-scan.mjs --dry
 *   node scripts/watchtower-scan.mjs --dry --fixture scripts/fixtures/watchtower.json
 *   node scripts/watchtower-scan.mjs                 # writes with SUPABASE_SERVICE_ROLE_KEY
 *
 * Exit: 0 ok · 1 one or more fetches failed · 2 not configured for a write / bad arguments.
 */
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  assertRegistryShape,
  planRun,
  sha256Bytes,
} from "./lib/watchtower.mjs";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_REGISTRY = resolve(REPO_ROOT, "apps/console/src/lib/competitors-registry.json");
const USER_AGENT = "paystage-watchtower/1.0 (+https://paystage.xyz)";
const TIMEOUT_MS = 15_000;
const SCANNABLE_CONTENT = /^(text\/|application\/(?:json|xml|javascript|xhtml\+xml))/i;

function parseArgs(argv) {
  const args = { dry: false, fixture: null, registry: DEFAULT_REGISTRY, limit: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry") args.dry = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--fixture") args.fixture = argv[++index] ?? null;
    else if (arg === "--registry") args.registry = resolve(argv[++index] ?? DEFAULT_REGISTRY);
    else if (arg === "--limit") args.limit = Number(argv[++index]);
    else if (arg === "--help" || arg === "-h") {
      console.log("usage: watchtower-scan [--dry] [--fixture <file>] [--registry <file>] [--limit N] [--json]");
      process.exit(0);
    } else {
      console.error(`unknown argument: ${arg}`);
      process.exit(2);
    }
  }
  return args;
}

async function readRegistry(path) {
  const registry = JSON.parse(await readFile(path, "utf8"));
  const errors = assertRegistryShape(registry);
  if (errors.length > 0) throw new Error(`registry is invalid:\n- ${errors.join("\n- ")}`);
  return registry;
}

/** Fetch one URL with the truthful UA and a hard timeout. One request; no retry. */
async function fetchOnce(url) {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/json,text/plain;q=0.9,*/*;q=0.1" },
  });
  const contentType = response.headers.get("content-type") ?? "";
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, ok: response.ok, contentType, bytes, text: bytes.toString("utf8") };
}

/**
 * robots.txt, fetched once per origin. A rule that disallows the path skips the page; an absent or
 * unreadable robots.txt is treated as no published restriction (the registry URL is one page, not a
 * crawl). `Allow` cannot override `Disallow` here on purpose: skipping is the safe direction.
 */
async function robotsAllows(url, cache) {
  const target = new URL(url);
  const origin = target.origin;
  if (!cache.has(origin)) {
    let disallow = [];
    try {
      const robots = await fetchOnce(`${origin}/robots.txt`);
      if (robots.ok) {
        let applies = false;
        for (const rawLine of robots.text.split(/\r?\n/)) {
          const line = rawLine.replace(/#.*/, "").trim();
          if (!line) continue;
          const [rawKey, ...rest] = line.split(":");
          const key = rawKey.trim().toLowerCase();
          const value = rest.join(":").trim();
          if (key === "user-agent") applies = value === "*";
          else if (applies && key === "disallow" && value) disallow.push(value);
        }
      }
    } catch {
      disallow = [];
    }
    cache.set(origin, disallow);
  }
  const disallow = cache.get(origin) ?? [];
  return !disallow.some((prefix) => target.pathname.startsWith(prefix));
}

function fixtureData(fixture, competitor, url) {
  if (!fixture) return null;
  const entry = fixture[url] ?? fixture[competitor.id];
  if (!entry) return null;
  if (typeof entry === "string") return { text: entry, contentType: "text/html" };
  return { text: entry.body ?? entry.text ?? "", contentType: entry.contentType ?? "text/html" };
}

function supabaseConfig() {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  return { base: base.replace(/\/$/, ""), key, configured: Boolean(base && key) };
}

async function rest(config, path, init = {}) {
  const response = await fetch(`${config.base}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: config.key,
      Authorization: `Bearer ${config.key}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`${init.method ?? "GET"} ${path} failed: ${response.status} ${await response.text()}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function readLatest(config, competitorIds) {
  const latest = new Map();
  for (const id of competitorIds) {
    const rows = await rest(
      config,
      `competitor_snapshots?competitor_id=eq.${encodeURIComponent(id)}&select=sha256,fragments,fetched_at,url&order=fetched_at.desc&limit=1`,
    );
    if (rows?.[0]) latest.set(id, rows[0]);
  }
  return latest;
}

/** Merge the registry into `competitors`. Safe to re-run: metadata only, never a snapshot. */
async function syncRegistry(config, registry) {
  const rows = registry.competitors.map((competitor) => ({
    id: competitor.id,
    host: competitor.host,
    name: competitor.name,
    tier: competitor.tier,
    cadences: competitor.cadences,
    owned_by: competitor.owned_by,
    properties: competitor.properties,
    active: competitor.active,
  }));
  await rest(config, "competitors?on_conflict=id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(rows),
  });
}

/** Insert snapshots with `ignore-duplicates`: the unique constraint is the de-duplication. */
async function insertSnapshots(config, snapshots) {
  if (snapshots.length === 0) return;
  await rest(config, "competitor_snapshots", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify(snapshots),
  });
}

async function insertChanges(config, changes) {
  if (changes.length === 0) return;
  await rest(config, "competitor_changes", {
    method: "POST",
    // The unique (competitor_id, field, snapshot_sha) makes a retried run idempotent. Changes are
    // written BEFORE the snapshot row on purpose: a crash between the two then re-plans and re-emits
    // (deduped) instead of marking the sha seen and losing the event forever.
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify(changes),
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const registry = await readRegistry(args.registry);
  const fixture = args.fixture ? JSON.parse(await readFile(resolve(args.fixture), "utf8")) : null;
  const active = registry.competitors.filter((competitor) => competitor.active);
  const selected = args.limit ? active.slice(0, args.limit) : active;

  const config = supabaseConfig();
  if (!args.dry && !config.configured) {
    console.error("not configured: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for a write");
    process.exit(2);
  }

  const latest = args.dry && !config.configured ? new Map() : await readLatest(config, selected.map((c) => c.id));
  const capturesByUrl = new Map();
  const failures = [];
  const robotsCache = new Map();
  const fetchedAt = new Date().toISOString();

  for (const competitor of selected) {
    if (capturesByUrl.has(competitor.url)) continue;
    const seeded = fixtureData(fixture, competitor, competitor.url);
    if (seeded) {
      capturesByUrl.set(competitor.url, {
        url: competitor.url,
        contentType: seeded.contentType,
        text: seeded.text,
        bytes: Buffer.from(seeded.text),
        fetchedAt,
      });
      continue;
    }
    if (!(await robotsAllows(competitor.url, robotsCache))) {
      failures.push({ id: competitor.id, url: competitor.url, reason: "robots.txt disallows this path" });
      continue;
    }
    try {
      const response = await fetchOnce(competitor.url);
      if (!response.ok) {
        failures.push({ id: competitor.id, url: competitor.url, reason: `HTTP ${response.status}` });
        continue;
      }
      if (response.contentType && !SCANNABLE_CONTENT.test(response.contentType)) {
        failures.push({ id: competitor.id, url: competitor.url, reason: `unsupported content-type ${response.contentType}` });
        continue;
      }
      capturesByUrl.set(competitor.url, {
        url: competitor.url,
        contentType: response.contentType,
        text: response.text,
        bytes: response.bytes,
        fetchedAt,
      });
    } catch (error) {
      failures.push({ id: competitor.id, url: competitor.url, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  const captures = new Map();
  for (const competitor of selected) {
    const capture = capturesByUrl.get(competitor.url);
    if (!capture) continue;
    captures.set(competitor.id, {
      ...capture,
      sha256: sha256Bytes(capture.bytes),
    });
  }

  const plan = planRun({ registry: selected, captures, latest, now: fetchedAt });

  if (!args.dry) {
    await syncRegistry(config, registry);
    await insertChanges(config, plan.changes);
    await insertSnapshots(config, plan.snapshots);
  }

  const summary = {
    schema: "paystage-competitors-scan/v1",
    dry: args.dry,
    fetchedAt,
    registry: {
      competitors: registry.competitors.length,
      active: active.length,
      scanned: selected.length,
      tiers: {
        1: registry.competitors.filter((c) => c.tier === 1).length,
        2: registry.competitors.filter((c) => c.tier === 2).length,
        3: registry.competitors.filter((c) => c.tier === 3).length,
      },
    },
    snapshots: plan.snapshots.length,
    changes: plan.changes.length,
    unchanged: plan.unchanged.length,
    failures,
    planned: args.dry
      ? {
          snapshots: plan.snapshots.map(({ competitor_id, url, sha256 }) => ({ competitor_id, url, sha256 })),
          changes: plan.changes,
        }
      : undefined,
  };

  if (args.json) console.log(JSON.stringify(summary, null, 2));
  else {
    console.log(
      `watchtower${args.dry ? " (dry)" : ""}: ${summary.registry.scanned} scanned · ` +
        `${summary.snapshots} new snapshot(s) · ${summary.changes} change(s) · ${summary.unchanged} unchanged · ` +
        `${failures.length} failure(s)`,
    );
    for (const failure of failures) console.log(`  skip ${failure.id}: ${failure.reason}`);
    if (args.dry) {
      for (const snapshot of plan.snapshots) console.log(`  + snapshot ${snapshot.competitor_id} ${snapshot.sha256.slice(0, 12)}`);
      for (const change of plan.changes) {
        console.log(`  + change ${change.competitor_id} ${change.field} (${change.classification}) ${change.before ?? "absent"} → ${change.after ?? "absent"}`);
      }
    }
  }

  process.exit(failures.length > 0 ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
