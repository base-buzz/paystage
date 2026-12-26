#!/usr/bin/env node
/**
 * Record when we first and last observed each payee, with the observation window and the source (#1125 / R331).
 *
 *   node bin/payer-seen.mjs                         # read, print the summary, write nothing
 *   node bin/payer-seen.mjs --write                 # write docs/state/payers-seen.json
 *   node bin/payer-seen.mjs --from events.json --write --now 2026-12-14T00:00:00Z
 *   node bin/payer-seen.mjs --sweep docs/state/host-sweep-2026-12-06.json --write
 *
 * **What it writes.** A per-payee record with `firstObservedAt`, `lastObservedAt`, `windowStart` and `source`,
 * plus an `addressChange` classification that uses the host sweep's one `payTo` per host. The board reads the
 * mirrored copy (`apps/console/src/lib/payer-first-observed.generated.json`) and prints "first observed …",
 * never "new". `firstObservedAt` is preserved across runs; only `lastObservedAt` moves.
 *
 * **What it does not do.** It does not invent an operator link. A payee the sweep does not map is
 * `new (unmapped)` — a first-ever customer and an address rotation are indistinguishable there, and the store
 * says so. `new-address` is set only when the new address maps to a host an older payee also served.
 *
 * The live read uses the same `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` the console's other read-only
 * scripts use (exported by `with-secret supabase`). Offline callers pass `--from <file>`.
 *
 * Exit 0 read/wrote · 2 the events table or an input file could not be read · 3 bad arguments.
 */
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ADDRESS_CHANGE,
  OBSERVATION_WINDOW_DAYS,
  buildPayerSeen,
  firstObservedSentence,
  isoAt,
} from "./lib/payer-seen-state.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i > -1 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);

const STATE = flag("state", join(ROOT, "docs/state/payers-seen.json"));
const FROM = flag("from");
const WRITE = has("write");
const NOW = isoAt(flag("now", new Date().toISOString()));
const DAYS = Number(flag("days", String(OBSERVATION_WINDOW_DAYS)));
if (!NOW || !Number.isFinite(DAYS) || DAYS <= 0) {
  console.error("payer-seen: --now must be an ISO date and --days a positive number");
  process.exit(3);
}
const WINDOW_START = isoAt(flag("window-start", new Date(Date.parse(NOW) - DAYS * 86_400_000).toISOString()));

function previousState() {
  if (!existsSync(STATE)) return null;
  try {
    return JSON.parse(readFileSync(STATE, "utf8"));
  } catch {
    console.error(`payer-seen: ${STATE} is not readable JSON — refusing to overwrite a record it cannot read`);
    process.exit(2);
  }
}

/** The newest committed sweep; the map is the only proof of an address rotation we hold. */
function latestSweep() {
  const explicit = flag("sweep");
  if (explicit) return explicit;
  try {
    const stateDir = join(ROOT, "docs/state");
    const files = readdirSync(stateDir).filter((f) => /^host-sweep-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    return files.length ? join(stateDir, files.pop()) : null;
  } catch {
    return null;
  }
}

function sweepRows(path) {
  if (!path || !existsSync(path)) return { rows: [], at: null, file: path };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const file = path.startsWith(ROOT) ? path.slice(ROOT.length).replace(/^\/+/, "") : path;
    return { rows: Array.isArray(parsed) ? parsed : (parsed.rows ?? []), at: parsed.at ?? null, file };
  } catch {
    console.error(`payer-seen: ${path} is not readable JSON — the address map is unavailable, so every new payee is (unmapped)`);
    const file = path.startsWith(ROOT) ? path.slice(ROOT.length).replace(/^\/+/, "") : path;
    return { rows: [], at: null, file };
  }
}

function rowsFromFile(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    const rows = Array.isArray(parsed) ? parsed : (parsed.rows ?? parsed.events ?? parsed.settlements ?? parsed.data);
    if (!Array.isArray(rows)) throw new Error("no rows array");
    return rows;
  } catch (error) {
    console.error(`payer-seen: could not read --from ${path} — ${error.message}`);
    process.exit(2);
  }
}

/**
 * The live read mirrors the board's own query (`apps/console/src/lib/board.ts`): Base mainnet, a tx hash, a
 * payee, a positive USDC amount, and the `settled`/`pay` decisions. The 30-day window is the observation
 * window, not a storage horizon; old payees stay in the store after their settlements leave the window.
 */
async function queryEvents() {
  const base = (process.env.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!base || !key) {
    console.error(
      "payer-seen: could not read the events table — SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (run under with-secret supabase, or pass --from <file>)",
    );
    process.exit(2);
  }
  const params = new URLSearchParams({
    select: "ts,pay_to,payer,amount_usdc,source,tx_hash",
    network: "eq.eip155:8453",
    decision: "in.(settled,pay)",
    tx_hash: "not.is.null",
    pay_to: "not.is.null",
    amount_usdc: "gt.0",
    ts: `gte.${WINDOW_START}`,
    order: "ts.asc",
    limit: "50000",
  });
  try {
    const res = await fetch(`${base}/rest/v1/events?${params}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${await res.text()}`.slice(0, 300));
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error(String(JSON.stringify(rows)).slice(0, 200));
    return rows;
  } catch (error) {
    console.error(`payer-seen: could not read the events table — ${error.message}`);
    process.exit(2);
  }
}

const previous = previousState();
const sweep = sweepRows(latestSweep());
const settlements = FROM ? rowsFromFile(FROM) : await queryEvents();
const source = FROM ? `file:${FROM}` : "supabase:public.events";
const next = buildPayerSeen({
  previous,
  settlements,
  sweepRows: sweep.rows,
  sweepFile: sweep.file,
  sweepAt: sweep.at,
  now: NOW,
  windowStart: WINDOW_START,
  source,
  knownPayers: previous?.knownPayers ?? null,
  windowDays: DAYS,
});

const changed = Object.entries(next.payees)
  .filter(([payee]) => !previous?.payees?.[payee])
  .map(([payee, record]) => ({ payee, record }));

console.log(
  `payer-seen: ${next.observation.payees} payee(s), ${next.observation.payers} payer(s), ` +
    `${next.observation.settlements} row(s) from ${source}; window ${next.window.start} → ${next.window.end}`,
);
for (const { payee, record } of changed.slice(0, 8)) {
  console.log(`payer-seen: ${firstObservedSentence(record, { windowStart: next.window.start })} · ${payee}`);
}
if (changed.length > 8) console.log(`payer-seen: … and ${changed.length - 8} more first-observed payee(s)`);
const rotations = Object.values(next.payees).filter((r) => r.addressChange?.kind === ADDRESS_CHANGE.NEW_ADDRESS).length;
const unmapped = Object.values(next.payees).filter((r) => r.addressChange?.kind === ADDRESS_CHANGE.UNMAPPED).length;
console.log(`payer-seen: ${rotations} new-address · ${unmapped} (unmapped) · sweep ${next.sweep?.file ?? "none"}`);

if (!WRITE) {
  console.log("payer-seen: dry read — pass --write to store the record");
  process.exit(0);
}
const tmp = `${STATE}.tmp`;
writeFileSync(tmp, `${JSON.stringify(next, null, 1)}\n`);
renameSync(tmp, STATE);
console.log(`payer-seen: wrote ${STATE}`);
