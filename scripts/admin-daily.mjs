#!/usr/bin/env node
/**
 * #1328 — capture the `admin_daily` rollup the charts page reads once it has a week.
 *
 *   node scripts/admin-daily.mjs                      # snapshot the current UTC day
 *   node scripts/admin-daily.mjs --traffic-days 7     # backfill property traffic for the last 7 UTC days
 *   node scripts/admin-daily.mjs --day 2026-12-15     # explicit current-day check (refused for past days)
 *
 * Run with the console's service key:
 *   /work/ops/bin/with-secret supabase node scripts/admin-daily.mjs
 *
 * The SQL (table + write functions) lives in `apps/console/sql/admin_daily.sql`; this script is the
 * hourly loop tick's thin caller over Supabase's PostgREST RPC, so the tick needs no second driver or
 * database password and the write stays in one place (SECURITY DEFINER, service_role only).
 *
 * **Current day only for queue state and oldest-claim age.** `loop.items` keeps today's state and no
 * history, so a past day's queue mix cannot be reconstructed without inventing one; only per-property
 * traffic (from `public.events`) can be backfilled. The function itself enforces that rule, and this
 * script mirrors it before making a call.
 *
 * Exit 0 only when the function ran and the day's rows read back non-empty; every failure names the
 * exact variable, RPC or HTTP status — no silent no-op.
 */
import { fileURLToPath } from "node:url";

export const CAPTURE_RPC = "admin_daily_capture";
export const TRAFFIC_RPC = "admin_daily_capture_traffic";
export const MAX_TRAFFIC_BACKFILL_DAYS = 90;

export function utcDay(at = Date.now()) {
  return new Date(at).toISOString().slice(0, 10);
}

export function isUtcDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function addUtcDays(day, delta) {
  if (!isUtcDay(day)) throw new Error(`not a UTC day: ${day}`);
  const ms = Date.parse(`${day}T00:00:00Z`) + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export const USAGE = `usage: node scripts/admin-daily.mjs [--day YYYY-MM-DD | --traffic-days N]

  (no flags)          snapshot the current UTC day: queue.state.<state>, queue.oldest_claim_minutes,
                      and property.traffic.<domain>
  --day YYYY-MM-DD    snapshot that day (must be the current UTC day; the SQL refuses a past day)
  --traffic-days N    backfill property.traffic.<domain> for the last N UTC days (including today;
                      1..${MAX_TRAFFIC_BACKFILL_DAYS}) from public.events; queue metrics are not backfilled`;

export function resolveArgs(argv, now = Date.now()) {
  const args = [...argv];
  let day = utcDay(now);
  let trafficDays = null;
  let help = false;
  while (args.length > 0) {
    const flag = args.shift();
    if (flag === "--help" || flag === "-h") {
      help = true;
    } else if (flag === "--day") {
      const value = args.shift();
      if (!isUtcDay(value)) throw new Error("--day needs a YYYY-MM-DD UTC date");
      day = value;
    } else if (flag === "--traffic-days") {
      const raw = args.shift();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > MAX_TRAFFIC_BACKFILL_DAYS) {
        throw new Error(`--traffic-days needs a whole number 1..${MAX_TRAFFIC_BACKFILL_DAYS}`);
      }
      trafficDays = n;
    } else {
      throw new Error(`unknown argument: ${flag}`);
    }
  }
  if (help) return { help: true };
  const today = utcDay(now);
  if (trafficDays !== null) {
    return { help: false, mode: "traffic", from: addUtcDays(today, -(trafficDays - 1)), to: today, days: trafficDays };
  }
  if (day !== today) {
    throw new Error(
      `--day ${day} is not the current UTC day (${today}); queue state and oldest-claim age cannot be reconstructed for a past day — only --traffic-days can backfill`,
    );
  }
  return { help: false, mode: "capture", day };
}

export function supabaseConfig(env = process.env) {
  const url = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SECRET ?? "";
  if (!url) return { ok: false, reason: "SUPABASE_URL is not set (run under /work/ops/bin/with-secret supabase)" };
  if (!key) return { ok: false, reason: "SUPABASE_SERVICE_ROLE_KEY is not set (run under /work/ops/bin/with-secret supabase)" };
  return { ok: true, url, key };
}

