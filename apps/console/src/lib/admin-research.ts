import "server-only";

import { windowBounds, type OverviewWindow } from "@/lib/admin-overview";
import type { Bucket } from "@/lib/admin-format";
import { SEED_SELECT, type Seed, type SeedStatus } from "@/lib/seeds";
import { selectRowsStrict } from "@/lib/supabase";

/**
 * The Research tab: the subjects the queue is topped up from, and whether a closed subject produced rows.
 *
 * **Why `research_seeds` and not `docs/state/*.jsonl`.** The task named the JSONL files the ops tree
 * carries (`alpha-sources.jsonl`, `artefact-ledger.jsonl`, `research-*.jsonl`). Only
 * `docs/state/artefact-ledger.jsonl` exists in the product repo, and nothing in the console reads a
 * `docs/state` JSONL at request time — the console deploys without the repository. The live table that
 * actually holds subjects, their status, their dates and their produced rows is `research_seeds`
 * (read by `/manifest` through the same helper), so that is the source. The JSONL gap is listed on the
 * tab and in the gap table rather than papered over with a committed snapshot.
 *
 * A subject is **opened** when `created_at` falls in the window and **closed** when a decision has been
 * recorded (`answered` or `rejected`) and `updated_at` falls in it. `promoted` is a transition to
 * backlog rows, not a close, so it is counted separately — folding it into "closed" would claim work
 * that is still in progress is done.
 */

export type ResearchReadState =
  | { state: "ok"; seeds: Seed[] }
  | { state: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

export interface ResearchData {
  window: OverviewWindow;
  readAt: string;
  read: ResearchReadState;
  /** The newest `updated_at` across the seeds, or null when the read failed. The snapshot's own date. */
  asOf: string | null;
  n: number | null;
  statusMix: Bucket[];
  openedPerWeek: Bucket[];
  closedPerWeek: Bucket[];
  closedInWindow: number | null;
  /** Closed subjects whose findings produced at least one backlog row. */
  findingsWithRows: number | null;
  /** The number of backlog rows those findings filed. */
  rowsFiled: number | null;
  /** The oldest subject still `open`, across all time — not limited to the window. */
  oldestOpen: { id: string; question: string; createdAt: string; ageDays: number } | null;
}

const DAY_MS = 86_400_000;
const CLOSED: readonly SeedStatus[] = ["answered", "rejected"];

function isClosed(status: string): boolean {
  return (CLOSED as readonly string[]).includes(status);
}

/** Monday-UTC date keys covering [start, end), gaps included. A 24h window can touch two weeks. */
export function weekBuckets(start: number, end: number): string[] {
  const first = new Date(start);
  const day = first.getUTCDay();
  const mondayOffset = (day + 6) % 7;
  let at = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate() - mondayOffset);
  const keys: string[] = [];
  while (at < end) {
    keys.push(new Date(at).toISOString().slice(0, 10));
    at += 7 * DAY_MS;
  }
  return keys;
}

function weekKey(at: number): string {
  const date = new Date(at);
  const offset = (date.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - offset)).toISOString().slice(0, 10);
}

function bucket(keys: string[], rows: { at: number }[]): Bucket[] {
  const counts = new Map(keys.map((key) => [key, 0]));
  for (const row of rows) {
    const key = weekKey(row.at);
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => ({ key, count }));
}

export function buildResearch(read: ResearchReadState, window: OverviewWindow, now: number): ResearchData {
  if (read.state !== "ok") {
    return {
      window,
      readAt: new Date(now).toISOString(),
      read,
      asOf: null,
      n: null,
      statusMix: [],
      openedPerWeek: [],
      closedPerWeek: [],
      closedInWindow: null,
      findingsWithRows: null,
      rowsFiled: null,
      oldestOpen: null,
    };
  }

  const seeds = read.seeds;
  const bounds = windowBounds(window, now);
  const keys = weekBuckets(bounds.start, bounds.end);

  const opened = seeds
    .map((seed) => ({ seed, at: Date.parse(seed.created_at) }))
    .filter((entry) => Number.isFinite(entry.at) && entry.at >= bounds.start && entry.at < bounds.end);
  const closed = seeds
    .map((seed) => ({ seed, at: Date.parse(seed.updated_at) }))
    .filter((entry) => isClosed(entry.seed.status) && Number.isFinite(entry.at) && entry.at >= bounds.start && entry.at < bounds.end);

  const statusCounts = new Map<string, number>();
  const updated: number[] = [];
  for (const seed of seeds) {
    statusCounts.set(seed.status, (statusCounts.get(seed.status) ?? 0) + 1);
    const at = Date.parse(seed.updated_at);
    if (Number.isFinite(at)) updated.push(at);
  }

  const open = seeds
    .filter((seed) => seed.status === "open")
    .map((seed) => ({ seed, at: Date.parse(seed.created_at) }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
  const oldest = open[0] ?? null;

  let findingsWithRows = 0;
  let rowsFiled = 0;
  for (const entry of closed) {
    const produced = Array.isArray(entry.seed.produced_rows) ? entry.seed.produced_rows : [];
    if (produced.length > 0) {
      findingsWithRows += 1;
      rowsFiled += produced.length;
    }
  }

  return {
    window,
    readAt: new Date(now).toISOString(),
    read,
    asOf: updated.length > 0 ? new Date(Math.max(...updated)).toISOString() : null,
    n: seeds.length,
    statusMix: [...statusCounts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    openedPerWeek: bucket(keys, opened),
    closedPerWeek: bucket(keys, closed),
    closedInWindow: closed.length,
    findingsWithRows,
    rowsFiled,
    oldestOpen: oldest
      ? {
          id: oldest.seed.id,
          question: oldest.seed.question,
          createdAt: new Date(oldest.at).toISOString(),
          ageDays: Math.max(0, Math.floor((now - oldest.at) / DAY_MS)),
        }
      : null,
  };
}

export async function readResearch(window: OverviewWindow, now: number = Date.now()): Promise<ResearchData> {
  const result = await selectRowsStrict<Seed>("research_seeds", SEED_SELECT);
  if (!result.ok) return buildResearch({ state: result.reason }, window, now);
  return buildResearch({ state: "ok", seeds: result.rows }, window, now);
}
