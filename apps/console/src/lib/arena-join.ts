import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  ARENA_SEASON_WINDOWS,
  OPENING_ACTION_POINTS,
  allTimeLadder,
  buildSeasonRecords,
  currentSeasonId,
  seasonById,
  seasonIdForDay,
  soloLadder,
  type BeaconRow,
  type SeasonWindow,
} from "@/lib/arena-social";
import { validatePlayerHandle } from "@/lib/beacon";

/**
 * #718: the public opening entry and its server-side signer.
 *
 * The existing signed write path (`POST /api/arena/beacon`) is a client-signed daily beacon: the caller must hold
 * `ARENA_BEACON_SECRET`, which a stranger on the live page cannot have. This module is the other half of the same
 * pattern, not a second auth scheme:
 *
 *  1. the **server** chooses the entry (`player`, `season`, `day`, `points`, `nonce`, `issuedAt`) so a visitor cannot
 *     name its own points;
 *  2. the **server** signs the canonical form with HMAC-SHA256 using a key read from `ARENA_BEACON_SECRET`, exactly
 *     as `lib/beacon.ts` does for a daily beacon;
 *  3. a non-production process with no key uses an ephemeral in-process key so the path is testable without a
 *     committed secret, and the route reports `signer: "ephemeral"` rather than pretending the entry is durable;
 *  4. the store is the same `arena_beacons` table the ladders already read, so the handle and rank are derived from
 *     the persisted rows, not from a cookie or a client claim.
 *
 * Production with no key fails closed (`resolveArenaSigningKey()` returns `null` and the route answers 503).
 */

export interface ArenaEntryPayload {
  player: string;
  /** The social season the UTC day belongs to. */
  season: string;
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  points: number;
  nonce: string;
  /** ISO instant the server stamped the entry. */
  issuedAt: string;
}

export interface ArenaSigningKey {
  key: string;
  source: "env" | "ephemeral";
  ephemeral: boolean;
}

let ephemeralKey: string | null = null;

/**
 * The key is never committed and never logged. A test process (or a non-production preview) gets a random key that
 * exists only for this process; production refuses to sign without `ARENA_BEACON_SECRET`.
 */
export function resolveArenaSigningKey(): ArenaSigningKey | null {
  const fromEnv = process.env.ARENA_BEACON_SECRET?.trim();
  if (fromEnv) return { key: fromEnv, source: "env", ephemeral: false };
  if (process.env.NODE_ENV === "production") return null;
  if (!ephemeralKey) ephemeralKey = randomBytes(32).toString("hex");
  return { key: ephemeralKey, source: "ephemeral", ephemeral: true };
}

/** The exact bytes the HMAC covers, newline-joined so a field cannot run into the next one. */
export function canonicalArenaEntry(payload: ArenaEntryPayload): string {
  return [payload.player, payload.season, payload.day, payload.points, payload.nonce, payload.issuedAt].join("\n");
}

export function signArenaEntry(payload: ArenaEntryPayload, key: string): string {
  return createHmac("sha256", key).update(canonicalArenaEntry(payload)).digest("hex");
}

/** Constant-time verification, used by the test and by any later reader that wants to check a stored signature. */
export function verifyArenaEntry(payload: ArenaEntryPayload, signature: string, key: string): boolean {
  const supplied = Buffer.from(signature, "hex");
  const wanted = Buffer.from(signArenaEntry(payload, key), "hex");
  return supplied.length === wanted.length && timingSafeEqual(supplied, wanted);
}

/**
 * Build the one opening entry a handle gets for a season. The nonce is deterministic (`opening-<season>`) so the
 * table's `unique (player, nonce)` rejects a second opening entry even on a later UTC day, and
 * `unique (player, day)` rejects a second write on the same day. The caller passes a server clock, never the body.
 */
export function createArenaEntry(player: string, now: number): ArenaEntryPayload {
  const day = new Date(now).toISOString().slice(0, 10);
  const season = seasonIdForDay(day);
  return {
    player,
    season,
    day,
    points: OPENING_ACTION_POINTS,
    nonce: `opening-${season}`,
    issuedAt: new Date(now).toISOString(),
  };
}

/** A handle is accepted only if the same verifier the beacon uses accepts it. */
export function normaliseJoinHandle(raw: unknown): string | null {
  return validatePlayerHandle(raw) ? raw.trim() : null;
}

export interface PlayerStanding {
  handle: string;
  /** All-time rank: the one rank that survives a season reset by construction. */
  rank: number | null;
  points: number;
  seasonId: string;
  seasonRank: number | null;
  seasonPoints: number;
}

/**
 * Derive a player's visible standing from persisted rows. `windows` is an argument so the test can model a season-id
 * change without editing the committed season list: the same rows, a new window, the same all-time handle and rank.
 */
export function derivePlayerStanding(
  rows: readonly BeaconRow[],
  handle: string,
  options: { today?: string; windows?: readonly SeasonWindow[] } = {},
): PlayerStanding {
  const today = options.today ?? new Date().toISOString().slice(0, 10);
  const windows = options.windows ?? ARENA_SEASON_WINDOWS;
  const seasons = buildSeasonRecords(rows, [], windows);
  const state = { seasons };
  const allTime = allTimeLadder(state).find((row) => row.handle === handle) ?? null;
  const seasonId = currentSeasonId(seasons, today, windows);
  const season = seasonById(state, seasonId);
  const seasonRow = soloLadder(season).find((row) => row.handle === handle) ?? null;
  return {
    handle,
    rank: allTime?.rank ?? null,
    points: allTime?.points ?? 0,
    seasonId,
    seasonRank: seasonRow?.rank ?? null,
    seasonPoints: seasonRow?.points ?? 0,
  };
}
