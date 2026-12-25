#!/usr/bin/env node
/**
 * The daily external-arrival tripwire (#1201).
 *
 * Reports one of three states across the six owned surfaces:
 *
 *   exit 0   `no external signal yet` — every surface's instrument answered and returned zero
 *   exit 10  `EXTERNAL SIGNAL` — the earliest hit, with its surface, evidence row, time and next lane;
 *            the hit opens an incident row (Supabase `incidents`, or a local JSONL ledger)
 *   exit 2   `not measured` — no hit, but at least one instrument is missing/unreadable; never read as zero
 *   exit 11  `EXTERNAL SIGNAL` — a hit was found but its incident row could not be opened; never silent
 *
 * Usage:
 *   node scripts/check-external-signal.mjs
 *   /work/ops/bin/with-secret supabase node scripts/check-external-signal.mjs
 *   node scripts/check-external-signal.mjs --fixture scripts/fixtures/external-signal-today.json
 *   node scripts/check-external-signal.mjs --fixture f.json --incident-log /tmp/incidents.jsonl
 *   node scripts/check-external-signal.mjs --dry-run --json
 *
 * Live mode reads the Supabase REST tables the existing instruments own: `faucet_drips`,
 * `vouchguard_passes` (holder_address), `events` (intel402), `arena_beacons` and `mint_requests` (mint402,
 * compared with the published own-mint-run list because the table stores no runner
 * provenance). `402board.com`'s per-path pageview / directory.json read log has no
 * instrument today (the live seller page is `/seller/<address>`; `/p/<address>` answers 404)
 * and is reported `not measured` with the exact missing signal named.
 *
 * Excluded by construction on every run: `dev-loadgen`, `our-probe`, `operator-agent`
 * (and their legacy stored spellings). Our own traffic is never an external signal.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  EXCLUDED_BY_CONSTRUCTION,
  OWN_PROVENANCE_LABELS,
  SURFACES,
  buildIncidentRow,
  evaluateExternalSignals,
  formatReport,
  toIncidentApiRow,
} from "./lib/external-signal.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FAUCET_OWN = join(ROOT, "data/external-signal/own-faucet-addresses.json");
const DEFAULT_OWN_MINT_RUNS = join(ROOT, "data/external-signal/own-mint-runs.json");
const DEFAULT_KNOWN_PAYERS = join(ROOT, "data/payments/known-payers.json");
const DEFAULT_INCIDENT_LOG = join(ROOT, "docs/state/external-signal-incidents.jsonl");
const TIMEOUT_MS = 30_000;
const PAGE_LIMIT = 50_000;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : null;
};
const has = (name) => args.includes(name);

if (has("--help") || has("-h")) {
  console.log(
    "usage: check-external-signal.mjs [--fixture FILE] [--now ISO] [--dry-run] [--no-incident] " +
      "[--incident-log FILE] [--known-payers FILE] [--json]\n" +
      "exit: 0 no external signal yet (all measured) · 10 external signal (earliest reported, incident opened) · 11 signal but incident failed · 2 not measured\n",
  );
  process.exit(0);
}

function readJsonFile(path, label) {
  try {
    return JSON.parse(readFileSync(resolve(path), "utf8"));
  } catch (error) {
    console.error(`external-signal: cannot read ${label} at ${path} — ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
}

function ownAddressesFromFiles() {
  const addresses = [];
  const knownPath = flag("--known-payers") ?? DEFAULT_KNOWN_PAYERS;
  if (existsSync(resolve(knownPath))) {
    const known = readJsonFile(knownPath, "known payers");
    for (const row of known.addresses ?? known.payers ?? []) {
      const address = typeof row === "string" ? row : row?.address;
      if (address) addresses.push(address);
    }
  }
  if (existsSync(DEFAULT_FAUCET_OWN)) {
    const faucet = readJsonFile(DEFAULT_FAUCET_OWN, "own faucet addresses");
    for (const row of faucet.addresses ?? []) {
      const address = typeof row === "string" ? row : row?.address;
      if (address) addresses.push(address);
    }
  }
  return addresses;
}

function ownMintRunsFromFiles() {
  const runs = [];
  if (existsSync(DEFAULT_OWN_MINT_RUNS)) {
    const own = readJsonFile(DEFAULT_OWN_MINT_RUNS, "own mint runs");
    for (const row of own.runs ?? own.ids ?? []) {
      const id = typeof row === "string" ? row : row?.id ?? row?.run;
      if (id) runs.push(String(id));
    }
  }
  return runs;
}

function supabaseConfig() {
  const url = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return url !== "" && key !== "" ? { url: url.replace(/\/+$/, ""), key } : null;
}

async function restGet(config, query) {
  try {
    const res = await fetch(`${config.url}/rest/v1/${query}`, {
      headers: { apikey: config.key, authorization: `Bearer ${config.key}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}: ${text.replace(/\s+/g, " ").slice(0, 240)}` };
    }
    const body = JSON.parse(text);
    if (!Array.isArray(body)) return { ok: false, error: "response was not an array" };
    return { ok: true, rows: body };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function readLiveSurfaces(config) {
  const missingReason = "Supabase credentials not set — set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY";
  const source = (query, label) => {
    if (!config) return Promise.resolve({ ok: false, error: missingReason });
    return restGet(config, query).then((result) => ({ ...result, label }));
  };

  const [faucet, passes, intel, pump, mints] = await Promise.all([
    source(`faucet_drips?select=id,address,amount_usdc::text,tx_hash,created_at&order=created_at.asc&limit=${PAGE_LIMIT}`, "faucet_drips"),
    source(`vouchguard_passes?select=id,holder_address,created_at&order=created_at.asc&limit=${PAGE_LIMIT}`, "vouchguard_passes"),
    source(`events?select=id,ts,tool,decision,source,caller_provenance,amount_usdc::text,payer&tool=like.intel402*&order=ts.asc&limit=${PAGE_LIMIT}`, "events (intel402)"),
    source(`arena_beacons?select=id,player,wallet,agent_key,created_at&order=created_at.asc&limit=${PAGE_LIMIT}`, "arena_beacons"),
    source(
      `mint_requests?select=id,created_at,source_url,final_url,endpoint_slug,pay_to,network&order=created_at.asc&limit=${PAGE_LIMIT}`,
      "mint_requests",
    ),
  ]);

  const fromRead = (result, surfaceId) =>
    result.ok
      ? { measured: true, rows: result.rows }
      : { measured: false, reason: `${result.label} could not be read — ${result.error}` };

  return {
    "paystage.xyz": fromRead(faucet, "paystage.xyz"),
    "vouchguard.app": fromRead(passes, "vouchguard.app"),
    "402board.com": {
      measured: false,
      reason:
        "no per-path pageview on /seller/<address> (the live board route; /p/<address> answers 404) and no access log on /directory.json — events.tool=view stores no path and is emitted only by paystage.xyz's landing page",
    },
    "intel402.xyz": fromRead(intel, "intel402.xyz"),
    "the402pump.fun": fromRead(pump, "the402pump.fun"),
    "mint402.xyz": fromRead(mints, "mint402.xyz"),
  };
}

function readFixture(path) {
  const raw = readJsonFile(path, "fixture");
  const surfaces = raw.surfaces && typeof raw.surfaces === "object" ? raw.surfaces : raw;
  const input = {};
  for (const surface of SURFACES) {
    const supplied = surfaces[surface.id];
    if (supplied === undefined) continue;
    if (supplied && supplied.measured === true) {
      input[surface.id] = { measured: true, rows: Array.isArray(supplied.rows) ? supplied.rows : [] };
    } else if (supplied && supplied.measured === false) {
      input[surface.id] = { measured: false, reason: String(supplied.reason ?? "instrument reported not measured") };
    } else {
      input[surface.id] = { measured: false, reason: "fixture surface is neither measured nor not measured" };
    }
  }
  return {
    input,
    ownAddresses: Array.isArray(raw.ownAddresses) ? raw.ownAddresses : [],
    ownMintRuns: Array.isArray(raw.ownMintRuns) ? raw.ownMintRuns : [],
  };
}

function localIncidentExists(path, title) {
  if (!existsSync(path)) return null;
  try {
    for (const line of readFileSync(path, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.title === title) return row;
    }
  } catch {
    /* An unreadable ledger is rewritten by the append below, never silently counted as empty. */
  }
  return null;
}

