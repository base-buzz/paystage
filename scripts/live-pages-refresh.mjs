#!/usr/bin/env node
/**
 * Refresh `public.live_pages` and prove the refresh is fresh (#1848).
 *
 * `live_pages` is a materialized view (apps/console/sql/overview-step1.sql) carrying
 * `computed_at = now()` inside it. It does not refresh itself; the hourly proof job does, and the
 * admin alert now gates on that same `computed_at` so an old view cannot be read as quiet hosts.
 *
 *   node scripts/live-pages-refresh.mjs             # refresh, then verify computed_at < 26h
 *   node scripts/live-pages-refresh.mjs --check     # verify only (no DDL)
 *
 * Env: SUPABASE_DB_URL (or DATABASE_URL / SUPABASE_DB as a connection string) for psql, and
 * SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for the PostgREST verification. Exit 0 only when the view
 * refreshed and its computed_at is under 26h old; 2 means the environment is not wired.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const MAX_AGE_MS = 26 * 60 * 60 * 1000;
const REFRESH_SQL = "refresh materialized view concurrently public.live_pages";

export function isFresh(computedAt, now = Date.now()) {
  const ms = Date.parse(String(computedAt ?? ""));
  return Number.isFinite(ms) && now - ms < MAX_AGE_MS;
}

export function parseComputedAt(rows) {
  const candidates = (Array.isArray(rows) ? rows : [])
    .map((row) => Date.parse(String(row?.computed_at ?? "")))
    .filter(Number.isFinite);
  return candidates.length > 0 ? new Date(Math.max(...candidates)).toISOString() : null;
}

async function readComputedAt(env, fetchImpl = fetch) {
  const url = String(env.SUPABASE_URL ?? "").replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || "";
  if (!url || !key) return { ok: false, error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set" };
  try {
    const res = await fetchImpl(`${url}/rest/v1/live_pages?select=computed_at&order=computed_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, error: `live_pages read answered HTTP ${res.status}` };
    return { ok: true, computedAt: parseComputedAt(await res.json()) };
  } catch (error) {
    return { ok: false, error: String(error?.message ?? error) };
  }
}

export async function main(argv = process.argv.slice(2), env = process.env, fetchImpl = fetch) {
  const checkOnly = argv.includes("--check");
  const dsn = env.SUPABASE_DB_URL || env.DATABASE_URL || env.SUPABASE_DB || "";

  if (!checkOnly) {
    if (!dsn || !/^(postgres(ql)?:\/\/|postgresql:\/\/)/.test(dsn)) {
      console.error("live-pages-refresh: no Postgres connection string (SUPABASE_DB_URL / DATABASE_URL / SUPABASE_DB) — cannot refresh");
      return 2;
    }
    try {
      execFileSync("psql", [dsn, "-v", "ON_ERROR_STOP=1", "-c", REFRESH_SQL], { stdio: "pipe", env });
    } catch (error) {
      console.error(`live-pages-refresh: psql failed: ${String(error?.stderr ?? error?.message ?? error).trim().slice(0, 300)}`);
      return 1;
    }
  }

  const result = await readComputedAt(env, fetchImpl);
  if (!result.ok) {
    console.error(`live-pages-refresh: verify failed: ${result.error}`);
    return 1;
  }
  if (!result.computedAt) {
    console.error("live-pages-refresh: live_pages has no row carrying computed_at — the view is empty or not the materialized view");
    return 1;
  }
  if (!isFresh(result.computedAt)) {
    console.error(`live-pages-refresh: live_pages computed_at ${result.computedAt} is stale (>= 26h)`);
    return 1;
  }
  console.log(`live-pages-refresh: computed_at ${result.computedAt} is fresh`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(await main());
}
