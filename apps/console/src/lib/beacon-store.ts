import type { BeaconPayload } from "./beacon";

/**
 * The database side of the daily beacon: one insert, and the unique constraints are the replay gate.
 *
 * The table is `public.arena_beacons`; its DDL is in `apps/console/sql/arena_beacons.sql`, applied by hand. It is not
 * under `supabase/migrations/` because the operator decided on 2026-11-28 that schema migrations are not published in
 * this repository, and `scripts/check-migrations-private.mjs` fails the build if a path under `supabase/` is tracked.
 * The SQL file in `apps/console/sql/` is the operator's copy to paste into the private migration stream; this module
 * never runs DDL.
 *
 * **Why one table rather than a separate `arena_beacon_nonces` table.** A nonce table would be a second write and a
 * second source of truth, and a read-then-insert replay check can still race. The beacon row itself carries
 * `unique (player, nonce)` *and* `unique (player, day)`: the first makes a replayed packet a conflict, the second
 * enforces the game rule of one activity beacon per player per day. A single insert either credits the points or
 * returns 409 — no window in which two requests both pass a check.
 *
 * No IP address, user agent, wallet address or email is written. The row is the player's chosen handle, the UTC day,
 * the points they claimed, the nonce and the insert time.
 */

const TABLE = "arena_beacons";

export type InsertBeaconResult =
  | { ok: true }
  | { ok: false; reason: "replayed" | "not_configured" | "unavailable" };

/**
 * #718: a server-signed opening entry carries two extra fields the client-signed beacon never has. They are optional
 * so the existing daily-beacon path is unchanged, and the SQL columns are nullable for the same reason.
 */
export interface StoredBeacon extends BeaconPayload {
  issuedAt?: string;
  signature?: string;
}

interface SupabaseConfig {
  url: string;
  key: string;
}

function config(): SupabaseConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  return { url: url.replace(/\/$/, ""), key };
}

/**
 * Insert the beacon and let PostgREST's unique violation answer replay.
 *
 * `Prefer: return=minimal` keeps the row out of the response; the route has no reason to echo what it just stored.
 * A 409 is the replay signal — both `(player, nonce)` and `(player, day)` raise the same conflict class, and either
 * one means this packet must not credit points twice.
 */
export async function insertBeacon(payload: StoredBeacon): Promise<InsertBeaconResult> {
  const cfg = config();
  if (!cfg) return { ok: false, reason: "not_configured" };

  try {
    const res = await fetch(`${cfg.url}/rest/v1/${TABLE}`, {
      method: "POST",
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        player: payload.player,
        day: payload.day,
        points: payload.points,
        nonce: payload.nonce,
        ...(payload.issuedAt ? { issued_at: payload.issuedAt } : {}),
        ...(payload.signature ? { signature: payload.signature } : {}),
      }),
      cache: "no-store",
    });
    if (res.status === 409) return { ok: false, reason: "replayed" };
    if (!res.ok) return { ok: false, reason: "unavailable" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
