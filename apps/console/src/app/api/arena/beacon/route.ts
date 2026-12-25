import { randomBytes } from "node:crypto";

import { NextResponse } from "next/server";

import {
  ARENA_KEY_IDENTITY_NOTE,
  resolveArenaIdentity,
  type ArenaKeyWindow,
} from "@/lib/arena-key";
import { resolveArenaSigningKey } from "@/lib/arena-join";
import { DAILY_PLAY_POINTS } from "@/lib/arena-social";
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

function capExceeded(window: ArenaKeyWindow, keyType: "key" | "source"): Response {
  return NextResponse.json(
    {
      ok: false,
      code: "entry_cap_reached",
      error: "entry_cap_reached",
      detail: `this ${keyType} identity has used all ${window.maxEntries} entries in the rolling window; the cap is per key and playing again does not reset it`,
      retryAfter: window.retryAfterSeconds,
      retryAfterSeconds: window.retryAfterSeconds,
      window: {
        maxEntries: window.maxEntries,
        windowSeconds: window.windowSeconds,
        used: window.used,
        remaining: window.remaining,
        resetsAt: new Date(window.resetsAt).toISOString(),
      },
      keyType,
      counts: "entries",
      identity_not_payment: ARENA_KEY_IDENTITY_NOTE,
    },
    { status: 429, headers: { ...NO_STORE, "retry-after": String(window.retryAfterSeconds) } },
  );
}

/**
 * `POST /api/arena/beacon` — the arena's inbound request budget for a player day, in two auth modes.
 *
 * **Signed packet (unchanged):** the body is `{ player, day, points, nonce, signature }`, signed with
 * `ARENA_BEACON_SECRET`. This path is for a client that already holds the secret; it is not the public
 * agent contract.
 *
 * **Keyed play (#1636):** with `Authorization: Bearer psk_…`, the body is `{ handle }` and the
 * **server** chooses and signs the packet (one credited play per handle per UTC day,
 * `DAILY_PLAY_POINTS`). The key is the agent's arena identity and the insert goes through the same
 * per-key entry cap as a join (5 credited entries per rolling 24 hours): the (n+1)th answer is
 * `429 entry_cap_reached` with `retryAfter` and the window. The key is identity, not payment:
 * Season 1 entries are points only and no x402 charge is made here.
 *
 * The replay gate is still the insert: `unique (player, day)` rejects a second keyed play on the
 * same handle, and `unique (player, nonce)` rejects a replayed signed packet. No read-then-write
 * check decides replay.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ARENA_BEACON_SECRET?.trim();
  const authorization = request.headers.get("authorization");

  if (authorization !== null && authorization.trim() !== "") {
    const auth = await resolveArenaIdentity(request);
    if (!auth.ok) return auth.response;

    const body = await readBodyLimited(request);
    if (!body.ok) return fail(413, "body_too_large", "beacon bodies are limited to 65,536 characters");

    let parsed: unknown;
    try {
      parsed = body.body ? JSON.parse(body.body) : null;
    } catch {
      return fail(400, "invalid_json", "the beacon body is not JSON");
    }
    const rawHandle = (parsed as { handle?: unknown } | null)?.handle;
    if (!validatePlayerHandle(rawHandle)) {
      return fail(400, "invalid_handle", "pass { handle } — 2–32 characters, not an email, address or IP literal");
    }
    const handle = rawHandle.trim();

    const signer = resolveArenaSigningKey();
    if (!signer) {
      return fail(503, "signer_not_configured", "this deployment has no ARENA_BEACON_SECRET, so it cannot sign a play");
    }
    if (!secret) {
      // Keyed play signs with the same secret; fail closed when it is absent in production.
      return fail(
        503,
        "beacon_not_configured",
        "this deployment has no ARENA_BEACON_SECRET, so it cannot verify or sign a beacon",
      );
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
        ...(auth.identity.ownerAddress ? { agentAddress: auth.identity.ownerAddress } : {}),
      },
      auth.identity.id,
      now,
    );

    if (!stored.ok) {
      if (stored.reason === "entry_cap" && stored.window) return capExceeded(stored.window, auth.identity.kind);
      if (stored.reason === "replayed") {
        return NextResponse.json(
          {
            ok: true,
            credited: false,
            duplicate: true,
            reason: "already_credited_today",
            player: payload.player,
            day: payload.day,
            points: 0,
            keyType: auth.identity.kind,
            key: {
              ...(auth.identity.keyPrefix ? { prefix: auth.identity.keyPrefix } : {}),
              identity_not_payment: ARENA_KEY_IDENTITY_NOTE,
            },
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

    const used = stored.window.used + 1;
    return NextResponse.json(
      {
        ok: true,
        credited: true,
        player: payload.player,
        day: payload.day,
        points: payload.points,
        signature,
        keyType: auth.identity.kind,
        key: {
          ...(auth.identity.keyPrefix ? { prefix: auth.identity.keyPrefix } : {}),
          identity_not_payment: ARENA_KEY_IDENTITY_NOTE,
        },
        entries: {
          used,
          max: stored.window.maxEntries,
          remaining: Math.max(0, stored.window.maxEntries - used),
          windowSeconds: stored.window.windowSeconds,
          resetsAt: new Date(stored.window.resetsAt).toISOString(),
        },
        counts: "entries",
      },
      { status: 200, headers: NO_STORE },
    );
  }

  if (!secret) {
    return NextResponse.json(
      {
        ok: false,
        error: "beacon_not_configured",
        detail: "this deployment has no ARENA_BEACON_SECRET, so it cannot verify or credit a beacon",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const body = await readBodyLimited(request);
  if (!body.ok) {
    return NextResponse.json(
      { ok: false, error: "body_too_large", detail: "beacon bodies are limited to 65,536 characters" },
      { status: 413, headers: NO_STORE },
    );
  }

  let parsed: unknown;
  try {
    parsed = body.body ? JSON.parse(body.body) : null;
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_json", detail: "the beacon body is not JSON" },
      { status: 400, headers: NO_STORE },
    );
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
    return NextResponse.json({ ok: false, error: verified.reason }, { status, headers: NO_STORE });
  }

  const stored = await insertBeacon(verified.payload);
  if (!stored.ok) {
    if (stored.reason === "replayed") {
      return NextResponse.json(
        {
          ok: false,
          error: "replayed_nonce",
          detail: "this player has already credited a beacon for this day or nonce",
        },
        { status: 409, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: stored.reason,
        detail: "the beacon table could not be written, so no points were credited",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  return NextResponse.json(
    {
      ok: true,
      credited: true,
      player: verified.payload.player,
      day: verified.payload.day,
      points: verified.payload.points,
      counts: "entries",
      identity_not_payment: ARENA_KEY_IDENTITY_NOTE,
    },
    { status: 200, headers: NO_STORE },
  );
}
