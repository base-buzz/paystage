/**
 * Wallet sign-in for pass holders (#1091), kept out of `route.ts` so `node --test` can drive the exact bytes.
 *
 * The message, its field checks and EIP-191 signer recovery are **not** reimplemented here. Both of this app's SIWE
 * routes import `@paystage/siwe`, the one implementation the console's operator sign-in also uses; a second parser is
 * how one surface quietly starts accepting a message the other would refuse.
 *
 * The primitive is shared; the cookie names and the HMAC secret are not. VouchGuard seals with
 * `VOUCHGUARD_SIWE_SESSION_SECRET` into `vg_siwe_nonce` / `vg_siwe_session`, while the console seals with
 * `SIWE_SESSION_SECRET` into `paystage_siwe_nonce` / `paystage_siwe_session`. A rotation or a leak on one surface cannot
 * mint the other's sessions.
 *
 * The flow, in order, and every step fails closed:
 *
 *   1. `GET /api/siwe/nonce` seals a random nonce into an httpOnly cookie (five minutes) and returns it for the message.
 *   2. the wallet signs the SIWE message built by `@paystage/siwe/client` over that nonce.
 *   3. `POST /api/siwe/verify` opens the sealed nonce, refuses a nonce that was already spent, parses and validates the
 *      message (domain, chain, nonce, age), and recovers the signer from the signature.
 *   4. the recovered address must **own a pass** — asked of the pass store through one boolean RPC — and only then is the
 *      wallet session cookie created, for a session with no Supabase token.
 *
 * **Single-use nonce, honestly:** a spent nonce is recorded in this isolate's memory until it expires, and the nonce
 * cookie is cleared on success. That refuses a replay against the same isolate, which is every replay a browser can
 * perform, but a Worker has more than one isolate and this map is not shared between them. A durable nonce store (KV or a
 * table) is the hardening step; it is not pretended here. The cookie clear still makes the browser-side replay fail.
 */

import { open, randomNonce, seal } from "@paystage/siwe/session";
import { addressesEqual, parseSiweMessage, validateSiweFields, verifySiweSignature } from "@paystage/siwe/message";

import {
  SESSION_MAX_AGE_SECONDS,
  WALLET_SESSION_SECRET_ENV,
  sealWalletSessionCookie,
  walletSession,
  type AuthEnv,
  type Session,
} from "./auth.ts";
import { addressHoldsPass, isWalletAddress } from "./siwe/pass-holder.ts";
import { runtimeEnv } from "./runtime-env.ts";

export const SIWE_NONCE_COOKIE = "vg_siwe_nonce";
/** VouchGuard's own sealed-cookie secret. Deliberately not the console's `SIWE_SESSION_SECRET`. */
export const SIWE_SECRET_ENV = WALLET_SESSION_SECRET_ENV;
export const SIWE_CHAIN_ID = 8453;
/** Five minutes to sign. Long enough for a wallet popup, short enough that a stolen nonce ages out. */
export const SIWE_NONCE_TTL_SECONDS = 300;

/** Sentences a person can act on — no address, no token, no stack. */
export const SIWE_ERRORS: Record<string, string> = {
  "invalid-json": "That sign-in request was malformed. Try again from the sign-in page.",
  "method-not-allowed": "That sign-in endpoint accepts a different method.",
  "missing-fields": "The wallet did not send a signed message. Try again.",
  nonce_invalid_or_expired: "That sign-in challenge is missing or has expired. Start again.",
  nonce_already_used: "That sign-in challenge was already used. Start again.",
  nonce_mismatch: "That sign-in challenge does not match the message. Start again.",
  domain_mismatch: "That message was signed for a different site, so it was refused.",
  chain_mismatch: "That message was signed for a different chain. VouchGuard signs on Base.",
  message_expired: "That sign-in message has expired. Start again.",
  message_too_old: "That sign-in message was issued too long ago. Start again.",
  message_in_future: "That sign-in message is dated in the future, so it was refused.",
  message_invalid: "That sign-in message is not a valid SIWE message. Start again.",
  address_mismatch: "The signature does not match the address in the message. Nothing was signed in.",
  signature_invalid: "That signature is not valid for the message. Nothing was signed in.",
  "invalid-address": "That wallet address is not valid.",
  "no-pass": "That wallet does not own a VouchGuard pass, so there is nothing to sign in to. Issue one with the email link first.",
  "wallet-sign-in-not-configured":
    "Wallet sign-in is not configured on this deployment (no VOUCHGUARD_SIWE_SESSION_SECRET). The email link still works.",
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

/**
 * Resolve VouchGuard's own secret from the environment the Worker actually sees.
 *
 * `process.env` is populated from bindings with `nodejs_compat`, but `runtimeEnv()` reads the OpenNext context as well —
 * the same merge every other VouchGuard store call uses. Reading only `process.env` here would make the wallet door
 * disappear on a deployment whose binding is not mirrored, which is a configuration bug wearing a 503.
 * `null` means this deployment has no wallet door, not a bad password.
 */
function readSecret(env: AuthEnv): string | null {
  const value = env[SIWE_SECRET_ENV];
  const secret = typeof value === "string" ? value.trim() : "";
  return secret.length > 0 ? secret : null;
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

/**
 * The parser's sentences are already user-safe, but a test and a caller need a stable code. This maps a validation
 * failure to one of the named reasons above; an unknown failure stays `signature_invalid` rather than echoing prose.
 */
export function reasonForValidationError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message.startsWith("SIWE domain mismatch")) return "domain_mismatch";
  if (message === "SIWE nonce mismatch") return "nonce_mismatch";
  if (message.startsWith("SIWE chainId mismatch")) return "chain_mismatch";
  if (message === "SIWE message expired") return "message_expired";
  if (message === "SIWE message issuedAt too old") return "message_too_old";
  if (message === "SIWE message issuedAt in the future") return "message_in_future";
  if (message === "Invalid signature format") return "signature_invalid";
  if (message.startsWith("SIWE message")) return "message_invalid";
  return "signature_invalid";
}

