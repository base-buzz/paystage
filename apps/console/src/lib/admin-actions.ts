import "server-only";

import type { OverviewWindow } from "@/lib/admin-overview";
import { asCount } from "@/lib/numeric";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The dashboard's Tier-3 actionable table (plan §3), from `backlog_rows`.
 *
 * The plan names four row kinds: blocked rows ranked by how many they block, stale rows, properties
 * with a broken promise, and recent guard refusals. This module ships the first: open rows held by a
 * blocking gate, ranked by how many other open rows share that gate, then the claimable rows behind
 * them. The other three are deliberately not here, and the reasons are in the findings:
 *
 *   - **stale rows** need a filed-at timestamp `backlog_rows` does not carry (the same gap
 *     `admin-queue.ts` names), so "stale" would be a guess wearing a date;
 *   - **broken-promise properties** need `public.conversions` / `loop.property_facts` (§5), neither
 *     of which exists yet;
 *   - **guard refusals** have no underlying record page to open, and a row whose whole-row click
 *     lands nowhere is a fake affordance. They stay out until there is a record to open.
 *
 * **Every row is a whole-row link to the underlying record**, not a per-cell link: the table renders
 * one `<tr>` click target per row, the same pattern `ProspectsTable` uses, pointing at `/backlog#n<id>`
 * — the anchor the public backlog table already gives every row.
 *
 * The row reader lives here rather than in `admin-queue.ts` so the BFF and the Queue tab read the same
 * query; `admin-queue.ts` imports it from here.
 */

export interface QueueRow {
  id: number;
  title: string;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
  /** Filing time: the earliest import that carried the row, not the DB insert time (#1167). */
  filed_at: string | null;
}

/** `backlog_rows` as PostgREST returns it when `id` is selected `::text`. */
interface BacklogDbRow {
  id: string | null;
  title: string | null;
  gate: string | null;
  claimed_by: string | null;
  lease_expires_at: string | null;
  filed_at: string | null;
}

export type BacklogRead =
  | { ok: true; rows: QueueRow[] }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

const BACKLOG_PAGE = 1_000;
const BACKLOG_MAX = 10_000;
const GATE_NONE = /^(none|unknown|-|)$/i;

export function isBlocking(gate: string | null): boolean {
  return Boolean(gate && !GATE_NONE.test(gate.trim()));
}

/** Read the open rows once, paginated at PostgREST's cap. A failure is a named state, never []. */
export async function readOpenBacklogRows(): Promise<BacklogRead> {
  const rows: QueueRow[] = [];
  for (let offset = 0; ; offset += BACKLOG_PAGE) {
    const result = await selectRowsStrict<BacklogDbRow>(
      "backlog_rows",
      `select=id::text,title,gate,claimed_by,lease_expires_at,filed_at&status=eq.open&order=id.asc&limit=${BACKLOG_PAGE}&offset=${offset}`,
    );
    if (!result.ok) return { ok: false, reason: result.reason };
    for (const row of result.rows) {
      const id = asCount(row.id);
      /* A row without a readable id cannot be ranked or shown honestly; skip it rather than inventing 0. */
      if (id === null) continue;
      rows.push({
        id,
        title: typeof row.title === "string" ? row.title : "",
        gate: typeof row.gate === "string" ? row.gate : null,
        claimed_by: typeof row.claimed_by === "string" ? row.claimed_by : null,
        lease_expires_at: typeof row.lease_expires_at === "string" ? row.lease_expires_at : null,
        filed_at: typeof row.filed_at === "string" ? row.filed_at : null,
      });
    }
    if (rows.length > BACKLOG_MAX) return { ok: false, reason: "unreachable" };
    if (result.rows.length < BACKLOG_PAGE) break;
  }
  return { ok: true, rows };
}

export type ActionKind = "blocked" | "claimable";

export interface ActionRow {
  id: number;
  title: string;
  gate: string | null;
  kind: ActionKind;
  /** How many open rows share this row's gate. 0 for a claimable row. */
  rank: number;
  /** The underlying record, used by the table's whole-row click. */
  href: string;
}

export interface ActionTable {
  state: "ok" | "unavailable";
  window: OverviewWindow;
  computed_at: string | null;
  rows: ActionRow[];
  /** Open rows actually read, the denominator behind the ranking. Null when unread. */
  n: number | null;
  note?: string;
}

/** How many rows the table prints before it becomes a second backlog. */
export const ACTION_LIMIT = 12;

function failureNote(reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable"): string {
  if (reason === "not_configured") return "backlog table not configured";
  if (reason === "no_service_key") return "backlog table needs a service key";
  if (reason === "forbidden") return "backlog table refused the read";
  return "backlog table unreachable";
}

/**
 * Pure shaping, so the ranking and the "not read" state have tests without a database.
 *
 * Ordering is the actionable order: a gate held by six open rows comes before one held by two; a tie
 * breaks on the oldest row number. Claimable rows (nothing blocking them) come last, oldest first.
 * A lease that has expired counts as claimable — a dead claim must not hide work.
 */
export function buildActions(read: BacklogRead, window: OverviewWindow, now: number): ActionTable {
  if (!read.ok) {
    return { state: "unavailable", window, computed_at: null, rows: [], n: null, note: failureNote(read.reason) };
  }

  const gateCount = new Map<string, number>();
  for (const row of read.rows) {
    if (!isBlocking(row.gate)) continue;
    const gate = (row.gate as string).trim();
    gateCount.set(gate, (gateCount.get(gate) ?? 0) + 1);
  }

  const blocked = read.rows
    .filter((row) => isBlocking(row.gate))
    .map((row) => ({ row, rank: gateCount.get((row.gate as string).trim()) ?? 1 }))
    .sort((a, b) => b.rank - a.rank || a.row.id - b.row.id);

  const claimable = read.rows
    .filter((row) => {
      if (isBlocking(row.gate)) return false;
      const lease = row.lease_expires_at ? Date.parse(row.lease_expires_at) : Number.NaN;
      return !row.claimed_by || !Number.isFinite(lease) || lease <= now;
    })
    .sort((a, b) => a.id - b.id);

  const rows: ActionRow[] = [
    ...blocked.map(({ row, rank }) => ({
      id: row.id,
      title: row.title,
      gate: row.gate,
      kind: "blocked" as const,
      rank,
      href: `/backlog#n${row.id}`,
    })),
    ...claimable.map((row) => ({
      id: row.id,
      title: row.title,
      gate: row.gate,
      kind: "claimable" as const,
      rank: 0,
      href: `/backlog#n${row.id}`,
    })),
  ].slice(0, ACTION_LIMIT);

  return {
    state: "ok",
    window,
    computed_at: new Date(now).toISOString(),
    rows,
    n: read.rows.length,
    ...(read.rows.length > rows.length ? { note: `the first ${rows.length} of ${read.rows.length} open rows` } : {}),
  };
}

export async function readActions(window: OverviewWindow, now: number = Date.now()): Promise<ActionTable> {
  return buildActions(await readOpenBacklogRows(), window, now);
}
