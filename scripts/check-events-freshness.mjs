#!/usr/bin/env node
/**
 * `GET` the decision log and fail when its newest row is too old (#552).
 *
 * The symptom this exists for: on 2026-11-29 the Worker was redeployed with the new
 * `events.source` vocabulary at 18:34:09Z, every insert was rejected by the old
 * `events_source_check` constraint, and `recordEvent` swallowed the error. The export looked
 * like a quiet period; nothing anywhere was red.
 *
 *   node scripts/check-events-freshness.mjs
 *   node scripts/check-events-freshness.mjs --json
 *   node scripts/check-events-freshness.mjs --max-age-minutes 10
 *   /work/ops/bin/with-secret supabase node scripts/check-events-freshness.mjs
 *
 * Sources, in `auto` order:
 *   supabase — `SELECT ts ... ORDER BY ts DESC LIMIT 1`, when SUPABASE_URL and
 *              SUPABASE_SERVICE_ROLE_KEY are in the environment (the container path);
 *   export   — `https://paystage.xyz/lab/refusals/export`, the audit surface itself. It is now
 *              behind the dev-surface gate (#682); set `PAYSTAGE_SIWE_SESSION` to an operator
 *              session (the cookie value only, never in the repo) and the check sends it. A 401
 *              without a session is a **named gate refusal** and exits 2, never "no decisions".
 *              A non-200 is "could not read" (the route already refuses to serve a truncated
 *              or unreadable range as an empty CSV).
 *
 * Exit 0 fresh · 10 stale (newest `events.ts` older than the stated ceiling) · 2 unknown
 * (unreadable source, so the check cannot claim healthy). This is a live network check: it
 * does NOT belong in `ci-local`; it belongs in `/work/ops/bin/pipeline-status.mjs` (see the
 * one-line wiring in the row report) or any other scheduled monitor.
 */
import { aucklandClock, classify, exitCodeFor, newestFromCsv, PRIMARY_WINDOW_DAYS, FALLBACK_WINDOW_DAYS } from "./lib/events-freshness.mjs";

const EXPORT_URL = "https://paystage.xyz/lab/refusals/export";
const TIMEOUT_MS = 20_000;

/** The existing SIWE session, supplied by the operator's environment. Name only in the repo. */
const SESSION = process.env.PAYSTAGE_SIWE_SESSION?.trim() ?? "";
const SESSION_COOKIE = SESSION === "" ? null : `paystage_siwe_session=${SESSION}`;

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] !== undefined && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const now = flag("--now", null) === null ? new Date() : new Date(flag("--now"));
if (Number.isNaN(now.getTime())) {
  console.error(`events-freshness: --now is not a date: ${flag("--now")}`);
  process.exit(2);
}

const overrideRaw = flag("--max-age-minutes", null);
const override = overrideRaw === null ? undefined : Number(overrideRaw);
if (override !== undefined && !(Number.isFinite(override) && override > 0)) {
  console.error(`events-freshness: --max-age-minutes must be a positive number, got ${overrideRaw}`);
  process.exit(2);
}

const clock = aucklandClock(now);
const sourceFlag = flag("--source", "auto");
const haveSupabase = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
const source = sourceFlag === "auto" ? (haveSupabase ? "supabase" : "export") : sourceFlag;

