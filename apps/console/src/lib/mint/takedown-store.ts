/**
 * Persistence for the mint402 takedown register (#1243).
 *
 * Production is Supabase (`public.mint_takedowns`, DDL in `apps/console/sql/mint_takedowns.sql`), through the same
 * PostgREST helpers the rest of the console uses. `MINT_TAKEDOWNS_FILE` is a test/ops seam like
 * `HOSTED_ENDPOINTS_FILE`: it lets a local build enter a complaint, render a suspended endpoint/receipt, and lets
 * route tests prove one slug is suspended while another keeps answering 402, without a database. The deployed app
 * never sets it.
 *
 * Reads fail closed: if the register cannot be read, callers must not pretend there is no suspension. A missing
 * register is reported as `not_configured`, not as an empty register.
 */
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

import { isSupabaseConfigured, insertRow, selectRowsStrict, updateRows } from "@/lib/supabase";

import {
  TAKEDOWN_ACTIONS,
  TAKEDOWN_CHANNELS,
  SELLER_NOTICE_CHANNELS,
  UUID_RE,
  isActiveTakedown,
  type TakedownRecord,
  type TakedownRequest,
} from "./takedown";

export type TakedownRead =
  | { ok: true; takedown: TakedownRecord | null }
  | { ok: false; reason: "not_configured" | "unreadable" };

export type TakedownList =
  | { ok: true; rows: TakedownRecord[] }
  | { ok: false; reason: "not_configured" | "unreadable" };

export type TakedownWrite =
  | { ok: true; row: TakedownRecord }
  | { ok: false; reason: "not_configured" | "conflict" | "forbidden" | "write_failed"; detail: string };

function fileOverride(): string | null {
  const path = process.env.MINT_TAKEDOWNS_FILE?.trim();
  return path ? path : null;
}

function normaliseRow(raw: unknown): TakedownRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string" || !UUID_RE.test(row.id)) return null;
  if (typeof row.endpoint_slug !== "string" || !row.endpoint_slug) return null;
  if (typeof row.requested_by !== "string" || !row.requested_by) return null;
  const channel = TAKEDOWN_CHANNELS.find((c) => c === row.request_channel);
  if (!channel) return null;
  if (typeof row.received_at !== "string" || !row.received_at) return null;
  if (typeof row.demand !== "string" || !row.demand) return null;
  const action = TAKEDOWN_ACTIONS.find((a) => a === row.action);
  if (!action) return null;
  if (typeof row.reason !== "string" || !row.reason) return null;
  if (typeof row.removed !== "string" || !row.removed) return null;
  if (typeof row.acting_operator !== "string" || !row.acting_operator) return null;
  if (typeof row.acted_at !== "string" || !row.acted_at) return null;
  return {
    id: row.id,
    endpoint_slug: row.endpoint_slug,
    requested_by: row.requested_by,
    requester_contact: typeof row.requester_contact === "string" ? row.requester_contact : null,
    request_channel: channel,
    received_at: row.received_at,
    demand: row.demand,
    deadline_at: typeof row.deadline_at === "string" ? row.deadline_at : null,
    action,
    reason: row.reason,
    removed: row.removed,
    acting_operator: row.acting_operator,
    acted_at: row.acted_at,
    seller_notice: typeof row.seller_notice === "string" ? row.seller_notice : null,
    seller_notified_at: typeof row.seller_notified_at === "string" ? row.seller_notified_at : null,
    seller_notified_via: SELLER_NOTICE_CHANNELS.find((c) => c === row.seller_notified_via) ?? null,
    restored_at: typeof row.restored_at === "string" ? row.restored_at : null,
    restored_by: typeof row.restored_by === "string" ? row.restored_by : null,
    restore_reason: typeof row.restore_reason === "string" ? row.restore_reason : null,
    notes: typeof row.notes === "string" ? row.notes : null,
  };
}

interface FileShape {
  takedowns?: unknown[];
}

async function readFileRows(): Promise<TakedownRecord[] | null> {
  const path = fileOverride();
  if (!path) return null;
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as unknown;
    const raw = Array.isArray(parsed) ? parsed : ((parsed as FileShape).takedowns ?? []);
    return raw.map(normaliseRow).filter((row): row is TakedownRecord => row !== null);
  } catch {
    return null;
  }
}

