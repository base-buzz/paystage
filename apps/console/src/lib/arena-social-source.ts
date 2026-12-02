/**
 * The live read behind the Arena's social layer (#636).
 *
 * The only input is the existing `arena_beacons` table: one signed row per player per UTC day. Class and guild are
 * roster facts (`arena-roster.ts`), not beacon fields. Nothing here writes a row, and nothing here selects a wallet,
 * an amount or a transaction: points are the unit.
 *
 * A failed read is returned as a reason, so the page prints "unreadable" rather than an empty ladder that would read
 * as "nobody has played".
 */
import { ARENA_ROSTER } from "@/lib/arena-roster";
import { buildSeasonRecords, type BeaconRow, type SeasonRecord } from "@/lib/arena-social";
import { selectRowsStrict } from "@/lib/supabase";

/** Newest last: the records are built in season order and the rows are summed, not sampled. */
export const BEACON_READ_QUERY = "select=player,day,points&order=day.asc&limit=50000";

export type ArenaSocialRead =
  | { ok: true; seasons: SeasonRecord[]; source: "arena_beacons" }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

export async function readArenaSocial(): Promise<ArenaSocialRead> {
  const result = await selectRowsStrict<BeaconRow>("arena_beacons", BEACON_READ_QUERY);
  if (!result.ok) return { ok: false, reason: result.reason };
  return { ok: true, seasons: buildSeasonRecords(result.rows, ARENA_ROSTER), source: "arena_beacons" };
}
