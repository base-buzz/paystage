import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import { ARENA_ENTRY_CAP, readBearer, requestIdentity, type ArenaKeyWindow } from "@/lib/arena-key";
import { resolveArenaSigningKey } from "@/lib/arena-join";
import { DAILY_PLAY_POINTS, OPENING_RULE } from "@/lib/arena-social";
import { verifyBeacon, utcDay, validatePlayerHandle, signBeacon } from "@/lib/beacon";
import { insertBeacon, insertBeaconCapped } from "@/lib/beacon-store";
import { readBodyLimited } from "@/lib/hosted-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

function fail(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  return NextResponse.json({ ok: false, code, error: code, detail, ...extra }, { status, headers: NO_STORE });
}

function capExceeded(window: ArenaKeyWindow): Response {
  return NextResponse.json(
    {
      ok: false,
      code: "entry_cap_reached",
      error: "entry_cap_reached",
      detail: `this key has used all ${window.maxEntries} entries in the rolling window; the cap is per key and playing again does not reset it`,
      retryAfter: window.retryAfterSeconds,
      retryAfterSeconds: window.retryAfterSeconds,
      window: {
        maxEntries: window.maxEntries,
        windowSeconds: window.windowSeconds,
        used: window.used,
        remaining: window.remaining,
        resetsAt: new Date(window.resetsAt).toISOString(),
      },
      counts: "entries",
    },
    { status: 429, headers: { ...NO_STORE, "retry-after": String(window.retryAfterSeconds) } },
  );
}

/**
 * `POST /api/arena/beacon` — the arena's inbound request budget for a player day, in two auth modes.
 *
 * **Signed packet (unchanged):** the body is `{ player, day, points, nonce, signature }`, signed with
 * `ARENA_BEACON_SECRET`. This path is for a client that already holds the secret; it is not the public agent contract.
 *
 * **Keyed play (#1070):** with `Authorization: Bearer <key>`, the body is `{ handle }` and the **server** chooses and
 * signs the packet (one credited play per handle per UTC day, `DAILY_PLAY_POINTS`). The insert goes through the same
 * store cap as a join, so a key that has spent its five entries gets `429 entry_cap_reached` with `retryAfter`.
 *
 * The replay gate is still the insert: `unique (player, day)` rejects a second keyed play on the same handle, and
 * `unique (player, nonce)` rejects a replayed signed packet. No read-then-write check decides replay.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ARENA_BEACON_SECRET?.trim();
  if (!secret) {
    return fail(
      503,
      "beacon_not_configured",
      "this deployment has no ARENA_BEACON_SECRET, so it cannot sign or verify a beacon",
    );
  }

  const bearer = readBearer(request);
  if (bearer.present) {
    const identity = requestIdentity(request);
    if (!identity.ok) {
      return fail(
        401,
        identity.reason,
        "the bearer key is invalid or expired; mint a fresh one at POST /api/arena/key",
        { keyEndpoint: "/api/arena/key" },
      );
    }

    const body = await readBodyLimited(request);
    if (!body.ok) return fail(413, "body_too_large", "beacon bodies are limited to 65,536 characters");
    let parsed: unknown;
    try {
      parsed = body.body ? JSON.parse(body.body) : null;
    } catch {
      return fail(400, "invalid_json", "the beacon body is not JSON");
    }
    const handle = (parsed as { handle?: unknown } | null)?.handle;
    if (!validatePlayerHandle(handle)) {
      return fail(400, "invalid_handle", "pass { handle } — 2–32 characters, not an email, address or IP literal");
    }

    const signer = resolveArenaSigningKey();
    if (!signer) {
      return fail(503, "signer_not_configured", "this deployment has no ARENA_BEACON_SECRET, so it cannot sign a play");
    }

    const now = Date.now();
    const day = utcDay(now);
    const payload = {
      player: handle,
      day,
      points: DAILY_PLAY_POINTS,
      nonce: `play-${day}-${randomBytes(8).toString("hex")}`,
    };
    const signature = signBeacon(payload, signer.key);

    const stored = await insertBeaconCapped(
      {
        ...payload,
        issuedAt: new Date(now).toISOString(),
        signature,
        ...(identity.identity.address ? { agentAddress: identity.identity.address } : {}),
      },
      identity.identity.id,
      now,
    );
    if (!stored.ok) {
      if (stored.reason === "entry_cap" && stored.window) return capExceeded(stored.window);
      if (stored.reason === "replayed") {
        /**
         * The join already credited this handle's UTC day (the table's `unique (player, day)` is the game rule:
         * one credited row per handle per day). A play on the same handle the same day is therefore **idempotent**,
         * not an error: the loop stays callable, and the day is not credited twice.
         */
        return NextResponse.json(
          {
            ok: true,
            credited: false,
            duplicate: true,
            reason: "already_credited_today",
            player: payload.player,
            day: payload.day,
            points: 0,
            counts: "entries",
            detail:
              "this handle already has today's credited entry (the join, or an earlier play); the day is not credited twice",
          },
          { status: 200, headers: NO_STORE },
        );
      }
      return fail(
        503,
        stored.reason === "not_configured" ? "store_not_configured" : "store_unavailable",
        "the beacon table could not be written, so no points were credited",
      );
    }

    return NextResponse.json(
      {
        ok: true,
        credited: true,
        player: payload.player,
        day: payload.day,
        points: payload.points,
        signature,
        keyType: identity.identity.kind,
        counts: "entries",
        rule: OPENING_RULE,
      },
      { status: 200, headers: NO_STORE },
    );
  }

  const body = await readBodyLimited(request);
  if (!body.ok) return fail(413, "body_too_large", "beacon bodies are limited to 65,536 characters");

  let parsed: unknown;
  try {
    parsed = body.body ? JSON.parse(body.body) : null;
  } catch {
    return fail(400, "invalid_json", "the beacon body is not JSON");
  }

  const verified = verifyBeacon(parsed, { secret, now: Date.now() });
  if (!verified.ok) {
    const status =
      verified.reason === "bad_signature"
        ? 401
        : verified.reason === "replayed_nonce"
          ? 409
          : verified.reason === "not_configured"
            ? 503
            : 400;
    const code = verified.reason === "bad_signature" ? "bad_signature" : verified.reason;
    return fail(status, code, "the signed beacon was rejected; a keyed play needs Authorization: Bearer <key>");
  }

  const stored = await insertBeacon(verified.payload);
  if (!stored.ok) {
    if (stored.reason === "replayed") {
      return fail(
        409,
        "replayed_nonce",
        "this player has already credited a beacon for this day or nonce",
      );
    }
    return fail(503, stored.reason, "the beacon table could not be written, so no points were credited");
  }

  return NextResponse.json(
    {
      ok: true,
      credited: true,
      player: verified.payload.player,
      day: verified.payload.day,
      points: verified.payload.points,
      counts: "entries",
    },
    { status: 200, headers: NO_STORE },
  );
}
