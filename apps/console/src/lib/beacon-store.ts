import { ARENA_ENTRY_CAP, capWindow, type ArenaKeyWindow, type EntryCapState } from "./arena-key";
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
  /**
   * #1070: the cap identity carried by the credited row. `wallet:<address>` for a minted agent key,
   * `source:<sha256>` for an anonymous page visit. Storing it is what lets a later request count the entries this
   * identity already used instead of trusting a client-supplied counter.
   */
  agentKey?: string;
  /** The address behind a keyed entry, so the row itself says which identity it belongs to. Never an IP. */
  agentAddress?: string;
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
        ...(payload.agentKey ? { agent_key: payload.agentKey } : {}),
        ...(payload.agentAddress ? { wallet: payload.agentAddress } : {}),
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

export type EntryCapRead =
  | { ok: true; state: EntryCapState; window: ArenaKeyWindow }
  | { ok: false; reason: "not_configured" | "unavailable" };

/**
 * #1070: count the entries an agent key has already used inside the rolling window, **in the store**.
 *
 * The count is a filtered select on the rows the arena already writes (`agent_key`, `created_at`), not a client
 * counter and not an in-memory bucket: a restart, a second instance or a fresh join cannot reset it. The query is
 * bounded by the cap (at most `maxEntries` rows are relevant) and ordered oldest-first so the answer can say when the
 * window clears.
 *
 * A residual race is stated rather than hidden: two simultaneous requests can both read `used = max - 1` and both
 * insert. The database's `(player, day)` / `(player, nonce)` constraints still prevent the same handle being credited
 * twice; the cap's exactness under a simultaneous burst would need a constraint or a counter row, which this row does
 * not add. The practical gate is that a scripted agent is sequential, and the cap refuses the next call.
 */
export async function readEntryCap(agentKey: string, now: number = Date.now()): Promise<EntryCapRead> {
  const cfg = config();
  if (!cfg) return { ok: false, reason: "not_configured" };
  const since = new Date(now - ARENA_ENTRY_CAP.windowMs).toISOString();
  const query =
    `agent_key=eq.${encodeURIComponent(agentKey)}` +
    `&created_at=gte.${encodeURIComponent(since)}` +
    "&select=created_at&order=created_at.asc";
  try {
    const res = await fetch(`${cfg.url}/rest/v1/${TABLE}?${query}`, {
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return { ok: false, reason: "unavailable" };
    const rows = (await res.json()) as Array<{ created_at?: string }>;
    const used = rows.length;
    const oldestRaw = rows[0]?.created_at;
    const oldestAt = oldestRaw && Number.isFinite(Date.parse(oldestRaw)) ? Date.parse(oldestRaw) : null;
    const window = capWindow(used, oldestAt, now);
    return {
      ok: true,
      state: {
        used,
        max: ARENA_ENTRY_CAP.maxEntries,
        remaining: window.remaining,
        resetsAt: window.resetsAt,
        retryAfterSeconds: window.retryAfterSeconds,
      },
      window,
    };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}

export type CappedInsert =
  | { ok: true }
  | { ok: false; reason: "replayed" | "not_configured" | "unavailable" | "entry_cap"; window?: ArenaKeyWindow };

/**
 * The only insert a keyed entry is allowed to use: count first, then write, and return the cap window when it trips.
 * Keeping this beside the insert means a route cannot credit a row without the cap by accident.
 */
export async function insertBeaconCapped(
  payload: StoredBeacon,
  agentKey: string,
  now: number = Date.now(),
): Promise<CappedInsert> {
  const cap = await readEntryCap(agentKey, now);
  if (!cap.ok) return { ok: false, reason: cap.reason };
  if (cap.state.used >= ARENA_ENTRY_CAP.maxEntries) {
    return { ok: false, reason: "entry_cap", window: cap.window };
  }
  const stored = await insertBeacon({ ...payload, agentKey });
  return stored.ok ? { ok: true } : { ok: false, reason: stored.reason };
}
