/**
 * RFC 9577 `PrivateToken` redemption middleware.
 *
 * One token per call, verified against the issuer public key only — there is no chain call
 * and no facilitator call on this path. The replay store is consumed before the request
 * reaches the handler so a replayed bearer token is refused rather than double-spent.
 *
 * Privacy boundary, stated exactly: a token carries the issuer challenge digest, which is
 * shared by every pack from this issuer, and a random nonce. It carries no payer address,
 * pack id or deposit reference. The redemption log records only the token's own hash, the
 * outcome and the reason — so the issuer's stored redemption log cannot link a redeemed
 * token to a deposit. It does NOT hide the caller's network address or timing from an
 * operator who watches the connection, and an issuer that is also the verifier sees every
 * call as it arrives.
 */

import { createHash } from "node:crypto";
import {
  AuthorizationHeader,
  TOKEN_TYPES,
  TokenChallenge,
  WWWAuthenticateHeader,
  publicVerif,
} from "@cloudflare/privacypass-ts";
import type {
  PackMiddleware,
  PackNext,
  PackMiddlewareOptions,
  RedemptionLogEntry,
  ReplayStore,
} from "./types.js";

export type { PackNext, PackMiddleware, PackMiddlewareOptions };

export function createMemoryReplayStore(): ReplayStore {
  const seen = new Set<string>();
  return {
    consume(tokenId: string): boolean {
      if (seen.has(tokenId)) return false;
      seen.add(tokenId);
      return true;
    },
  };
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

function tokenIdOf(token: { serialize(): Uint8Array }): string {
  return createHash("sha256").update(Buffer.from(token.serialize())).digest("hex");
}

function unauthorized(error: string, challengeHeader: string, message?: string): Response {
  return new Response(JSON.stringify({ error, ...(message ? { message } : {}) }), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "www-authenticate": challengeHeader,
      "cache-control": "no-store",
    },
  });
}

/**
 * Build the redemption middleware for one issuer public key.
 *
 * Async only because deriving the RFC 9577 `WWW-Authenticate` token-key from the public
 * `CryptoKey` needs a WebCrypto export. Everything on the request path is local crypto.
 */
export async function createPackMiddleware(options: PackMiddlewareOptions): Promise<PackMiddleware> {
  const mode = options.mode ?? publicVerif.BlindRSAMode.PSSZero;
  const origin = new publicVerif.Origin(mode);
  const challenge =
    options.challenge ?? origin.createTokenChallenge(options.issuerName, options.redemptionContext ?? new Uint8Array(0));
  const tokenKeyBytes = options.tokenKey ?? (await publicVerif.getPublicKeyBytes(options.publicKey));
  const expectedChallengeDigest = await sha256(challenge.serialize());
  const expectedTokenKeyId = await sha256(tokenKeyBytes);
  const challengeHeader = new WWWAuthenticateHeader(challenge, tokenKeyBytes, options.maxTokenAgeSeconds).toString();
  const replayStore = options.replayStore ?? createMemoryReplayStore();
  const log: RedemptionLogEntry[] = [];
  const now = options.now ?? (() => new Date());

  const middleware = (async (request: Request, next: PackNext): Promise<Response> => {
    const at = now().toISOString();
    const authorization = request.headers.get("authorization");
    if (!authorization) {
      log.push({ at, tokenId: null, outcome: "refused", reason: "token_required" });
      return unauthorized("token_required", challengeHeader, "One PrivateToken is required per call.");
    }

    let parsed: AuthorizationHeader[];
    try {
      parsed = AuthorizationHeader.parse(TOKEN_TYPES.BLIND_RSA, authorization);
    } catch {
      parsed = [];
    }
    if (parsed.length !== 1 || !parsed[0]) {
      log.push({ at, tokenId: null, outcome: "refused", reason: "invalid_token" });
      return unauthorized("invalid_token", challengeHeader, "Expected exactly one RFC 9577 PrivateToken.");
    }

    const token = parsed[0].token;
    const tokenId = tokenIdOf(token);

    if (
      token.authInput.tokenType !== TOKEN_TYPES.BLIND_RSA.value ||
      !equalBytes(token.authInput.challengeDigest, expectedChallengeDigest) ||
      !equalBytes(token.authInput.tokenKeyId, expectedTokenKeyId)
    ) {
      log.push({ at, tokenId, outcome: "refused", reason: "challenge_mismatch" });
      return unauthorized("challenge_mismatch", challengeHeader, "Token was not issued for this pack challenge.");
    }

    let valid = false;
    try {
      valid = await origin.verify(token, options.publicKey);
    } catch {
      valid = false;
    }
    if (!valid) {
      log.push({ at, tokenId, outcome: "refused", reason: "invalid_token" });
      return unauthorized("invalid_token", challengeHeader, "Token signature did not verify.");
    }

    if (!replayStore.consume(tokenId)) {
      log.push({ at, tokenId, outcome: "refused", reason: "token_already_redeemed" });
      return unauthorized("token_already_redeemed", challengeHeader, "This token has already been redeemed.");
    }

    log.push({ at, tokenId, outcome: "accepted" });
    return next(request);
  }) as PackMiddleware;

  middleware.redemptionLog = log;
  middleware.replayStore = replayStore;
  middleware.challenge = challenge;
  return middleware;
}

// Kept here so callers that only redeem do not need to import the private-key side.
export { TOKEN_TYPES };
export type { TokenChallenge };
