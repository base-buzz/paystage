import { NextResponse } from "next/server";

import { ARENA_ENTRY_CAP, readBearer, requestIdentity, type ArenaIdentity } from "@/lib/arena-key";
import { derivePlayerStanding, normaliseJoinHandle } from "@/lib/arena-join";
import { readEntryCap } from "@/lib/beacon-store";
import { BEACON_READ_QUERY } from "@/lib/arena-social-source";
import { selectRowsStrict } from "@/lib/supabase";
import type { BeaconRow } from "@/lib/arena-social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

/** The plain-words basis for every number this endpoint serves. */
export const SCORE_BASIS =
  "This score counts entries — credited arena rows (an opening entry or a play), each worth the points the server set. It does not count settlements, and it does not count HTTP calls.";

function fail(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  return NextResponse.json({ ok: false, code, error: code, detail, ...extra }, { status, headers: NO_STORE });
}

function rowsFor(identity: ArenaIdentity): string {
  return (
    `select=player,day,points&agent_key=eq.${encodeURIComponent(identity.id)}` + "&order=day.asc&limit=5000"
  );
}

/**
 * #1070: `GET /api/arena/score` — the "read score" step for a returning agent.
 *
 * Requires `Authorization: Bearer <key>`; a request without one is `401 missing_key`, never an anonymous read that
 * looks like an empty score. The body carries three separate things so an agent cannot mistake one for another:
 *
 *   - `entries`: the cap accounting for this key (used / max / remaining / resetsAt);
 *   - `players`: the handles this key has credited, with points and rank derived from the same persisted rows the
 *     page reads;
 *   - `counts` + `basis`: the score's basis in plain words, because a number without its basis is the defect this row
 *     exists to prevent.
 */
export async function GET(request: Request): Promise<Response> {
  const bearer = readBearer(request);
  if (!bearer.present) {
    return fail(401, "missing_key", "send Authorization: Bearer <key>; mint one at POST /api/arena/key", {
      keyEndpoint: "/api/arena/key",
    });
  }
  const identity = requestIdentity(request);
  if (!identity.ok) {
    return fail(401, identity.reason, "the bearer key is invalid or expired; mint a fresh one at POST /api/arena/key", {
      keyEndpoint: "/api/arena/key",
    });
  }

  const now = Date.now();
  const [cap, own, ladder] = await Promise.all([
    readEntryCap(identity.identity.id, now),
    selectRowsStrict<BeaconRow>("arena_beacons", rowsFor(identity.identity)),
    selectRowsStrict<BeaconRow>("arena_beacons", BEACON_READ_QUERY),
  ]);

  if (!cap.ok) {
    return fail(
      503,
      cap.reason === "not_configured" ? "store_not_configured" : "store_unavailable",
      "the entry counter could not be read, so the score is unavailable rather than empty",
    );
  }
  if (!own.ok) {
    return fail(
      503,
      own.reason === "not_configured" ? "store_not_configured" : own.reason,
      "the score rows could not be read, so the score is unavailable rather than empty",
    );
  }

  /**
   * A rank is a position against the whole ladder. When that read fails the handles are still listed with their own
   * points and `rank: null` — an unreadable ladder is not a rank of 1.
   */
  const ladderRows: BeaconRow[] = ladder.ok ? ladder.rows : [];
  const rankReadable = ladder.ok;
  const handles = [...new Set(own.rows.map((row) => row.player))];
  const players = handles
    .map((handle) => {
      const safe = normaliseJoinHandle(handle) ?? handle;
      const standing = derivePlayerStanding(ladderRows, safe);
      return {
        handle: safe,
        points: standing.points,
        seasonPoints: standing.seasonPoints,
        rank: rankReadable ? standing.rank : null,
        seasonRank: rankReadable ? standing.seasonRank : null,
      };
    })
    .sort((a, b) => b.points - a.points || a.handle.localeCompare(b.handle));

  return NextResponse.json(
    {
      ok: true,
      keyType: identity.identity.kind,
      address: identity.identity.address,
      keyExpiresAt: identity.expiresAt ? new Date(identity.expiresAt).toISOString() : null,
      entries: {
        used: cap.state.used,
        max: ARENA_ENTRY_CAP.maxEntries,
        remaining: cap.state.remaining,
        windowSeconds: cap.window.windowSeconds,
        resetsAt: new Date(cap.state.resetsAt).toISOString(),
        retryAfterSeconds: cap.state.retryAfterSeconds,
      },
      players,
      counts: "entries",
      basis: SCORE_BASIS,
      rankReadable,
      rule:
        "An entry is one credited arena row. The cap is per key and per rolling window; joining or playing again does not reset it.",
    },
    { status: 200, headers: NO_STORE },
  );
}