async function recordIncident(row, { config, dryRun, noIncident, fixtureMode }) {
  if (noIncident) return { opened: false, reason: "suppressed by --no-incident" };
  if (dryRun) return { opened: false, dryRun: true, title: row.title };

  if (config) {
    const titleFilter = encodeURIComponent(row.title);
    const existing = await restGet(config, `incidents?select=id,title,status&title=eq.${titleFilter}&limit=1`);
    if (!existing.ok) {
      return { opened: false, error: `could not read existing incidents — ${existing.error}` };
    }
    if (existing.rows.length > 0) {
      return { opened: false, existing: true, id: existing.rows[0].id, title: row.title };
    }
    try {
      const res = await fetch(`${config.url}/rest/v1/incidents`, {
        method: "POST",
        headers: {
          apikey: config.key,
          authorization: `Bearer ${config.key}`,
          "content-type": "application/json",
          prefer: "return=representation",
        },
        body: JSON.stringify(toIncidentApiRow(row)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      if (!res.ok) {
        return { opened: false, error: `incidents insert failed — HTTP ${res.status}: ${text.replace(/\s+/g, " ").slice(0, 240)}` };
      }
      let id = null;
      try {
        const parsed = JSON.parse(text);
        id = Array.isArray(parsed) ? parsed[0]?.id ?? null : parsed?.id ?? null;
      } catch {
        id = null;
      }
      return { opened: true, id, title: row.title, store: "supabase:incidents" };
    } catch (error) {
      return { opened: false, error: `incidents insert failed — ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  const logPath = resolve(flag("--incident-log") ?? DEFAULT_INCIDENT_LOG);
  const existing = localIncidentExists(logPath, row.title);
  if (existing) return { opened: false, existing: true, title: row.title, store: logPath };
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    appendFileSync(logPath, `${JSON.stringify(row)}\n`);
  } catch (error) {
    return { opened: false, error: `could not append incident row to ${logPath} — ${error instanceof Error ? error.message : String(error)}` };
  }
  return { opened: true, title: row.title, store: logPath };
}

async function main() {
  const fixturePath = flag("--fixture");
  const nowFlag = flag("--now");
  const now = nowFlag ? new Date(nowFlag) : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error(`external-signal: --now is not a date: ${nowFlag}`);
    process.exit(2);
  }
  const config = supabaseConfig();
  const dryRun = has("--dry-run");
  const noIncident = has("--no-incident");

  let input;
  let ownAddresses = ownAddressesFromFiles();
  let ownMintRuns = ownMintRunsFromFiles();
  const fixtureMode = fixturePath !== null;
  if (fixtureMode) {
    const fixture = readFixture(fixturePath);
    input = fixture.input;
    ownAddresses = [...ownAddresses, ...fixture.ownAddresses];
    ownMintRuns = [...ownMintRuns, ...fixture.ownMintRuns];
  } else {
    input = await readLiveSurfaces(config);
  }

  const result = evaluateExternalSignals({ input, ownAddresses, ownMintRuns, now });
  let incident = null;

  if (result.earliestSignal) {
    const row = buildIncidentRow(result.earliestSignal, { now });
    incident = await recordIncident(row, { config, dryRun, noIncident, fixtureMode });
    if (incident.error) {
      console.error(`external-signal: signal found but the incident row could not be opened — ${incident.error}`);
      if (has("--json")) console.log(JSON.stringify({ ...result, incident }, null, 2));
      else {
        console.log(formatReport(result));
        console.error(`incident: FAILED — ${incident.error}`);
      }
      process.exit(11);
    }
  }

  if (has("--json")) {
    console.log(JSON.stringify({ ...result, incident, excludedByConstruction: [...OWN_PROVENANCE_LABELS] }, null, 2));
  } else {
    console.log(formatReport(result));
    if (result.earliestSignal && incident) {
      if (incident.dryRun) console.log(`incident: dry-run — would open "${incident.title}" naming ${result.earliestSignal.nextLane}`);
      else if (incident.existing) console.log(`incident: already open (${incident.id ?? "existing row"}) — "${incident.title}"`);
      else console.log(`incident: opened ${incident.id ? `#${incident.id} ` : ""}"${incident.title}" in ${incident.store} — next ${result.earliestSignal.nextLane}`);
    }
  }

  process.exit(result.exitCode);
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invokedDirectly) await main();

export { readLiveSurfaces, recordIncident, EXCLUDED_BY_CONSTRUCTION };
