import { NextResponse } from "next/server";

import {
  createArenaEntry,
  derivePlayerStanding,
  normaliseJoinHandle,
  resolveArenaSigningKey,
  signArenaEntry,
  type ArenaEntryPayload,
} from "@/lib/arena-join";
import { joinRateLimitKey, takeJoinToken } from "@/lib/arena-join-rate-limit";
import { insertBeacon } from "@/lib/beacon-store";
import { OPENING_RULE } from "@/lib/arena-social";
import { readBodyLimited } from "@/lib/hosted-handlers";
import { selectRowsStrict } from "@/lib/supabase";
import type { BeaconRow } from "@/lib/arena-social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

function signerDetail(source: "env" | "ephemeral"): string {
  return source === "ephemeral"
    ? "no ARENA_BEACON_SECRET is set in this deployment, so this process used an ephemeral in-process key; the signature is real but it will not verify after a restart"
    : "signed with the deployment's ARENA_BEACON_SECRET";
}

/**
 * `POST /api/arena/join` — a stranger becomes a player without an account.
 *
 * The body is `{ handle }`, and that is all. The server, in order:
 *
 *  1. rate-limits the source bucket (five attempts a minute), without storing the address;
 *  2. resolves the signing key, failing closed in production when none is configured;
 *  3. validates the handle with the same verifier the daily beacon uses (no email, wallet address or IP literal);
 *  4. **chooses** the entry: 10 points, today's UTC day, the season derived from that day, a deterministic
 *     `opening-<season>` nonce and a server timestamp — a client-supplied `points` is ignored;
 *  5. signs the canonical entry with HMAC-SHA256 and writes the same four beacon fields plus the signature and
 *     timestamp to `arena_beacons`, where `unique (player, nonce)` and `unique (player, day)` are the duplicate gate.
 *
 * A duplicate is a 409, not a second credit: that is what makes a reload a reload instead of a new opening action.
 */
export async function POST(request: Request): Promise<Response> {
  const rate = takeJoinToken(joinRateLimitKey(request));
  if (!rate.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: "rate_limited",
        detail: "this source has used its five opening attempts for the minute",
      },
      { status: 429, headers: { ...NO_STORE, "retry-after": String(rate.retryAfterSeconds) } },
    );
  }

  const signer = resolveArenaSigningKey();
  if (!signer) {
    return NextResponse.json(
      {
        ok: false,
        error: "signer_not_configured",
        detail: "this deployment has no ARENA_BEACON_SECRET and refuses to sign an opening entry in production",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const body = await readBodyLimited(request);
  if (!body.ok) {
    return NextResponse.json(
      { ok: false, error: "body_too_large", detail: "join bodies are limited to 65,536 characters" },
      { status: 413, headers: NO_STORE },
    );
  }

  let parsed: unknown;
  try {
    parsed = body.body ? JSON.parse(body.body) : null;
  } catch {
    return NextResponse.json(
      { ok: false, error: "invalid_json", detail: "the join body is not JSON" },
      { status: 400, headers: NO_STORE },
    );
  }

  const rawHandle = (parsed as { handle?: unknown } | null)?.handle;
  const handle = normaliseJoinHandle(rawHandle);
  if (!handle) {
    return NextResponse.json(
      {
        ok: false,
        error: "invalid_handle",
        detail: "a handle is 2–32 characters, starts and ends with a letter or digit, and is not an email, wallet address or IP literal",
        rule: OPENING_RULE,
      },
      { status: 400, headers: NO_STORE },
    );
  }

  const entry: ArenaEntryPayload = createArenaEntry(handle, Date.now());
  const signature = signArenaEntry(entry, signer.key);
  const stored = await insertBeacon({
    player: entry.player,
    day: entry.day,
    points: entry.points,
    nonce: entry.nonce,
    issuedAt: entry.issuedAt,
    signature,
  });

  if (!stored.ok) {
    if (stored.reason === "replayed") {
      return NextResponse.json(
        {
          ok: false,
          error: "already_joined",
          detail: "this handle has already used its opening entry for this season; a reload does not re-credit it",
          rule: OPENING_RULE,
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
      handle: entry.player,
      season: entry.season,
      day: entry.day,
      points: entry.points,
      issuedAt: entry.issuedAt,
      signature,
      signer: signer.source,
      signerDetail: signerDetail(signer.source),
      rule: OPENING_RULE,
    },
    { status: 200, headers: NO_STORE },
  );
}

/**
 * `GET /api/arena/join?handle=ada` — the reload half. It reads the persisted rows and re-derives the same handle and
 * all-time rank; it writes nothing and credits nothing. A season reset closes a record and appends a new one, so the
 * all-time rank is unchanged while the new season's rank is `null` until a new opening entry is credited.
 */
export async function GET(request: Request): Promise<Response> {
  const raw = new URL(request.url).searchParams.get("handle");
  const handle = normaliseJoinHandle(raw);
  if (!handle) {
    return NextResponse.json(
      { ok: false, error: "invalid_handle", detail: "pass ?handle=<2–32 character handle>" },
      { status: 400, headers: NO_STORE },
    );
  }

  // A rank is a position in the whole ladder, so the read is the same one the page uses, not a per-handle slice.
  const read = await selectRowsStrict<BeaconRow>(
    "arena_beacons",
    "select=player,day,points&order=day.asc&limit=50000",
  );
  if (!read.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: read.reason,
        detail: "the beacon table could not be read, so the rank is unreadable rather than empty",
      },
      { status: 503, headers: NO_STORE },
    );
  }

  const standing = derivePlayerStanding(read.rows, handle);
  return NextResponse.json(
    {
      ok: true,
      handle: standing.handle,
      rank: standing.rank,
      points: standing.points,
      seasonId: standing.seasonId,
      seasonRank: standing.seasonRank,
      seasonPoints: standing.seasonPoints,
      entries: read.rows.length,
      rule: OPENING_RULE,
    },
    { status: 200, headers: NO_STORE },
  );
}
