import "server-only";

import { insertRow, selectRowsStrict } from "@/lib/supabase";
import { planAttentionResponse, type AttentionRecord } from "@/lib/admin-attention";
import type { AttentionReason } from "@/lib/admin-overview";

/**
 * The console's side of the ATTENTION → response loop (#1848).
 *
 * It raises one `public.admin_attention` event per classified reason (deduped by `dedupe_key` while
 * an open one exists) and reads the ledger back for the Now tab's card. It does **not** file loop rows
 * or message the CoS: those need the host (the local Postgres/backlog writer and the session channel),
 * so `scripts/attention-response.mjs` drains the pending events and writes the result back.
 *
 * A missing table (SQL not applied yet) is not an outage of the overview: both functions collapse to
 * "no records" so the fire banner still renders; the card says nothing was recorded.
 */

const TABLE = "admin_attention";
const OPEN_STATUSES = new Set(["pending", "filed", "done", "queued", "deduped"]);

interface AttentionDbRow {
  id: number;
  dedupe_key: string;
  class: AttentionReason["class"];
  action: "row" | "job" | "cos";
  surface: string | null;
  summary: string;
  title: string | null;
  source: string | null;
  done_when: string | null;
  property: string | null;
  message: string | null;
  job: string | null;
  job_ok: boolean | null;
  row_id: number | string | null;
  row_state: string | null;
  error: string | null;
  status: string;
  recorded_at: string;
}

function keyFilter(keys: string[]): string {
  // PostgREST `in.(...)`: double-quote each value so a dot or comma in a host cannot split the list.
  const quoted = keys.map((key) => `"${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",");
  return `dedupe_key=${encodeURIComponent(`in.(${quoted})`)}`;
}

function toRecord(row: AttentionDbRow): AttentionRecord {
  return {
    id: row.id,
    key: row.dedupe_key,
    class: row.class,
    action: row.action,
    surface: row.surface,
    summary: row.summary,
    row_id: row.row_id === null ? null : Number(row.row_id),
    row_state: row.row_state,
    job: row.job,
    job_ok: row.job_ok,
    error: row.error,
    recorded_at: row.recorded_at,
    status: row.status,
  };
}

/** Raise the pending events for the current attention reasons. Returns how many were inserted. */
export async function raiseAttention(reasons: AttentionReason[]): Promise<number> {
  if (reasons.length === 0) return 0;
  const unique = new Map<string, AttentionReason>();
  for (const reason of reasons) if (!unique.has(reason.key)) unique.set(reason.key, reason);
  const keys = [...unique.keys()];

  const existing = await selectRowsStrict<Pick<AttentionDbRow, "dedupe_key" | "status">>(
    TABLE,
    `select=dedupe_key,status&${keyFilter(keys)}&order=recorded_at.desc&limit=200`,
  );
  // The ledger is optional until the SQL is applied; an unreadable table is not a reason to fail the
  // page or to hammer inserts. The next render retries.
  if (!existing.ok) return 0;
  const open = new Set<string>();
  for (const row of existing.rows) if (OPEN_STATUSES.has(row.status)) open.add(row.dedupe_key);

  let inserted = 0;
  for (const reason of unique.values()) {
    if (open.has(reason.key)) continue;
    const plan = planAttentionResponse(reason);
    const result = await insertRow<AttentionDbRow>(TABLE, {
      dedupe_key: plan.key,
      class: plan.class,
      action: plan.action,
      surface: plan.surface ?? null,
      summary: plan.title ?? plan.message ?? (plan.job ? `run job ${plan.job}` : plan.key),
      title: plan.title ?? null,
      source: plan.source ?? null,
      done_when: plan.doneWhen ?? null,
      property: plan.property ?? null,
      message: plan.message ?? null,
      job: plan.job ?? null,
      status: "pending",
    });
    if (result.ok) inserted += 1;
    // A unique-index conflict (another page raised the same key first) is not an error worth failing the page for.
  }
  return inserted;
}

/** The latest event for each of the current attention keys, newest first. */
export async function readAttentionRecords(reasons: AttentionReason[]): Promise<AttentionRecord[]> {
  if (reasons.length === 0) return [];
  const keys = [...new Set(reasons.map((reason) => reason.key))];
  const result = await selectRowsStrict<AttentionDbRow>(
    TABLE,
    `select=*&${keyFilter(keys)}&order=recorded_at.desc&limit=200`,
  );
  if (!result.ok) return [];
  const latest = new Map<string, AttentionRecord>();
  for (const row of result.rows) {
    if (!latest.has(row.dedupe_key)) latest.set(row.dedupe_key, toRecord(row));
  }
  // Keep the banner's order so the card reads top-down like the fire reasons.
  return keys.map((key) => latest.get(key)).filter((record): record is AttentionRecord => Boolean(record));
}
