import "server-only";

import { readFile } from "node:fs/promises";

import { isSupabaseConfigured, selectRows, upsertRow } from "../supabase";
import type { HostedEndpointHealth } from "./discovery";

/**
 * Where an endpoint's uptime comes from.
 *
 * Every call to `/api/hosted/<slug>` records whether the endpoint answered its contract; discovery reads the totals
 * back beside each listing. Production uses `public.hosted_endpoint_health` (DDL in `apps/console/sql/`). The file
 * seam reuses `HOSTED_ENDPOINTS_FILE`, whose optional `health` array lets a local route test publish real numbers
 * without a database. When the store cannot be read the discovery route still answers, with `uptime_pct: null` and
 * `health.available: false` — unknown is not 100%.
 */

const HEALTH_FIELDS = "slug,checks,successes,last_checked_at,last_success_at,last_status";

function fileOverride(): string | null {
  const path = process.env.HOSTED_ENDPOINTS_FILE?.trim();
  return path ? path : null;
}

function integer(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function timestamp(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function normaliseHealth(raw: unknown, fallbackSlug?: string): HostedEndpointHealth | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const slug = typeof row.slug === "string" && row.slug ? row.slug : fallbackSlug;
  const checks = integer(row.checks);
  const successes = integer(row.successes);
  if (!slug || checks === null || successes === null) return null;
  return {
    slug,
    checks,
    successes: Math.min(checks, successes),
    last_checked_at: timestamp(row.last_checked_at),
    last_success_at: timestamp(row.last_success_at),
    last_status: integer(row.last_status),
  };
}

function healthFromUnknown(value: unknown): Map<string, HostedEndpointHealth> {
  const map = new Map<string, HostedEndpointHealth>();
  if (Array.isArray(value)) {
    for (const raw of value) {
      const row = normaliseHealth(raw);
      if (row) map.set(row.slug, row);
    }
    return map;
  }
  if (value !== null && typeof value === "object") {
    for (const [slug, raw] of Object.entries(value as Record<string, unknown>)) {
      const row = normaliseHealth(raw, slug);
      if (row) map.set(row.slug, row);
    }
  }
  return map;
}

async function readFileHealth(): Promise<Map<string, HostedEndpointHealth> | null> {
  const path = fileOverride();
  if (!path) return null;
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    const shape = parsed as { health?: unknown };
    return healthFromUnknown(shape.health);
  } catch {
    return null;
  }
}

export type HostedHealthResult =
  | { ok: true; rows: Map<string, HostedEndpointHealth> }
  | { ok: false; reason: "unreadable"; rows: Map<string, HostedEndpointHealth> };

export async function readHostedHealth(): Promise<HostedHealthResult> {
  if (fileOverride()) {
    const rows = await readFileHealth();
    return rows === null
      ? { ok: false, reason: "unreadable", rows: new Map() }
      : { ok: true, rows };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "unreadable", rows: new Map() };

  const rows = await selectRows<Record<string, unknown>>(
    "hosted_endpoint_health",
    `select=${HEALTH_FIELDS}&limit=1000`,
  );
  if (rows === null) return { ok: false, reason: "unreadable", rows: new Map() };
  const map = new Map<string, HostedEndpointHealth>();
  for (const raw of rows) {
    const row = normaliseHealth(raw);
    if (row) map.set(row.slug, row);
  }
  return { ok: true, rows: map };
}

/**
 * Record one observed call. Best effort: a health write must never turn a working endpoint into a 503, and in file
 * mode the fixture owns the numbers so nothing is written back.
 */
export async function recordHostedEndpointOutcome(
  slug: string,
  ok: boolean,
  status: number,
  checkedAt: string = new Date().toISOString(),
): Promise<void> {
  if (fileOverride()) return;
  if (!isSupabaseConfigured()) return;
  try {
    const existingRows = await selectRows<Record<string, unknown>>(
      "hosted_endpoint_health",
      `select=${HEALTH_FIELDS}&slug=eq.${encodeURIComponent(slug)}&limit=1`,
    );
    const existing = existingRows?.[0] ? normaliseHealth(existingRows[0], slug) : null;
    const row = {
      slug,
      checks: (existing?.checks ?? 0) + 1,
      successes: (existing?.successes ?? 0) + (ok ? 1 : 0),
      last_checked_at: checkedAt,
      last_success_at: ok ? checkedAt : (existing?.last_success_at ?? null),
      last_status: status,
    };
    await upsertRow("hosted_endpoint_health", row, "slug");
  } catch {
    // Health is an observation, not a condition of service.
  }
}