/* --------------------------------------------------------------- routes -------------------------------------- */

/** `GET /api/siwe/nonce` — the same shape and the same sealed-cookie pattern as the console route. */
export async function handleSiweNonce(request: Request, options: SiweHandlerOptions = {}): Promise<Response> {
  if (request.method !== "GET") return failure(405, "method-not-allowed");
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const env = options.env ?? (await runtimeEnv());
  const secret = readSecret(env);
  if (!secret) return failure(503, "wallet-sign-in-not-configured");
  try {
    const nonce = randomNonce();
    const token = await seal(nonce, SIWE_NONCE_TTL_SECONDS, { secret });
    const url = new URL(request.url);
    return json(
      200,
      { nonce, domain: url.host, chainId: SIWE_CHAIN_ID, ttlSeconds: SIWE_NONCE_TTL_SECONDS },
      { "Set-Cookie": cookie(SIWE_NONCE_COOKIE, token, SIWE_NONCE_TTL_SECONDS, secure) },
    );
  } catch {
    return failure(503, "wallet-sign-in-not-configured");
  }
}

/** `POST /api/siwe/verify` — message + signature in, a `vg_siwe_session` cookie out for a wallet that owns a pass. */
export async function handleSiweVerify(request: Request, options: SiweHandlerOptions = {}): Promise<Response> {
  if (request.method !== "POST") return failure(405, "method-not-allowed");
  const secure = options.secure ?? process.env.NODE_ENV === "production";
  const env = options.env ?? (await runtimeEnv());
  const secret = readSecret(env);
  if (!secret) return failure(503, "wallet-sign-in-not-configured");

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
    opened = await open(nonceToken, { secret });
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
      expectedDomain: url.host.toLowerCase(),
      expectedNonce: opened.payload,
      expectedChainId: SIWE_CHAIN_ID,
      ...(options.now ? { now: options.now } : {}),
    });
    recovered = await verifySiweSignature({ message, signature });
    if (!addressesEqual(recovered, parsed.address)) return failure(401, "address_mismatch");
  } catch (error) {
    // A named code, never the message or the signature: `domain_mismatch`, `message_expired`, `signature_invalid`.
    return failure(401, reasonForValidationError(error));
  }

  if (!claimNonce(opened.payload, opened.exp, nowSeconds)) return failure(401, "nonce_already_used");
  if (!isWalletAddress(recovered)) return failure(400, "invalid-address");

  const owns = await addressHoldsPass(recovered, {
    env,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  if (!owns.ok) {
    const status = owns.reason === "auth-not-configured" || owns.reason === "holder-lookup-missing" ? 503 : 502;
    return failure(status, owns.reason);
  }
  if (!owns.holds) {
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
  const walletCookie = await sealWalletSessionCookie(session, { secret, secure });
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", clearedCookie(SIWE_NONCE_COOKIE, secure));
  headers.append("Set-Cookie", walletCookie);
  return new Response(
    JSON.stringify({ ok: true, address: recovered, chainId: SIWE_CHAIN_ID, expiresIn: SESSION_MAX_AGE_SECONDS }),
    { status: 200, headers },
  );
}
