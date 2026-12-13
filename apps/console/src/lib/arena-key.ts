import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { verifyMessage } from "viem";

import { resolveArenaSigningKey } from "@/lib/arena-join";

/**
 * #1070: the agent key and the per-key/per-wallet entry cap.
 *
 * The arena's public write surface used to be anonymous: a stranger (or an agent) posted a handle and the server
 * credited an opening entry. That is fine for a person on the page and wrong for a program, because a program can mint
 * a new handle per request and turn a points ladder into a throughput ladder. This module adds the missing identity
 * without adding an account, a database table or a payment:
 *
 *  1. **A key is minted from a wallet challenge.** The caller asks for a challenge, signs the message with the wallet
 *     (`personal_sign`, EIP-191) and posts it back; the server verifies the signature with `viem` and returns a sealed
 *     bearer key bound to that address. No wallet address is ever charged and nothing is written on chain.
 *  2. **The key is stateless.** It is an HMAC-SHA256 seal (`ak1.<payload>.<exp>.<mac>`) using the same
 *     `ARENA_BEACON_SECRET` the entry signer uses. A restart does not invalidate it while the secret is configured, and
 *     there is no key table to migrate.
 *  3. **The cap is counted in the store, not here.** This module owns the number (five credited entries per key per
 *     rolling 24 hours); `beacon-store.ts` owns the count and refuses the insert. A caller cannot reset the counter by
 *     joining again: the rows carry the key and are counted across requests.
 *  4. **The anonymous page path stays.** A browser request with no bearer key is bucketed by a SHA-256 of the
 *     forwarding header, exactly as the existing join rate limiter does, so the cap still applies to it. The agent
 *     contract uses a key, which is what makes the cap attributable to a wallet across source addresses.
 *
 * This is not a paid gate. Season 1 awards points and a featured slot; the operator may later price an entry, and
 * `402` is documented as the reserved response for that decision. Nothing in this row charges anything.
 */

export const ARENA_KEY_PREFIX = "ak1";

/** How long a minted key is valid. A key is an identity, not a session: 30 days keeps a returning agent's script working. */
export const ARENA_KEY_TTL_MS = 30 * 86_400_000;

/** A challenge is a signature request, not a session; five minutes is enough for a script to sign and post it. */
export const ARENA_CHALLENGE_TTL_MS = 5 * 60_000;

/**
 * The entry cap: five credited entries per key (or wallet) per rolling 24 hours. One entry is one credited arena row,
 * whether it came from `POST /api/arena/join` or the keyed `play` action. This is deliberately small: the row exists
 * because an agent with 1,000 identities should not outrank a better player by throughput.
 */
export const ARENA_ENTRY_CAP = {
  maxEntries: 5,
  windowMs: 86_400_000,
} as const;

export type ArenaKeyKind = "wallet" | "source";

export interface ArenaIdentity {
  /** The cap key. `wallet:<address>` for a minted key, `source:<hash>` for the anonymous page path. */
  id: string;
  kind: ArenaKeyKind;
  /** The wallet address for a minted key, never for a source bucket. */
  address: string | null;
}

export interface ArenaKeyWindow {
  maxEntries: number;
  windowSeconds: number;
  used: number;
  remaining: number;
  /** UTC instant at which the oldest counted entry leaves the window. */
  resetsAt: number;
  /** Whole seconds a caller should wait before retrying; at least 1. */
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
  return { id: `source:${sourceBucket(request)}`, kind: "source", address: null };
}

export function identityForWallet(address: string): ArenaIdentity {
  return { id: `wallet:${address.toLowerCase()}`, kind: "wallet", address: address.toLowerCase() };
}

function base64url(bytes: Buffer): string {
  return bytes.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string): Buffer | null {
  try {
    return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  } catch {
    return null;
  }
}

function keySecret(): string | null {
  const signer = resolveArenaSigningKey();
  return signer ? signer.key : null;
}

function mac(secret: string, input: string): Buffer {
  return createHmac("sha256", secret).update(input).digest();
}

/** A short, stable id for a key, safe to print in a response. It is not the bearer token. */
export function keyFingerprint(address: string): string {
  return createHash("sha256").update(address.toLowerCase()).digest("hex").slice(0, 16);
}

export interface KeyChallenge {
  address: string;
  message: string;
  nonce: string;
  expiresAt: string;
  domain: string;
}

/**
 * The exact message a wallet signs. It names the host, the address, a fresh nonce and an expiry, and says in plain
 * words that it moves no funds. `verifyKeyChallenge` checks each of those facts rather than trusting the signature
 * alone.
 */
export function createKeyChallenge(address: string, now: number = Date.now()): KeyChallenge {
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = new Date(now + ARENA_CHALLENGE_TTL_MS).toISOString();
  const domain = "the402pump.fun";
  const message = [
    `${domain} wants you to sign in with your wallet to obtain an arena key.`,
    "",
    `Address: ${address.toLowerCase()}`,
    `Challenge: ${nonce}`,
    `Issued At: ${new Date(now).toISOString()}`,
    `Expires At: ${expiresAt}`,
    "",
    "Signing proves you hold this address so the arena can cap entries per wallet.",
    "This signature is off-chain and moves no funds.",
  ].join("\n");
  return { address: address.toLowerCase(), message, nonce, expiresAt, domain };
}

