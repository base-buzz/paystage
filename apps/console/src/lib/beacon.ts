import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * The arena's daily activity beacon — the whole inbound traffic budget of the game.
 *
 * A player's activity points arrive **once per day**, in one signed request. They do not arrive once per call: 1,000
 * players at 10 calls/min is 14,400,000 calls a day, and a Worker free tier of 100,000 requests/day cannot score the
 * request path. The beacon is the one request per player per day that carries the activity, and the settlement score
 * is read from the `events` table instead (see `arena.ts`).
 *
 * The signed claim is exactly `{ player, day, points, nonce }`:
 *
 *  - `player` is a player-chosen handle. It is **not** an IP address, a wallet address or an email address, and
 *    `validatePlayerHandle` refuses anything of those shapes rather than storing it.
 *  - `day` is the UTC day (`YYYY-MM-DD`). A beacon for another day is stale, even if its signature is valid.
 *  - `points` is an integer in `[0, MAX_BEACON_POINTS]`.
 *  - `nonce` is the replay guard. It is random, at most 64 characters, and must be unique for a player: the
 *    `arena_beacons` table carries `unique (player, nonce)` and `unique (player, day)`, so a replayed signed
 *    packet is rejected by the database even when two requests race. `verifyBeacon` can also reject a nonce it has
 *    already seen (the store-backed path uses the insert conflict instead, because a read-then-write check can race).
 *
 * The signature is HMAC-SHA256 over a canonical newline-joined form, hex-encoded. The secret is
 * `ARENA_BEACON_SECRET` and is read by the route, never by this module: a pure function is testable without the
 * environment, and a missing secret fails closed at the only place that can write a row.
 */

export const BEACON_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
export const BEACON_NONCE_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const BEACON_SIGNATURE_PATTERN = /^[0-9a-fA-F]{64}$/;

/** A day's maximum from one player. Ten thousand is a ceiling for a typo or a forged claim, not a game balance rule. */
export const MAX_BEACON_POINTS = 10_000;

export interface BeaconPayload {
  player: string;
  /** UTC day, `YYYY-MM-DD`. */
  day: string;
  points: number;
  nonce: string;
}

export interface SignedBeacon extends BeaconPayload {
  /** Hex HMAC-SHA256 of `canonicalBeaconPayload(payload)`. */
  signature: string;
}

export type BeaconRejection =
  | "not_configured"
  | "invalid_payload"
  | "bad_signature"
  | "stale_day"
  | "replayed_nonce";

export type BeaconVerification =
  | { ok: true; payload: BeaconPayload }
  | { ok: false; reason: BeaconRejection };

/**
 * `YYYY-MM-DD` in UTC. The beacon's freshness rule is the UTC day because that is the day the server can compute
 * without trusting the caller's clock or time zone.
 */
export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * A player handle is chosen by the player and is the only identifier in the beacon. Reject the shapes that would turn
 * it into a tracker: an email, a 20-byte wallet address, an IPv4/IPv6 literal. A normal handle (`ada`, `x402-pilot`,
 * `pump.01`) passes.
 */
export function validatePlayerHandle(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const handle = raw.trim();
  if (handle.length < 2 || handle.length > 32) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$/.test(handle)) return false;
  if (handle.includes("@")) return false;
  if (/^0x[0-9a-fA-F]{40}$/.test(handle)) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(handle)) return false;
  if (handle.includes(":")) return false;
  return true;
}

/** The exact bytes the HMAC covers. Newline-joined so a field cannot run into the next one. */
export function canonicalBeaconPayload(payload: BeaconPayload): string {
  return `${payload.player}\n${payload.day}\n${payload.points}\n${payload.nonce}`;
}

/** Throws when the secret is absent; the route checks that first and returns `not_configured`. */
export function signBeacon(payload: BeaconPayload, secret: string): string {
  return createHmac("sha256", secret).update(canonicalBeaconPayload(payload)).digest("hex");
}

/** A stable key for a seen-nonce store, scoped to the player. */
export function beaconNonceKey(player: string, nonce: string): string {
  return `${player}\n${nonce}`;
}

function normalise(raw: unknown): BeaconPayload | null {
  if (raw === null || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!validatePlayerHandle(value.player)) return null;
  if (typeof value.day !== "string" || !BEACON_DAY_PATTERN.test(value.day)) return null;
  if (typeof value.points !== "number" || !Number.isSafeInteger(value.points)) return null;
  if (value.points < 0 || value.points > MAX_BEACON_POINTS) return null;
  if (typeof value.nonce !== "string" || !BEACON_NONCE_PATTERN.test(value.nonce)) return null;
  return { player: value.player.trim(), day: value.day, points: value.points, nonce: value.nonce };
}

function signatureOf(raw: unknown): string | null {
  if (raw === null || typeof raw !== "object") return null;
  const signature = (raw as Record<string, unknown>).signature;
  return typeof signature === "string" && BEACON_SIGNATURE_PATTERN.test(signature) ? signature : null;
}

/**
 * Verify a signed beacon.
 *
 * Order matters for the response a client gets: shape first, then the signature, then freshness, then replay. A
 * replay is a *valid* signature over an old day or an already-seen nonce; a stale day is rejected before the nonce
 * store is consulted because there is nothing to replay into today's score.
 *
 * `seenNonces` is the optional in-memory seam for tests and for a caller that already has a set. The route does not
 * use it: it relies on the table's unique constraints, which are correct under concurrent requests.
 */
export function verifyBeacon(
  raw: unknown,
  options: {
    secret: string | null | undefined;
    now: number;
    seenNonces?: ReadonlySet<string> | ((key: string) => boolean);
  },
): BeaconVerification {
  const secret = options.secret?.trim();
  if (!secret) return { ok: false, reason: "not_configured" };

  const payload = normalise(raw);
  if (!payload) return { ok: false, reason: "invalid_payload" };

  const signature = signatureOf(raw);
  if (!signature) return { ok: false, reason: "bad_signature" };

  const expected = signBeacon(payload, secret);
  const supplied = Buffer.from(signature, "hex");
  const wanted = Buffer.from(expected, "hex");
  if (supplied.length !== wanted.length || !timingSafeEqual(supplied, wanted)) {
    return { ok: false, reason: "bad_signature" };
  }

  if (payload.day !== utcDay(options.now)) return { ok: false, reason: "stale_day" };

  if (options.seenNonces) {
    const key = beaconNonceKey(payload.player, payload.nonce);
    const seen =
      typeof options.seenNonces === "function" ? options.seenNonces(key) : options.seenNonces.has(key);
    if (seen) return { ok: false, reason: "replayed_nonce" };
  }

  return { ok: true, payload };
}
