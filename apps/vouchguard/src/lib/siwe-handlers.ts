/**
 * Wallet sign-in for pass holders (#1256), kept out of `route.ts` so `node --test` can drive the exact bytes.
 *
 * The message, its field checks and EIP-191 signer recovery are **not** reimplemented here. Both of this app's SIWE routes
 * import `@paystage/siwe`, the one implementation the console's operator sign-in also uses; a second parser is how one
 * surface quietly starts accepting a message the other would refuse.
 *
 * The flow, in order, and every step fails closed:
 *
 *   1. `GET /api/siwe/nonce` seals a random nonce into an httpOnly cookie (five minutes) and returns it for the message.
 *   2. the wallet signs the SIWE message built by `@paystage/siwe/client` over that nonce.
 *   3. `POST /api/siwe/verify` opens the sealed nonce, refuses a nonce that was already spent, parses and validates the
 *      message (domain, chain, nonce, age), and recovers the signer from the signature.
 *   4. the recovered address must **hold a pass** — asked of the pass store through one boolean RPC — and only then is the
 *      same `vg_session` cookie the magic-link callback writes created, for a wallet session with no Supabase token.
 *
 * **Single-use nonce, honestly:** a spent nonce is recorded in this isolate's memory until it expires, and the nonce
 * cookie is cleared on success. That refuses a replay against the same isolate, which is every replay a browser can
 * perform, but a Worker has more than one isolate and this map is not shared between them. A durable nonce store (KV or a
 * table) is the hardening step; it is not pretended here. The cookie clear still makes the browser-side replay fail.
 */

import { open, randomNonce, seal } from "@paystage/siwe/session";
import { addressesEqual, parseSiweMessage, validateSiweFields, verifySiweSignature } from "@paystage/siwe/message";

import { SESSION_COOKIE, serializeSessionCookie, walletSession, type AuthEnv, type Session } from "./auth.ts";
import { addressHoldsPass, isWalletAddress } from "./siwe/pass-holder.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const SIWE_NONCE_COOKIE = "vg_siwe_nonce";
export const SIWE_CHAIN_ID = 8453;
/** Five minutes to sign. Long enough for a wallet popup, short enough that a stolen nonce ages out. */
export const SIWE_NONCE_TTL_SECONDS = 300;

/** Sentences a person can act on — no address, no token, no stack. */
export const SIWE_ERRORS: Record<string, string> = {
  "invalid-json": "That sign-in request was malformed. Try again from the sign-in page.",
  "method-not-allowed": "That sign-in endpoint accepts a different method.",
  "missing-fields": "The wallet did not send a signed message. Try again.",
  "nonce_invalid_or_expired": "That sign-in challenge is missing or has expired. Start again.",
  nonce_already_used: "That sign-in challenge was already used. Start again.",
  address_mismatch: "The signature does not match the address in the message. Nothing was signed in.",
  "invalid-address": "That wallet address is not valid.",
  "no-pass": "That wallet does not hold a VouchGuard pass, so there is nothing to sign in to. Issue one with the email link first.",
  "wallet-sign-in-not-configured":
    "Wallet sign-in is not configured on this deployment (no SIWE_SESSION_SECRET). The email link still works.",
  "holder-lookup-missing":
    "Wallet sign-in is not ready on this deployment: the pass-holder lookup has not been applied to the database. The email link still works.",
  "holder-lookup-unreachable": "The pass store could not be reached, so the wallet was not signed in. Try again shortly.",
  "holder-lookup-failed": "The pass store answered a shape this page does not understand. Nothing was signed in.",
  "not-authorised": "The pass store refused the holder lookup. Nothing was signed in.",
  "auth-not-configured": "Sign-in is not configured on this deployment. Nothing was signed in.",
};

export function messageForSiweReason(reason: string): string {
  return SIWE_ERRORS[reason] ?? `Wallet sign-in failed (${reason}). Nothing was signed in.`;
}

export interface SiweHandlerOptions {
  env?: AuthEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  secure?: boolean;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function failure(status: number, reason: string): Response {
  return json(status, { ok: false, error: reason, message: messageForSiweReason(reason) });
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const value = part.slice(index + 1).trim();
    return value.length > 0 ? value : null;
  }
  return null;
}

function cookie(name: string, value: string, maxAge: number, secure: boolean): string {
  const attributes = [`${name}=${value}`, "Path=/", `Max-Age=${maxAge}`, "HttpOnly", "SameSite=Lax"];
  if (secure) attributes.push("Secure");
  return attributes.join("; ");
}

function clearedCookie(name: string, secure: boolean): string {
  return cookie(name, "", 0, secure);
}

/* --------------------------------------------------------------- spent nonces -------------------------------- */

/**
 * Nonces this isolate has already accepted, with the epoch second at which the sealed token itself expires. Entries are
 * pruned on every write, so the map cannot grow past the traffic the five-minute window allows.
 */
const spentNonces = new Map<string, number>();

function pruneSpentNonces(nowSeconds: number): void {
  for (const [nonce, exp] of spentNonces) {
    if (exp <= nowSeconds) spentNonces.delete(nonce);
  }
}

