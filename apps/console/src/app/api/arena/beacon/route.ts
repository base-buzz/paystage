import { NextResponse } from "next/server";

import { verifyBeacon } from "@/lib/beacon";
import { insertBeacon } from "@/lib/beacon-store";
import { readBodyLimited } from "@/lib/hosted-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

/**
 * `POST /api/arena/beacon` — the arena's whole inbound request budget for a player day.
 *
 * One signed packet per player per UTC day. The body is `{ player, day, points, nonce, signature }`, signed with
 * `ARENA_BEACON_SECRET` over the canonical form in `lib/beacon.ts`. The route, in order:
 *
 *  1. fails closed when the secret is unset (503) rather than accepting an unsigned claim;
 *  2. rejects a malformed packet or a wrong signature (400/401);
 *  3. rejects a beacon for any UTC day other than today (400), even with a valid signature;
 *  4. inserts the row and lets the unique constraints reject a replayed nonce **with 409**;
 *  5. answers `{ ok: true, credited: true }` once the points are stored.
 *
 * The replay check is the insert, not a prior read: between a `select` and an `insert` a second copy can pass, and
 * the request that gets through is the one that costs a score. Point 4 is the only ordering that cannot race.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.ARENA_BEACON_SECRET?.trim();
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
    },
    { status: 200, headers: NO_STORE },
  );
}