if (!["auto", "supabase", "export"].includes(sourceFlag)) {
  console.error(`events-freshness: --source must be auto, supabase or export, got ${sourceFlag}`);
  process.exit(2);
}
if (source === "supabase" && !haveSupabase) {
  console.error("events-freshness: --source supabase needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  process.exit(2);
}

function utcDay(offsetDays) {
  return new Date(now.getTime() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

async function get(url) {
  const headers = { accept: "text/csv, application/json" };
  if (SESSION_COOKIE) headers.cookie = SESSION_COOKIE;
  const res = await fetch(url, {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.text();
  return { ok: res.ok, status: res.status, body };
}

/** A newest ts from Supabase, or a reason the read failed. */
async function newestFromSupabase() {
  const base = process.env.SUPABASE_URL.replace(/\/+$/, "");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const url = `${base}/rest/v1/events?select=ts&order=ts.desc&limit=1`;
  const res = await fetch(url, {
    headers: { apikey: key, Authorization: `Bearer ${key}`, accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    return { ok: false, reason: `events table read failed (HTTP ${res.status})`, detail: body.slice(0, 200) };
  }
  const rows = await res.json();
  const ts = Array.isArray(rows) ? rows[0]?.ts : undefined;
  return { ok: true, newestTs: typeof ts === "string" ? ts : null };
}

/** A newest ts from the public export, widening the window once if it is empty. */
async function newestFromExport() {
  for (const days of [PRIMARY_WINDOW_DAYS, FALLBACK_WINDOW_DAYS]) {
    const url = `${EXPORT_URL}?from=${utcDay(-days)}&to=${utcDay(0)}`;
    let res;
    try {
      res = await get(url);
    } catch (error) {
      return { ok: false, reason: `export unreachable: ${error instanceof Error ? error.message : String(error)}` };
    }
    if (res.status === 401) {
      return {
        ok: false,
        reason:
          "gated: /lab/refusals/export answered 401 (dev-surface gate #682); set PAYSTAGE_SIWE_SESSION to an operator session",
        detail: res.body.trim().slice(0, 200),
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        reason: `export answered HTTP ${res.status}`,
        detail: res.body.trim().slice(0, 200),
      };
    }
    const newestTs = newestFromCsv(res.body);
    if (newestTs !== null) return { ok: true, newestTs, windowDays: days };
  }
  // A readable export with no rows at all is not "unknown": it is the worst form of the outage
  // this check exists for. Hand back null and let classify() call it unknown only if it cannot
  // see a timestamp; the CLI upgrades an empty 7-day export to stale below.
  return { ok: true, newestTs: null, windowDays: FALLBACK_WINDOW_DAYS };
}

let read;
try {
  read = source === "supabase" ? await newestFromSupabase() : await newestFromExport();
} catch (error) {
  read = { ok: false, reason: `could not read the source: ${error instanceof Error ? error.message : String(error)}` };
}

if (!read.ok) {
  const line = `events-freshness: UNKNOWN — ${read.reason}${read.detail ? ` (${read.detail})` : ""}`;
  if (has("--json")) {
    console.log(JSON.stringify({ check: "events-freshness", state: "unknown", source, reason: read.reason, detail: read.detail ?? null, at: now.toISOString() }, null, 1));
  } else {
    console.log(line);
  }
  process.exit(2);
}

const verdict = classify({ newestTs: read.newestTs, now, offPeak: clock.offPeak, maxAgeMinutes: override });

/**
 * An export that read fine but holds no row in seven days is stale, not unknown.
 *
 * classify() cannot say that from a null timestamp, and "unknown" would be a pass in the monitor
 * this feeds. Saying "no event in 7 days" is the stronger, true statement.
 */
const final =
  verdict.state === "unknown" && read.newestTs === null
    ? { ...verdict, state: "stale", reason: `no event at all in the last ${FALLBACK_WINDOW_DAYS} days` }
    : verdict;

if (has("--json")) {
  console.log(
    JSON.stringify(
      {
        check: "events-freshness",
        state: final.state,
        source,
        newest_ts: read.newestTs,
        age_minutes: final.ageMinutes === null ? null : Number(final.ageMinutes.toFixed(1)),
        threshold_minutes: final.threshold,
        off_peak: clock.offPeak,
        off_peak_reason: clock.reason,
        window_days: read.windowDays ?? null,
        reason: final.reason,
        at: now.toISOString(),
      },
      null,
      1,
    ),
  );
} else {
  const mark = final.state === "fresh" ? "ok" : final.state === "stale" ? "STALE" : "UNKNOWN";
  console.log(
    `events-freshness: ${mark} — ${final.reason}; newest=${read.newestTs ?? "(none)"}; source=${source}; ` +
      `ceiling=${final.threshold}m ${clock.offPeak ? "off-peak" : "peak"} (${clock.local})`,
  );
}

process.exit(exitCodeFor(final.state));