function headers(config) {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

export function buildRpcRequest(config, fn, body) {
  return {
    url: `${config.url}/rest/v1/rpc/${fn}`,
    init: {
      method: "POST",
      headers: headers(config),
      body: JSON.stringify(body),
      cache: "no-store",
    },
  };
}

export function buildDayReadRequest(config, day) {
  return {
    url: `${config.url}/rest/v1/admin_daily?select=day,metric,value,captured_at&day=eq.${encodeURIComponent(day)}&order=metric.asc`,
    init: { method: "GET", headers: headers(config), cache: "no-store" },
  };
}

/** Count rows by metric family for a compact tick line; unknown shapes are left out, never guessed. */
export function summariseRows(rows) {
  const byFamily = { queueStates: 0, oldestClaimAge: 0, propertyTraffic: 0, other: 0 };
  const days = new Set();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (typeof row.day === "string") days.add(row.day);
    const metric = typeof row.metric === "string" ? row.metric : "";
    if (metric.startsWith("queue.state.")) byFamily.queueStates += 1;
    else if (metric === "queue.oldest_claim_minutes") byFamily.oldestClaimAge += 1;
    else if (metric.startsWith("property.traffic.")) byFamily.propertyTraffic += 1;
    else byFamily.other += 1;
  }
  return { rows: rows.length, days: [...days].sort(), byFamily };
}

async function requestJson(fetchImpl, request) {
  let response;
  try {
    response = await fetchImpl(request.url, request.init);
  } catch (error) {
    return { ok: false, reason: `request failed: ${String(error?.message ?? error)}` };
  }
  const text = await response.text();
  if (!response.ok) {
    // PostgREST errors name the missing function/table; keep the body short and never include auth headers.
    return { ok: false, reason: `HTTP ${response.status}: ${text.slice(0, 300).replace(/\s+/g, " ")}` };
  }
  if (!text.trim()) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, reason: `non-JSON response: ${text.slice(0, 120)}` };
  }
}

export async function run(argv = process.argv.slice(2), options = {}) {
  const now = options.now ?? Date.now();
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.log ?? console.log;

  let plan;
  try {
    plan = resolveArgs(argv, now);
  } catch (error) {
    return { ok: false, exitCode: 1, message: `admin-daily: ${String(error?.message ?? error)}\n${USAGE}` };
  }
  if (plan.help) return { ok: true, exitCode: 0, message: USAGE };

  const config = supabaseConfig(env);
  if (!config.ok) return { ok: false, exitCode: 1, message: `admin-daily: ${config.reason}` };

  if (plan.mode === "traffic") {
    const rpc = await requestJson(fetchImpl, buildRpcRequest(config, TRAFFIC_RPC, { p_from: plan.from, p_to: plan.to }));
    if (!rpc.ok) {
      return {
        ok: false,
        exitCode: 1,
        message: `admin-daily: ${TRAFFIC_RPC} failed (has apps/console/sql/admin_daily.sql been applied?): ${rpc.reason}`,
      };
    }
    const message = `admin-daily: backfilled property traffic ${plan.from}..${plan.to} (${plan.days} day(s), ${String(rpc.value ?? "?")} row(s) touched)`;
    log(message);
    return { ok: true, exitCode: 0, message, rpc: rpc.value };
  }

  const rpc = await requestJson(fetchImpl, buildRpcRequest(config, CAPTURE_RPC, { p_day: plan.day }));
  if (!rpc.ok) {
    return {
      ok: false,
      exitCode: 1,
      message: `admin-daily: ${CAPTURE_RPC} failed (has apps/console/sql/admin_daily.sql been applied?): ${rpc.reason}`,
    };
  }
  const read = await requestJson(fetchImpl, buildDayReadRequest(config, plan.day));
  if (!read.ok) return { ok: false, exitCode: 1, message: `admin-daily: read-back failed: ${read.reason}` };
  const rows = Array.isArray(read.value) ? read.value : [];
  const summary = summariseRows(rows);
  if (summary.rows === 0) {
    return { ok: false, exitCode: 1, message: `admin-daily: ${CAPTURE_RPC} returned but ${plan.day} has no rows in admin_daily` };
  }
  const message =
    `admin-daily: ${plan.day} · ${summary.rows} row(s) · queue states ${summary.byFamily.queueStates} · ` +
    `oldest claim ${summary.byFamily.oldestClaimAge} · property traffic ${summary.byFamily.propertyTraffic}`;
  log(message);
  return { ok: true, exitCode: 0, message, rows: summary };
}

async function main() {
  const result = await run();
  if (!result.ok) {
    console.error(result.message);
    process.exit(result.exitCode);
  }
  process.exit(0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
