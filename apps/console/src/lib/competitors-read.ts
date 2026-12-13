import "server-only";

import { countRows, selectRowsStrict } from "@/lib/supabase";
import type { ChangeRow } from "@/lib/competitors";

/**
 * The Competitors tab's two reads (#1182).
 *
 * **The feed is `competitor_changes`, not `competitors`.** A page of names is what the row says the
 * feed must stop being, so the lead panel reads the appended events for the last seven days. The
 * snapshot header is a count plus the newest `fetched_at` from `competitor_snapshots`.
 *
 * A failed read is named, never rendered as zero: the component prints the reason. Both tables are
 * service-role only (RLS on, no policy), so the anon-key fallback is refused by `selectRowsStrict`
 * rather than silently returning an empty list.
 */

export type ReadState<T> =
  | { state: "ok"; value: T }
  | { state: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

export interface SnapshotStats {
  readonly count: number;
  readonly asOf: string | null;
}

const FEED_FIELDS = "id,competitor_id,field,before,after,classification,evidence_url,snapshot_sha,seen_at";
const FEED_LIMIT = 500;

export async function readCompetitorFeed(now: string | number | Date, days = 7): Promise<ReadState<ChangeRow[]>> {
  const end = new Date(now).getTime();
  const start = new Date(end - days * 24 * 60 * 60 * 1_000).toISOString();
  const query =
    `select=${FEED_FIELDS}` +
    `&seen_at=gte.${encodeURIComponent(start)}` +
    `&order=seen_at.desc&limit=${FEED_LIMIT}`;
  const result = await selectRowsStrict<ChangeRow>("competitor_changes", query);
  if (!result.ok) return { state: result.reason };
  return { state: "ok", value: result.rows };
}

export async function readSnapshotStats(): Promise<ReadState<SnapshotStats>> {
  const latest = await selectRowsStrict<{ fetched_at: string }>(
    "competitor_snapshots",
    "select=fetched_at&order=fetched_at.desc&limit=1",
  );
  if (!latest.ok) return { state: latest.reason };
  const counted = await countRows("competitor_snapshots", "competitor_id=not.is.null");
  if (!counted.ok) return { state: counted.reason };
  return {
    state: "ok",
    value: { count: counted.count, asOf: latest.rows[0]?.fetched_at ?? null },
  };
}

export interface CompetitorsData {
  readonly feed: ReadState<ChangeRow[]>;
  readonly snapshots: ReadState<SnapshotStats>;
  readonly readAt: string;
}

export async function readCompetitors(now: string | number | Date): Promise<CompetitorsData> {
  const [feed, snapshots] = await Promise.all([readCompetitorFeed(now), readSnapshotStats()]);
  return { feed, snapshots, readAt: new Date(now).toISOString() };
}
