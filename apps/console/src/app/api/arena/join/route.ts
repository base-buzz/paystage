import { NextResponse } from "next/server";

import {
  createArenaEntry,
  derivePlayerStanding,
  normaliseJoinHandle,
  resolveArenaSigningKey,
  signArenaEntry,
  type ArenaEntryPayload,
} from "@/lib/arena-join";
import {
  ARENA_ENTRY_CAP,
  requestIdentity,
  type ArenaKeyWindow,
} from "@/lib/arena-key";
import { joinRateLimitKey, takeJoinToken } from "@/lib/arena-join-rate-limit";
import { insertBeacon, readEntryCap } from "@/lib/beacon-store";
import { OPENING_RULE } from "@/lib/arena-social";
import { readBodyLimited } from "@/lib/hosted-handlers";
import { selectRowsStrict } from "@/lib/supabase";
import type { BeaconRow } from "@/lib/arena-social";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "cache-control": "no-store" } as const;

/** Every error carries a machine-readable `code`; `error` is kept so older clients keep working. */
function fail(status: number, code: string, detail: string, extra: Record<string, unknown> = {}): Response {
  return NextResponse.json({ ok: false, code, error: code, detail, ...extra }, { status, headers: NO_STORE });
}

function signerDetail(source: "env" | "ephemeral"): string {
  return source === "ephemeral"
    ? "no ARENA_BEACON_SECRET is set in this deployment, so this process used an ephemeral in-process key; the signature is real but it will not verify after a restart"
    : "signed with the deployment's ARENA_BEACON_SECRET";
}

/**
 * `POST /api/arena/join` — a stranger (or a keyed agent) becomes a player.
 *
 * The body is `{ handle }`, and that is all. The server, in order:
 *
 *  1. rate-limits the source bucket (five attempts a minute), without storing the address;
 *  2. resolves the signing key, failing closed in production when none is configured;
 *  3. resolves the cap identity: a `Authorization: Bearer <key>` minted at `POST /api/arena/key` maps to
 *     `wallet:<address>`, and a browser request with no bearer maps to `source:<sha256>`; a present-but-broken bearer
 *     is `401`, never a silent anonymous downgrade;
 *  4. validates the handle with the same verifier the daily beacon uses (no email, wallet address or IP literal);
 *  5. **counts the key's entries in the store** and returns `429 entry_cap_reached` with the window when the rolling
 *     24-hour cap is spent — a second join with the same key cannot reset it;
 *  6. **chooses** the entry: 10 points, today's UTC day, the season derived from that day, a deterministic
 *     `opening-<season>` nonce and a server timestamp — a client-supplied `points` is ignored;
 *  7. signs the canonical entry with HMAC-SHA256 and writes the row plus the cap identity, where
 *     `unique (player, nonce)` and `unique (player, day)` are the duplicate gate.
 *
 * A duplicate is a 409, not a second credit: that is what makes a reload a reload instead of a new opening action.
 */
export async function POST(request: Request): Promise<Response> {
  const rate = takeJoinToken(joinRateLimitKey(request));
  if (!rate.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: "rate_limited",
        error: "rate_limited",
        detail: "this source has used its five opening attempts for the minute",
        retryAfter: rate.retryAfterSeconds,
        retryAfterSeconds: rate.retryAfterSeconds,
      },
      { status: 429, headers: { ...NO_STORE, "retry-after": String(rate.retryAfterSeconds) } },
    );
  }

  const signer = resolveArenaSigningKey();
  if (!signer) {
    return fail(
      503,
      "signer_not_configured",
      "this deployment has no ARENA_BEACON_SECRET and refuses to sign an opening entry in production",
    );
  }

  /**
   * #1070: a present-but-broken bearer key is a 401, not a silent fall back to the anonymous bucket. An agent that
   * sends an expired key must be told to mint a fresh one, not have its entry quietly attributed to an IP.
   */
  const identity = requestIdentity(request);
  if (!identity.ok) {
    return fail(
      401,
      identity.reason,
      identity.reason === "missing_key"
        ? "send Authorization: Bearer <key>; mint one at POST /api/arena/key"
        : "the bearer key is invalid or expired; mint a fresh one at POST /api/arena/key",
      { keyEndpoint: "/api/arena/key" },
    );
  }

  const body = await readBodyLimited(request);
  if (!body.ok) return fail(413, "body_too_large", "join bodies are limited to 65,536 characters");

  let parsed: unknown;
  try {
    parsed = body.body ? JSON.parse(body.body) : null;
  } catch {
    return fail(400, "invalid_json", "the join body is not JSON");
  }

  const rawHandle = (parsed as { handle?: unknown } | null)?.handle;
  const handle = normaliseJoinHandle(rawHandle);
  if (!handle) {
    return fail(
      400,
      "invalid_handle",
      "a handle is 2–32 characters, starts and ends with a letter or digit, and is not an email, wallet address or IP literal",
      { rule: OPENING_RULE },
    );
  }

  /**
   * #1070: the entry cap is read from the store **before** the row is written. The count is keyed by the wallet (or
   * source bucket for the anonymous page), so a second join from the same key cannot reset it. A cap this row does
   * not pass returns 429 with the window, not a generic refusal.
   */
  const now = Date.now();
  const cap = await readEntryCap(identity.identity.id, now);
  if (!cap.ok) {
    return fail(
      503,
      cap.reason === "not_configured" ? "store_not_configured" : "store_unavailable",
      "the entry cap could not be counted, so no points were credited",
    );
  }
  if (cap.state.used >= ARENA_ENTRY_CAP.maxEntries) {
    return capExceeded(cap.window, identity.identity.kind);
  }

  const entry: ArenaEntryPayload = createArenaEntry(handle, now);
  const signature = signArenaEntry(entry, signer.key);
  const stored = await insertBeacon({
    player: entry.player,
    day: entry.day,
    points: entry.points,
    nonce: entry.nonce,
    issuedAt: entry.issuedAt,
    signature,
    agentKey: identity.identity.id,
    ...(identity.identity.address ? { agentAddress: identity.identity.address } : {}),
  });

  if (!stored.ok) {
    if (stored.reason === "replayed") {
      return fail(
        409,
        "already_joined",
        "this handle has already used its opening entry for this season; a reload does not re-credit it",
        { rule: OPENING_RULE },
      );
    }
    return fail(503, stored.reason, "the beacon table could not be written, so no points were credited");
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
      keyType: identity.identity.kind,
      entries: {
        used: cap.state.used + 1,
        max: ARENA_ENTRY_CAP.maxEntries,
        remaining: Math.max(0, ARENA_ENTRY_CAP.maxEntries - (cap.state.used + 1)),
        windowSeconds: cap.window.windowSeconds,
        resetsAt: cap.window.resetsAt,
      },
      counts: "entries",
    },
    { status: 200, headers: NO_STORE },
  );
}

/** The documented 429 body for the entry cap: a machine code, the remaining window and its end. */
function capExceeded(window: ArenaKeyWindow, keyType: "wallet" | "source"): Response {
  return NextResponse.json(
    {
      ok: false,
      code: "entry_cap_reached",
      error: "entry_cap_reached",
      detail: `this ${keyType} key has used all ${window.maxEntries} entries in the rolling window; the cap is per key and joining again does not reset it`,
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
    },
    {
      status: 429,
      headers: { ...NO_STORE, "retry-after": String(window.retryAfterSeconds) },
    },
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
      // `entries` is the number of credited rows behind the score, not HTTP calls and not settlements.
      entries: read.rows.length,
      counts: "entries",
      rule: OPENING_RULE,
    },
    { status: 200, headers: NO_STORE },
  );
}