/** `true` when this nonce had not been spent; records it when it is. The check and the record are one step on purpose. */
function claimNonce(nonce: string, exp: number, nowSeconds: number): boolean {
  pruneSpentNonces(nowSeconds);
  if (spentNonces.has(nonce)) return false;
  spentNonces.set(nonce, exp);
  return true;
}

/** Tests only: a fresh process must not inherit another test's spent nonces. */
export function resetSpentNonces(): void {
  spentNonces.clear();
}

/* --------------------------------------------------------------- routes -------------------------------------- */

/** `GET /api/siwe/nonce` — the same shape and the same sealed-cookie pattern as the console route. */
export async function handleSiweNonce(request: Request, options: SiweHandlerOptions = {}): Promise<Response> {
  if (request.method !== "GET") return failure(405, "method-not-allowed");
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  try {
    const nonce = randomNonce();
    const token = await seal(nonce, SIWE_NONCE_TTL_SECONDS);
    const url = new URL(request.url);
    return json(
      200,
      { nonce, domain: url.host, chainId: SIWE_CHAIN_ID, ttlSeconds: SIWE_NONCE_TTL_SECONDS },
      { "Set-Cookie": cookie(SIWE_NONCE_COOKIE, token, SIWE_NONCE_TTL_SECONDS, secure) },
    );
  } catch {
    // `seal` throws when SIWE_SESSION_SECRET is missing. That is a deployment fact, named rather than guessed at.
    return failure(503, "wallet-sign-in-not-configured");
  }
}

/** `POST /api/siwe/verify` — message + signature in, a `vg_session` cookie out for a wallet that holds a pass. */
export async function handleSiweVerify(request: Request, options: SiweHandlerOptions = {}): Promise<Response> {
  if (request.method !== "POST") return failure(405, "method-not-allowed");
  const secure = options.secure ?? process.env.NODE_ENV === "production";

  let body: { message?: unknown; signature?: unknown };
  try {
    body = (await request.json()) as { message?: unknown; signature?: unknown };
  } catch {
    return failure(400, "invalid-json");
  }
  const message = typeof body?.message === "string" ? body.message : "";
  const signature = typeof body?.signature === "string" ? body.signature : "";
  if (!message || !signature) return failure(400, "missing-fields");

  const nonceToken = readCookie(request, SIWE_NONCE_COOKIE);
  if (!nonceToken) return failure(401, "nonce_invalid_or_expired");

  let opened: { payload: string; exp: number } | null = null;
  try {
    opened = await open(nonceToken);
  } catch {
    return failure(503, "wallet-sign-in-not-configured");
  }
  if (!opened) return failure(401, "nonce_invalid_or_expired");

  // Spend the nonce only after the signature checks out; a wrong signature must not burn a challenge.
  const nowSeconds = Math.floor((options.now?.getTime() ?? Date.now()) / 1000);
  const url = new URL(request.url);
  let recovered: string;
  try {
    const parsed = parseSiweMessage(message);
    validateSiweFields(parsed, {
      expectedDomain: url.host,
      expectedNonce: opened.payload,
      expectedChainId: SIWE_CHAIN_ID,
      ...(options.now ? { now: options.now } : {}),
    });
    recovered = await verifySiweSignature({ message, signature });
    if (!addressesEqual(recovered, parsed.address)) return failure(401, "address_mismatch");
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : "signature_invalid";
    // The parser's sentences are already user-safe; keep them short and never echo the message or the signature.
    return json(401, { ok: false, error: "signature_invalid", message: messageForSiweReason(reason) });
  }

  if (!claimNonce(opened.payload, opened.exp, nowSeconds)) return failure(401, "nonce_already_used");

  if (!isWalletAddress(recovered)) return failure(400, "invalid-address");

  const env = options.env ?? (await runtimeEnv());
  const holds = await addressHoldsPass(recovered, {
    env,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  if (!holds.ok) {
    const status = holds.reason === "auth-not-configured" || holds.reason === "holder-lookup-missing" ? 503 : 502;
    return failure(status, holds.reason);
  }
  if (!holds.holds) {
    return json(
      403,
      { ok: false, error: "no-pass", message: messageForSiweReason("no-pass") },
      {
        // The challenge is spent and the browser's nonce cookie goes with it: a retry starts a new handshake.
        "Set-Cookie": clearedCookie(SIWE_NONCE_COOKIE, secure),
      },
    );
  }

  const session: Session = walletSession(recovered, options.now?.getTime() ?? Date.now());
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearedCookie(SIWE_NONCE_COOKIE, secure));
  headers.append("Set-Cookie", cookie(SESSION_COOKIE, cookieValue(session, secure), 60 * 60 * 24 * 7, secure));
  return new Response(
    JSON.stringify({ ok: true, address: recovered, chainId: SIWE_CHAIN_ID, expiresIn: 60 * 60 * 24 * 7 }),
    { status: 200, headers },
  );
}

/** The `vg_session` value only, so this file can set the cookie without duplicating its attributes. */
function cookieValue(session: Session, secure: boolean): string {
  // The attribute list stays in one place (`auth.ts`), which is where the week and the flags live.
  const serialized = serializeSessionCookie(session, secure);
  const match = /^[^=]+=([^;]*)/.exec(serialized);
  return match?.[1] ?? "";
}