/** Write the whole fixture register for the test/ops seam. The deployed app never sets MINT_TAKEDOWNS_FILE. */
async function writeFileRows(rows: TakedownRecord[]): Promise<boolean> {
  const path = fileOverride();
  if (!path) return false;
  try {
    await writeFile(path, `${JSON.stringify({ takedowns: rows }, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

function readFailureReason(reason: string): "not_configured" | "unreadable" {
  return reason === "not_configured" || reason === "no_service_key" ? "not_configured" : "unreadable";
}

/** The single active suspension for one slug, or null. Never returns another slug's record. */
export async function activeTakedownFor(slug: string): Promise<TakedownRead> {
  const wanted = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]{1,64}$/.test(wanted)) return { ok: true, takedown: null };

  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) return { ok: false, reason: "unreadable" };
    const active = rows
      .filter((row) => row.endpoint_slug === wanted && isActiveTakedown(row))
      .sort((a, b) => b.acted_at.localeCompare(a.acted_at));
    return { ok: true, takedown: active[0] ?? null };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };

  const result = await selectRowsStrict<TakedownRecord>(
    "mint_takedowns",
    `select=*&endpoint_slug=eq.${encodeURIComponent(wanted)}&action=eq.suspended&restored_at=is.null&order=acted_at.desc&limit=1`,
  );
  if (!result.ok) return { ok: false, reason: readFailureReason(result.reason) };
  const row = result.rows[0];
  if (!row) return { ok: true, takedown: null };
  const normalised = normaliseRow(row);
  if (!normalised) return { ok: false, reason: "unreadable" };
  return { ok: true, takedown: normalised };
}

/** Every live suspension, keyed by slug, so a listing can omit exactly the suspended rows. */
export async function listActiveTakedowns(): Promise<{ ok: true; bySlug: Map<string, TakedownRecord> } | { ok: false; reason: "not_configured" | "unreadable" }> {
  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) return { ok: false, reason: "unreadable" };
    const bySlug = new Map<string, TakedownRecord>();
    for (const row of rows) {
      if (!isActiveTakedown(row) || bySlug.has(row.endpoint_slug)) continue;
      bySlug.set(row.endpoint_slug, row);
    }
    return { ok: true, bySlug };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };

  const result = await selectRowsStrict<TakedownRecord>(
    "mint_takedowns",
    "select=*&action=eq.suspended&restored_at=is.null&order=acted_at.desc&limit=200",
  );
  if (!result.ok) return { ok: false, reason: readFailureReason(result.reason) };
  const bySlug = new Map<string, TakedownRecord>();
  for (const raw of result.rows) {
    const row = normaliseRow(raw);
    if (!row || !isActiveTakedown(row) || bySlug.has(row.endpoint_slug)) continue;
    bySlug.set(row.endpoint_slug, row);
  }
  return { ok: true, bySlug };
}

/** Operator-only list of recent records, including declined complaints and restored suspensions. */
export async function listTakedowns(limit = 200): Promise<TakedownList> {
  const cap = Math.max(1, Math.min(500, Math.floor(limit)));
  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) return { ok: false, reason: "unreadable" };
    return { ok: true, rows: rows.sort((a, b) => b.received_at.localeCompare(a.received_at)).slice(0, cap) };
  }
  if (!isSupabaseConfigured()) return { ok: false, reason: "not_configured" };

  const result = await selectRowsStrict<TakedownRecord>(
    "mint_takedowns",
    `select=*&order=received_at.desc&limit=${cap}`,
  );
  if (!result.ok) return { ok: false, reason: readFailureReason(result.reason) };
  return {
    ok: true,
    rows: result.rows.map(normaliseRow).filter((row): row is TakedownRecord => row !== null),
  };
}

/** Enter one complaint/action. One INSERT is the whole response; the endpoint lookup reads this same row. */
export async function createTakedown(input: TakedownRequest, actingOperator: string, now: Date = new Date()): Promise<TakedownWrite> {
  const actedAt = now.toISOString();
  const row: TakedownRecord = {
    id: randomUUID(),
    endpoint_slug: input.endpointSlug,
    requested_by: input.requestedBy,
    requester_contact: input.requesterContact,
    request_channel: input.requestChannel,
    received_at: input.receivedAt,
    demand: input.demand,
    deadline_at: input.deadlineAt,
    action: input.action,
    reason: input.reason,
    removed: input.removed,
    acting_operator: actingOperator,
    acted_at: actedAt,
    seller_notice: input.action === "suspended" ? input.sellerNotice : null,
    seller_notified_at: input.action === "suspended" ? actedAt : null,
    seller_notified_via: input.action === "suspended" ? input.sellerNotifiedVia ?? "receipt_page" : null,
    restored_at: null,
    restored_by: null,
    restore_reason: null,
    notes: input.notes,
  };

  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) {
      return { ok: false, reason: "write_failed", detail: "the takedown register file could not be read" };
    }
    if (input.action === "suspended" && rows.some((r) => r.endpoint_slug === input.endpointSlug && isActiveTakedown(r))) {
      return {
        ok: false,
        reason: "conflict",
        detail: "this endpoint already has a live suspension; restore it before recording another suspension",
      };
    }
    if (!(await writeFileRows([...rows, row]))) {
      return { ok: false, reason: "write_failed", detail: "the takedown record was not saved to the register file" };
    }
    return { ok: true, row };
  }

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      reason: "not_configured",
      detail: "the mint store is not configured (NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required)",
    };
  }

  const inserted = await insertRow<TakedownRecord>("mint_takedowns", row as unknown as Record<string, unknown>);
  if (!inserted.ok) {
    if (inserted.reason === "conflict") {
      return {
        ok: false,
        reason: "conflict",
        detail: "this endpoint already has a live suspension; restore it before recording another suspension",
      };
    }
    if (inserted.reason === "forbidden") {
      return { ok: false, reason: "forbidden", detail: "the store refused the write (401/403)" };
    }
    return { ok: false, reason: "write_failed", detail: `the takedown record was not saved (${inserted.reason})` };
  }
  return { ok: true, row: inserted.row ?? row };
}

export type TakedownRestore =
  | { ok: true; row: TakedownRecord }
  | { ok: false; reason: "invalid_id" | "invalid_reason" | "not_configured" | "not_found" | "forbidden" | "write_failed"; detail: string };

/** Lift a suspension by recording who restored it, when, and why. The complaint row is never deleted. */
export async function restoreTakedown(
  id: string,
  actingOperator: string,
  reason: string,
  now: Date = new Date(),
): Promise<TakedownRestore> {
  const wanted = id.trim();
  if (!UUID_RE.test(wanted)) return { ok: false, reason: "invalid_id", detail: "the takedown id is not a UUID" };
  const why = reason.trim();
  if (!why) return { ok: false, reason: "invalid_reason", detail: "a restore reason is required" };
  if (why.length > 4000) return { ok: false, reason: "invalid_reason", detail: "the restore reason is limited to 4000 characters" };

  if (fileOverride()) {
    const rows = await readFileRows();
    if (rows === null) {
      return { ok: false, reason: "write_failed", detail: "the takedown register file could not be read" };
    }
    const index = rows.findIndex(
      (row) => row.id.toLowerCase() === wanted.toLowerCase() && isActiveTakedown(row),
    );
    if (index === -1) return { ok: false, reason: "not_found", detail: "no live suspension matches that id" };
    const restored: TakedownRecord = {
      ...rows[index]!,
      restored_at: now.toISOString(),
      restored_by: actingOperator,
      restore_reason: why,
    };
    rows[index] = restored;
    if (!(await writeFileRows(rows))) {
      return { ok: false, reason: "write_failed", detail: "the suspension was not restored in the register file" };
    }
    return { ok: true, row: restored };
  }

  if (!isSupabaseConfigured()) {
    return { ok: false, reason: "not_configured", detail: "the mint store is not configured on this deployment" };
  }

  const updated = await updateRows<TakedownRecord>(
    "mint_takedowns",
    { restored_at: now.toISOString(), restored_by: actingOperator, restore_reason: why },
    `id=eq.${encodeURIComponent(wanted)}&action=eq.suspended&restored_at=is.null`,
  );
  if (!updated.ok) {
    if (updated.reason === "not_found") {
      return { ok: false, reason: "not_found", detail: "no live suspension matches that id" };
    }
    if (updated.reason === "forbidden") {
      return { ok: false, reason: "forbidden", detail: "the store refused the write (401/403)" };
    }
    return { ok: false, reason: "write_failed", detail: `the suspension was not restored (${updated.reason})` };
  }
  return { ok: true, row: updated.row };
}