export type ChallengeVerification =
  | { ok: true; address: string }
  | { ok: false; reason: "invalid_address" | "invalid_message" | "expired_challenge" | "bad_signature" };

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

/**
 * Verify the signed challenge. The message must carry this address and an unexpired `Expires At`; only then is the
 * EIP-191 signature checked. A replayed message mints the same wallet identity, which is harmless: the cap is per
 * wallet, so a replay cannot buy a second allowance.
 */
export async function verifyKeyChallenge(input: {
  address: unknown;
  message: unknown;
  signature: unknown;
  now?: number;
}): Promise<ChallengeVerification> {
  const now = input.now ?? Date.now();
  const address = typeof input.address === "string" ? input.address.trim() : "";
  const message = typeof input.message === "string" ? input.message : "";
  const signature = typeof input.signature === "string" ? input.signature.trim() : "";

  if (!ADDRESS_PATTERN.test(address)) return { ok: false, reason: "invalid_address" };
  if (!message.includes(`Address: ${address.toLowerCase()}`)) return { ok: false, reason: "invalid_message" };
  if (!message.includes("the402pump.fun") || !message.includes("Challenge:")) {
    return { ok: false, reason: "invalid_message" };
  }
  const expiresLine = message.split("\n").find((line) => line.startsWith("Expires At: "));
  const expiresAt = expiresLine ? Date.parse(expiresLine.slice("Expires At: ".length)) : Number.NaN;
  if (!Number.isFinite(expiresAt) || expiresAt <= now) return { ok: false, reason: "expired_challenge" };

  let valid = false;
  try {
    valid = await verifyMessage({
      address: address as `0x${string}`,
      message,
      signature: signature as `0x${string}`,
    });
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: "bad_signature" };
  return { ok: true, address: address.toLowerCase() };
}

/** Seal a wallet address into a bearer key. `null` means this deployment has no signing secret. */
export function sealArenaKey(address: string, now: number = Date.now()): string | null {
  const secret = keySecret();
  if (!secret) return null;
  const exp = Math.floor((now + ARENA_KEY_TTL_MS) / 1000);
  const payload = base64url(Buffer.from(JSON.stringify({ address: address.toLowerCase() }), "utf8"));
  const sig = base64url(mac(secret, `${ARENA_KEY_PREFIX}|${payload}|${exp}`));
  return `${ARENA_KEY_PREFIX}.${payload}.${exp}.${sig}`;
}

export type OpenKeyResult =
  | { ok: true; address: string; expiresAt: number }
  | { ok: false; reason: "no_secret" | "invalid_key" | "expired_key" };

export function openArenaKey(token: string, now: number = Date.now()): OpenKeyResult {
  const secret = keySecret();
  if (!secret) return { ok: false, reason: "no_secret" };
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== ARENA_KEY_PREFIX) return { ok: false, reason: "invalid_key" };
  const [, payloadB64, expRaw, sigB64] = parts;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || !Number.isInteger(exp)) return { ok: false, reason: "invalid_key" };
  const expected = mac(secret, `${ARENA_KEY_PREFIX}|${payloadB64}|${exp}`);
  const supplied = fromBase64url(sigB64!);
  if (!supplied || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    return { ok: false, reason: "invalid_key" };
  }
  if (exp * 1000 <= now) return { ok: false, reason: "expired_key" };
  const decoded = fromBase64url(payloadB64!);
  if (!decoded) return { ok: false, reason: "invalid_key" };
  try {
    const payload = JSON.parse(decoded.toString("utf8")) as { address?: unknown };
    if (typeof payload.address !== "string" || !ADDRESS_PATTERN.test(payload.address)) {
      return { ok: false, reason: "invalid_key" };
    }
    return { ok: true, address: payload.address.toLowerCase(), expiresAt: exp * 1000 };
  } catch {
    return { ok: false, reason: "invalid_key" };
  }
}

export interface BearerResult {
  present: boolean;
  token: string | null;
}

/** Read `Authorization: Bearer <key>` without accepting a key in a query string (a URL is logged). */
export function readBearer(request: Request): BearerResult {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return { present: header.length > 0, token: match ? match[1]!.trim() : null };
}

export type RequestIdentity =
  | { ok: true; identity: ArenaIdentity; expiresAt: number | null }
  | { ok: false; reason: "missing_key" | "invalid_key" | "expired_key" };

/**
 * Resolve the caller's cap identity. A wallet key wins when a bearer token is present; a request with no
 * `Authorization` header is the anonymous page path and gets a source bucket. A present-but-broken bearer is an error,
 * never a silent downgrade: an agent that sends a stale key must see a 401, not be counted as anonymous.
 */
export function requestIdentity(request: Request): RequestIdentity {
  const bearer = readBearer(request);
  if (!bearer.present) {
    return { ok: true, identity: identityForSource(request), expiresAt: null };
  }
  if (!bearer.token) return { ok: false, reason: "invalid_key" };
  const opened = openArenaKey(bearer.token);
  if (!opened.ok) {
    if (opened.reason === "no_secret") return { ok: false, reason: "invalid_key" };
    return { ok: false, reason: opened.reason };
  }
  return { ok: true, identity: identityForWallet(opened.address), expiresAt: opened.expiresAt };
}

/**
 * The window state a response should carry. `used` comes from the store; this function only turns it into words and a
 * retry delay, so the route and the docs cannot disagree about the shape.
 */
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
