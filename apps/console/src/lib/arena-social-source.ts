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
import {
  buildSeasonRecords,
  deriveCrown,
  type BeaconRow,
  type CrownHold,
  type SeasonRecord,
} from "@/lib/arena-social";
import { selectRowsStrict } from "@/lib/supabase";

/** Newest last: the records are built in season order and the rows are summed, not sampled. */
export const BEACON_READ_QUERY = "select=player,day,points&order=day.asc&limit=50000";

export type ArenaSocialRead =
  | { ok: true; seasons: SeasonRecord[]; crown: CrownHold | null; source: "arena_beacons" }
  | { ok: false; reason: "not_configured" | "no_service_key" | "forbidden" | "unreachable" };

/**
 * #677: the crown is derived from the same rows as the ladders, on every read. No holder is stored, so there is no
 * path by which a request, an admin action or a previous response could hand the seat to someone the ladder does
 * not put at rank 1.
 */
export async function readArenaSocial(
  today: string = new Date().toISOString().slice(0, 10),
): Promise<ArenaSocialRead> {
  const result = await selectRowsStrict<BeaconRow>("arena_beacons", BEACON_READ_QUERY);
  if (!result.ok) return { ok: false, reason: result.reason };
  return {
    ok: true,
    seasons: buildSeasonRecords(result.rows, ARENA_ROSTER),
    crown: deriveCrown(result.rows, { today }),
    source: "arena_beacons",
  };
}
