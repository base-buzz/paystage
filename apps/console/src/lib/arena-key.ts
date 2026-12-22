import { createHash } from "node:crypto";

import { NextResponse } from "next/server";

import {
  KEY_IDENTITY_NOT_PAYMENT,
  readBearerAccount,
  type BearerAccountResult,
} from "@/lib/api-key-auth";
import type { DeveloperAccountRow } from "@/lib/developer-program";

/**
 * #1636: the arena identity and per-key entry cap, on the unified API key.
 *
 * The402pump's key is the `psk_…` account key every property uses (#1631), not a second credential.
 * A request that carries `Authorization: Bearer psk_…` is identified by its account (`key:<id>`) and
 * counts against that key's rolling 24-hour entry cap; a browser request with no Authorization
 * header keeps the anonymous page path and is capped by a hash of its forwarding header (never
 * stored raw). A present-but-broken bearer is a 401, never a silent anonymous downgrade.
 *
 * The key is identity, not payment. It never charges anything: Season 1 entries are points only, and
 * x402 remains reserved for a later operator decision.
 */
export const ARENA_KEY_IDENTITY_NOTE =
  "The API key is arena identity for the per-key entry cap, not payment: Season 1 entries are points only and no x402 charge is made here.";

export const ARENA_ENTRY_CAP = {
  maxEntries: 5,
  windowMs: 86_400_000,
} as const;

export type ArenaKeyKind = "key" | "source";

export interface ArenaIdentity {
  /** The cap key: `key:<account.id>` for an API key, `source:<sha256>` for the anonymous page path. */
  id: string;
  kind: ArenaKeyKind;
  /** Displayed key prefix for a keyed entry; null for the anonymous page path. */
  keyPrefix: string | null;
  /** The claimed wallet, when the account key has one; never an IP and never a payment address. */
  ownerAddress: string | null;
}

export interface ArenaKeyWindow {
  maxEntries: number;
  windowSeconds: number;
  used: number;
  remaining: number;
  resetsAt: number;
  retryAfterSeconds: number;
}

export interface EntryCapState {
  used: number;
  max: number;
  remaining: number;
  resetsAt: number;
  retryAfterSeconds: number;
}

/** The same source bucket the join rate limiter uses; never stored raw and never returned. */
export function sourceBucket(request: Request): string {
  const forwarded = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0];
  const source = forwarded?.trim() || "anonymous";
  return createHash("sha256").update(source).digest("hex");
}

export function identityForSource(request: Request): ArenaIdentity {
  return { id: `source:${sourceBucket(request)}`, kind: "source", keyPrefix: null, ownerAddress: null };
}

export function identityForKeyAccount(account: Pick<DeveloperAccountRow, "id" | "key_prefix" | "owner_address">): ArenaIdentity {
  return {
    id: `key:${account.id}`,
    kind: "key",
    keyPrefix: account.key_prefix,
    ownerAddress: account.owner_address ? account.owner_address.toLowerCase() : null,
  };
}

export type RequestArenaIdentity =
  | { ok: true; identity: ArenaIdentity }
  | { ok: false; response: NextResponse };

function invalidBearer(detail: string): RequestArenaIdentity {
  return {
    ok: false,
    response: NextResponse.json(
      {
        ok: false,
        code: "invalid_api_key",
        error: "invalid_api_key",
        detail,
        identity_not_payment: ARENA_KEY_IDENTITY_NOTE,
      },
      { status: 401, headers: { "cache-control": "no-store" } },
    ),
  };
}

/**
 * Resolve the caller's arena identity. A missing Authorization header is the anonymous page path;
 * any present Authorization header must be a valid, active `Bearer psk_…` key.
 */
export async function resolveArenaIdentity(request: Request): Promise<RequestArenaIdentity> {
  const header = request.headers.get("authorization");
  if (header === null || header.trim() === "") {
    return { ok: true, identity: identityForSource(request) };
  }
  const result: BearerAccountResult = await readBearerAccount(request);
  if (result.state === "error") return { ok: false, response: result.response };
  if (result.state === "absent") {
    return invalidBearer("send `Authorization: Bearer psk_…`; a non-psk Authorization header is refused, not treated as anonymous.");
  }
  return { ok: true, identity: identityForKeyAccount(result.account) };
}

/** The window state a response should carry; `used` comes from the store. */
export function capWindow(used: number, oldestAt: number | null, now: number = Date.now()): ArenaKeyWindow {
  const resetsAt = oldestAt === null ? now + ARENA_ENTRY_CAP.windowMs : oldestAt + ARENA_ENTRY_CAP.windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetsAt - now) / 1000));
  return {
    maxEntries: ARENA_ENTRY_CAP.maxEntries,
    windowSeconds: Math.floor(ARENA_ENTRY_CAP.windowMs / 1000),
    used,
    remaining: Math.max(0, ARENA_ENTRY_CAP.maxEntries - used),
    resetsAt,
    retryAfterSeconds,
  };
}

export { KEY_IDENTITY_NOT_PAYMENT };
