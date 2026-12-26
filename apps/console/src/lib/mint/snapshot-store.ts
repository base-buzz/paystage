/**
 * The Supabase-backed snapshot store for dataset mints (#1279).
 *
 * The DDL is `apps/console/sql/mint_snapshots.sql`; the service role is the only reader and writer, and RLS is on
 * with no policy. The body is stored base64 so binary datasets survive a JSON round trip through PostgREST. The size
 * check is repeated here as well as in the DDL: a write over the storage cap is refused before the request leaves the
 * Worker, and the refusal names the cap.
 */
import "server-only";

import { SNAPSHOT_ID_RE } from "../hosted-endpoints";
import { DATASET_MAX_BYTES } from "./tier";
import type { SnapshotGetResult, SnapshotPutResult, SnapshotRecord, SnapshotStore } from "./snapshot";

const TABLE = "mint_snapshots";
const ID_RE = SNAPSHOT_ID_RE;

/**
 * Does `public.mint_snapshots` hold this id? Used by `POST /api/hosted` to validate a `snapshot:<id>` handler before
 * it is registered. `unavailable` is a failed read (missing service key, PostgREST error), never "not found"; the
 * caller must not turn an unreadable store into a 400 that blames the id.
 */
export async function lookupSnapshot(id: string): Promise<"exists" | "missing" | "unavailable"> {
  if (!ID_RE.test(id)) return "missing";
  const config = supabaseConfig();
  if (!config) return "unavailable";
  try {
    const res = await fetch(
      `${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}&select=id&limit=1`,
      {
        headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, Accept: "application/json" },
        cache: "no-store",
      },
    );
    if (!res.ok) return "unavailable";
    const rows = (await res.json()) as Array<{ id?: unknown }>;
    if (!Array.isArray(rows)) return "unavailable";
    return rows.some((row) => row && row.id === id) ? "exists" : "missing";
  } catch {
    return "unavailable";
  }
}

function supabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  return url && key ? { url, key } : null;
}

interface SnapshotRow {
  id: string;
  content_type: string | null;
  rows: number | null;
  created_at: string;
  body_base64: string;
}

export const supabaseSnapshotStore: SnapshotStore = {
  async put(record: SnapshotRecord): Promise<SnapshotPutResult> {
    if (record.bytes.byteLength > DATASET_MAX_BYTES) {
      return {
        ok: false,
        reason: "too_large",
        detail: `the snapshot is ${record.bytes.byteLength.toLocaleString("en-US")} bytes; the largest dataset tier holds ${DATASET_MAX_BYTES.toLocaleString("en-US")} bytes`,
      };
    }
    if (!ID_RE.test(record.id)) {
      return { ok: false, reason: "write_failed", detail: "the snapshot id is not a valid mint slug" };
    }
    const config = supabaseConfig();
    if (!config) {
      return {
        ok: false,
        reason: "write_failed",
        detail:
          "the snapshot store is not configured on this deployment (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
      };
    }
    try {
      const res = await fetch(`${config.url}/rest/v1/${TABLE}`, {
        method: "POST",
        headers: {
          apikey: config.key,
          Authorization: `Bearer ${config.key}`,
          "Content-Type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({
          id: record.id,
          created_at: record.createdAt,
          content_type: record.contentType,
          rows: record.rows,
          bytes: record.bytes.byteLength,
          body_base64: Buffer.from(record.bytes).toString("base64"),
        }),
        cache: "no-store",
      });
      if (!res.ok) {
        return {
          ok: false,
          reason: "write_failed",
          detail: `the snapshot store answered ${res.status}; the snapshot was not saved`,
        };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "write_failed", detail: "the snapshot store did not answer" };
    }
  },

  async get(id: string): Promise<SnapshotGetResult> {
    if (!ID_RE.test(id)) return { ok: false, reason: "not_found" };
    const config = supabaseConfig();
    if (!config) return { ok: false, reason: "unreadable" };
    try {
      const res = await fetch(
        `${config.url}/rest/v1/${TABLE}?id=eq.${encodeURIComponent(id)}&select=id,content_type,rows,created_at,body_base64&limit=1`,
        {
          headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, Accept: "application/json" },
          cache: "no-store",
        },
      );
      if (!res.ok) return { ok: false, reason: "unreadable" };
      const rows = (await res.json()) as SnapshotRow[];
      const row = rows[0];
      if (!row || typeof row.body_base64 !== "string") return { ok: false, reason: "not_found" };
      const bytes = new Uint8Array(Buffer.from(row.body_base64, "base64"));
      return {
        ok: true,
        record: {
          id: row.id,
          bytes,
          contentType: row.content_type,
          rows: row.rows,
          createdAt: row.created_at,
        },
      };
    } catch {
      return { ok: false, reason: "unreadable" };
    }
  },
};
