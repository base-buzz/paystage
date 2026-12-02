import "server-only";

import { selectRowsStrict, countRows } from "@/lib/supabase";
import type { BacklogRow } from "@/components/backlog-table";

/**
 * The public backlog, read from `backlog_rows` at request time (#689).
 *
 * The page used to import `backlog.generated.json` — a committed snapshot. On 2026-12-02 it was serving a file a day old while the table
 * held the same 546 rows refreshed hourly, and **every check passed**, because nothing compared the page to the table. The row's real ask
 * is the guard as much as the read, so both live here: the page renders what the table says, and `countFromTable` is what
 * `bin/check-backlog-page-fresh.mjs` compares against the rendered count.
 *
 * Why the fields are derived from `raw` rather than columns: `size`, `priority` and `closed_at` are not columns — the table stores the
 * markdown row verbatim, which is the one thing that cannot disagree with the file. The three regexes below are the same shapes the
 * ops exporter uses; `bin/backlog-export.mjs` remains the writer of the snapshot for anything that still needs a file.
 */
type RowShape = {
  id: number;
  title: string;
  status: string | null;
  gate: string | null;
  raw: string | null;
  body: string | null;
};

const SIZE = /·\s*(?:gate:[^·]*·\s*)?\b([SML])\b\s*$/m;
const PRIORITY = /^\s*-?\s*(?:\*\*|__)?\s*priority:\s*(?:\*\*|__)?\s*top\b/im;
const CLOSED = /(\d{4}-\d{2}-\d{2})/;

/** Map one table row onto the table component's shape. Exported so the check and a fixture can exercise it without a database. */
export function toBacklogRow(row: RowShape): BacklogRow {
  const raw = row.raw ?? "";
  const done = (row.status ?? "").toLowerCase() === "done";
  const size = SIZE.exec(raw)?.[1] ?? null;
  const priority = PRIORITY.test(raw) ? "top" : null;
  const closedAt = done ? (CLOSED.exec(raw)?.[1] ?? null) : null;
  return {
    n: row.id,
    title: row.title,
    done,
    size,
    gate: row.gate && row.gate.toLowerCase() !== "none" ? row.gate : null,
    summary: row.body ?? null,
    closedAt,
    priority,
  };
}

export type BacklogRead =
  | { ok: true; rows: BacklogRow[] }
  | { ok: false; reason: string };

/** Every row, in the table's own order. The page renders exactly this list; nothing is filtered here. */
export async function readBacklogRows(): Promise<BacklogRead> {
  const result = await selectRowsStrict<RowShape>("backlog_rows", "select=id,title,status,gate,raw,body&order=ordinal.asc");
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, rows: result.rows.map(toBacklogRow) };
}

/** The table's count, for the guard. `null` when it cannot be read — never zero, which would look like an empty backlog. */
export async function countFromTable(): Promise<number | null> {
  const result = await countRows("backlog_rows", "select=id");
  return result.ok ? result.count : null;
}
