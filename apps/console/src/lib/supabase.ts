import "server-only";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && (SERVICE_KEY || ANON_KEY));
}

function authKey(): string {
  return SERVICE_KEY || ANON_KEY;
}

/**
 * Minimal PostgREST select helper. Returns null when Supabase is not
 * configured or the request fails, so callers can render empty states.
 */
export async function selectRows<T>(
  table: string,
  query: string,
): Promise<T[] | null> {
  if (!isSupabaseConfigured()) return null;
  const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?${query}`;
  try {
    const res = await fetch(url, {
      headers: {
        apikey: authKey(),
        Authorization: `Bearer ${authKey()}`,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T[];
  } catch {
    return null;
  }
}

/**
 * A select that says **why** it could not read, for surfaces where "no rows" and "no permission" are different facts.
 *
 * `selectRows` collapses every failure to `null`, which is right for a preferences panel — it falls back to defaults.
 * It is wrong for `/lab`: `probe_runs` has RLS on with no policy, so a read with the anon key returns zero rows and the
 * page would render "Never run" — a truthful-looking lie about a probe that may have run every day for a month.
 *
 * The failure mode this exists for is silent: `authKey()` prefers the service key but falls back to the anon key, so an
 * environment missing the service key reads as "no data" rather than "misconfigured" unless something distinguishes
 * them. This does.
 */
export type SelectResult<T> =
  | { ok: true; rows: T[] }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable"; status?: number };

/**
 * Count rows without transferring them (#597).
 *
 * `select=id&limit=1` returns one row, so `rows.length` is 1 — the first version of the board's testnet count reported "1 settlement" when 85 had settled.
 * A count is a header, not a body: PostgREST returns it in `content-range` when asked with `Prefer: count=exact`.
 */
export async function countRows(
  table: string,
  query: string,
  /** The column `select` names. Defaults to `id`; a table without an `id` column passes its key (`public.routes` uses `origin`). */
  selectColumn: string = "id",
): Promise<{ ok: true; count: number } | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" }> {
  if (!SUPABASE_URL) return { ok: false, reason: "not_configured" };
  if (!SERVICE_KEY) return { ok: false, reason: "no_service_key" };
  const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?${query}&select=${encodeURIComponent(selectColumn)}`;
  try {
    const res = await fetch(url, {
      method: "HEAD",
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: "count=exact" },
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "forbidden" };
    if (!res.ok) return { ok: false, reason: "unreachable" };
    // `content-range: 0-84/85` — the total is after the slash; `*` means unknown.
    const total = res.headers.get("content-range")?.split("/")?.[1];
    const count = Number(total);
    return Number.isFinite(count) ? { ok: true, count } : { ok: false, reason: "unreachable" };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

export async function selectRowsStrict<T>(table: string, query: string): Promise<SelectResult<T>> {
  if (!SUPABASE_URL) return { ok: false, reason: "not_configured" };
  // Refuse the anon-key fallback rather than silently reading zero rows from an RLS-protected table.
  if (!SERVICE_KEY) return { ok: false, reason: "no_service_key" };

  const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?${query}`;
  try {
    const res = await fetch(url, {
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: "forbidden", status: res.status };
    if (!res.ok) return { ok: false, reason: "unreachable", status: res.status };
    return { ok: true, rows: (await res.json()) as T[] };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * The result of a write, with the failure named rather than collapsed to `null`.
 *
 * `/api/seeds` needs to distinguish "the table is not configured" (a 503 that says so), "the id already
 * exists" (409) from "the row was rejected" — an API that reports every failure as "saved" or as an
 * empty list is the failure this type exists to prevent.
 */
export type WriteResult<T> =
  | { ok: true; row: T }
  | {
      ok: false;
      reason: "not_configured" | "no_service_key" | "forbidden" | "conflict" | "not_found" | "unreachable";
      status?: number;
    };

async function failure(res: Response): Promise<WriteResult<never>> {
  if (res.status === 401 || res.status === 403) return { ok: false, reason: "forbidden", status: res.status };
  if (res.status === 409) return { ok: false, reason: "conflict", status: res.status };
  return { ok: false, reason: "unreachable", status: res.status };
}

/**
 * Insert one row and keep it. A duplicate primary key is a 409, not a silent overwrite: `POST /api/seeds`
 * must never replace a seed (and the research state attached to it) because someone reused an id.
 */
export async function insertRow<T>(table: string, row: Record<string, unknown>): Promise<WriteResult<T>> {
  if (!SUPABASE_URL) return { ok: false, reason: "not_configured" };
  if (!SERVICE_KEY) return { ok: false, reason: "no_service_key" };
  try {
    const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}`, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(row),
      cache: "no-store",
    });
    if (!res.ok) return failure(res);
    const rows = (await res.json()) as T[];
    if (!rows[0]) return { ok: false, reason: "unreachable", status: res.status };
    return { ok: true, row: rows[0] };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * Patch rows matching a PostgREST filter (`id=eq.<id>`), returning the updated row.
 *
 * An empty representation means the filter matched nothing — a missing id is a 404, not a successful no-op.
 */
export async function updateRows<T>(
  table: string,
  patch: Record<string, unknown>,
  filter: string,
): Promise<WriteResult<T>> {
  if (!SUPABASE_URL) return { ok: false, reason: "not_configured" };
  if (!SERVICE_KEY) return { ok: false, reason: "no_service_key" };
  try {
    const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?${filter}`, {
      method: "PATCH",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify(patch),
      cache: "no-store",
    });
    if (!res.ok) return failure(res);
    const rows = (await res.json()) as T[];
    if (!rows[0]) return { ok: false, reason: "not_found", status: 404 };
    return { ok: true, row: rows[0] };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * Delete rows matching a PostgREST filter (`slug=eq.<slug>&account_id=eq.<id>`), returning the
 * deleted rows. A filter that matched nothing is a 404, not a successful no-op.
 */
export async function deleteRows<T>(
  table: string,
  filter: string,
): Promise<WriteResult<T[]>> {
  if (!SUPABASE_URL) return { ok: false, reason: "not_configured" };
  if (!SERVICE_KEY) return { ok: false, reason: "no_service_key" };
  try {
    const res = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?${filter}`, {
      method: "DELETE",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        Prefer: "return=representation",
      },
      cache: "no-store",
    });
    if (!res.ok) return failure(res);
    const rows = (await res.json()) as T[];
    if (!Array.isArray(rows) || rows.length === 0) return { ok: false, reason: "not_found", status: 404 };
    return { ok: true, row: rows };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}

/**
 * Upsert one row, keyed by `conflictColumn`.
 * Used by preferences (#173), the only table this site writes
 * on a human's behalf — and only after they signed in for it.
 */
export async function upsertRow<T>(
  table: string,
  row: Record<string, unknown>,
  conflictColumn: string,
): Promise<T | null> {
  if (!isSupabaseConfigured() || !SERVICE_KEY) return null;
  const url = `${SUPABASE_URL.replace(/\/$/, "")}/rest/v1/${table}?on_conflict=${conflictColumn}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: SERVICE_KEY,
        Authorization: `Bearer ${SERVICE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=representation",
      },
      body: JSON.stringify(row),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const rows = (await res.json()) as T[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}
