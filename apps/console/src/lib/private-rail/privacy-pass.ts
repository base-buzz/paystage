/**
 * Privacy Pass on the seller side (#1287): RFC 9578 Blind-RSA issuance, RFC 9577 `PrivateToken` redemption.
 *
 * The endpoint issues a blind token in exchange for an x402 USDC deposit and later verifies it locally against the
 * issuer public key with no chain call. The issuer sees a blinded message at issuance and a separate serialized token
 * at redemption; the blind signature is what makes those two unlinkable cryptographically. The server writes a
 * deposit row and a spend row in separate tables, with no shared token/deposit column.
 *
 * What this does NOT claim: anonymity from the seller or issuer (both see the caller's IP, time and content), nor
 * against timing correlation between an issuance and a redemption. Those residual observables are on the privacy page.
 */
import { createHash } from "node:crypto";

import {
  AuthorizationHeader,
  TOKEN_TYPES,
  TokenChallenge,
  WWWAuthenticateHeader,
  publicVerif,
} from "@cloudflare/privacypass-ts";

import { MINT_HOST } from "@/lib/mint/config";

import { getPrivacyPassIssuer, PRIVACY_PASS_ISSUER_NAME, PRIVACY_PASS_MAX_AGE_SECONDS } from "./keys";
import type { PrivateRailStore } from "./store";

export const PRIVACY_PASS_ORIGIN_INFO = [MINT_HOST] as const;

export interface PrivacyPassChallengeHeader {
  header: string;
  challenge: TokenChallenge;
  challengeDigest: Uint8Array;
  issuerName: string;
  tokenKey: string;
  maxAgeSeconds: number;
}

export interface PrivacyPassIssuanceInput {
  requestBytes: Uint8Array;
  store: PrivateRailStore;
  /** The deposit verifier returns the settled tx and payer; it is written only to the deposit row. */
  verifyDeposit: () => Promise<PrivacyPassDepositVerification>;
  endpointSlug: string | null;
  amountMicroUsd: number;
  now?: Date;
}

export type PrivacyPassDepositVerification =
  | { ok: true; transaction: string; payer: string | null }
  | { ok: false; reason: string };

export type PrivacyPassIssuanceResult =
  | { ok: true; responseBytes: Uint8Array; depositId: string }
  | { ok: false; reason: "deposit_refused" | "invalid_token_request" | "issuance_failed"; detail: string };

function sha256Hex(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * The challenge's 32-byte redemption context. It is derived from the endpoint slug and its price, so a token answers
 * one endpoint's challenge and not another endpoint at a different price. It is not a per-buyer secret: all buyers
 * of the same endpoint answer the same challenge (the issuer signs blinded requests and cannot inspect which
 * challenge digest a request contains, so the binding is enforced at redemption, not at issuance).
 */
export function privacyPassChallengeContext(endpointSlug: string, priceMicroUsd: number): Uint8Array {
  return new Uint8Array(
    createHash("sha256").update(`mint402:privacy-pass:${endpointSlug}:${priceMicroUsd}`, "utf8").digest(),
  );
}

/** The deterministic challenge for this issuer: Blind-RSA, `mint402.xyz`, optional endpoint/price context. */
export function expectedPrivacyPassChallenge(context: Uint8Array = new Uint8Array(0)): TokenChallenge {
  return new TokenChallenge(
    TOKEN_TYPES.BLIND_RSA.value,
    PRIVACY_PASS_ISSUER_NAME,
    context,
    [...PRIVACY_PASS_ORIGIN_INFO],
  );
}

export function expectedChallengeDigest(context: Uint8Array = new Uint8Array(0)): Uint8Array {
  return new Uint8Array(createHash("sha256").update(expectedPrivacyPassChallenge(context).serialize()).digest());
}

/** `WWW-Authenticate: PrivateToken challenge="…", token-key="…", max-age="…"` (RFC 9577). */
export async function buildPrivacyPassChallengeHeader(
  context: Uint8Array = new Uint8Array(0),
): Promise<PrivacyPassChallengeHeader> {
  const { publicKeyBytes, issuerName } = await getPrivacyPassIssuer();
  const challenge = expectedPrivacyPassChallenge(context);
  const header = new WWWAuthenticateHeader(challenge, publicKeyBytes, PRIVACY_PASS_MAX_AGE_SECONDS).toString(true);
  return {
    header,
    challenge,
    challengeDigest: expectedChallengeDigest(context),
    issuerName,
    tokenKey: Buffer.from(publicKeyBytes).toString("base64url"),
    maxAgeSeconds: PRIVACY_PASS_MAX_AGE_SECONDS,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * Issue one blind token against a paid deposit. The token request is parsed, its key id and type checked, the
 * deposit verified, and only a blind signature returned. Neither the token request nor the token is written to a
 * deposit row: the deposit row carries the tx/amount, never a token identifier.
 */
export async function issuePrivacyPassToken(input: PrivacyPassIssuanceInput): Promise<PrivacyPassIssuanceResult> {
  const { issuer, publicKeyBytes } = await getPrivacyPassIssuer();

  let tokenRequest: publicVerif.TokenRequest;
  try {
    tokenRequest = publicVerif.TokenRequest.deserialize(TOKEN_TYPES.BLIND_RSA, input.requestBytes);
  } catch (error) {
    return {
      ok: false,
      reason: "invalid_token_request",
      detail: error instanceof Error ? error.message : "the token request is malformed",
    };
  }

  const keyId = new Uint8Array(createHash("sha256").update(publicKeyBytes).digest());
  if (tokenRequest.truncatedTokenKeyId !== keyId[keyId.length - 1]) {
    return { ok: false, reason: "invalid_token_request", detail: "the token request names a different issuer key" };
  }

  const verification = await input.verifyDeposit();
  if (!verification.ok) {
    return { ok: false, reason: "deposit_refused", detail: verification.reason };
  }

  try {
    const response = await issuer.issue(tokenRequest);
    const deposit = await input.store.recordDeposit({
      rail: "privacy-pass",
      endpoint_slug: input.endpointSlug,
      amount_micro_usd: input.amountMicroUsd,
      transaction: verification.transaction,
      payer: verification.payer,
      ...(input.now ? { issued_at: input.now.toISOString() } : {}),
    });
    if (!deposit.ok) {
      return {
        ok: false,
        reason: "issuance_failed",
        detail: `the deposit record could not be written (${deposit.reason}); no token was issued`,
      };
    }
    return { ok: true, responseBytes: response.serialize(), depositId: deposit.deposit.deposit_id };
  } catch (error) {
    return {
      ok: false,
      reason: "issuance_failed",
      detail: error instanceof Error ? error.message : "the blind signature could not be produced",
    };
  }
}

export type PrivacyPassRedemptionResult =
  | { ok: true; rail: "privacy-pass" }
  | { ok: false; reason: "missing_token" | "invalid_token" | "token_already_spent" | "store_unavailable"; detail: string };

/**
 * Verify a `Authorization: PrivateToken token="…"` header and spend it. Refuses a token whose authenticator fails,
 * whose challenge digest is for another challenge, whose key id is another key, or whose nullifier was already spent.
 */
export async function redeemPrivacyPassToken(
  authorizationHeader: string | null,
  deps: { store: PrivateRailStore; endpointSlug: string; priceMicroUsd: number; now?: Date },
): Promise<PrivacyPassRedemptionResult> {
  if (!authorizationHeader || !authorizationHeader.trim()) {
    return { ok: false, reason: "missing_token", detail: "no PrivateToken authorization header was sent" };
  }
  const { issuer, publicKeyBytes } = await getPrivacyPassIssuer();

  let headers: AuthorizationHeader[];
  try {
    headers = AuthorizationHeader.parse(TOKEN_TYPES.BLIND_RSA, authorizationHeader);
  } catch (error) {
    return {
      ok: false,
      reason: "invalid_token",
      detail: error instanceof Error ? error.message : "the PrivateToken header could not be parsed",
    };
  }
  if (headers.length !== 1) {
    return { ok: false, reason: "invalid_token", detail: "exactly one PrivateToken token is expected per call" };
  }
  const parsed = headers[0]!;
  const token = parsed.token;
  if (token.authInput.tokenType !== TOKEN_TYPES.BLIND_RSA.value) {
    return { ok: false, reason: "invalid_token", detail: "only the Blind-RSA token type is accepted" };
  }
  const keyId = new Uint8Array(createHash("sha256").update(publicKeyBytes).digest());
  if (!sameBytes(token.authInput.tokenKeyId, keyId)) {
    return { ok: false, reason: "invalid_token", detail: "the token names a different issuer key" };
  }
  const challengeContext = privacyPassChallengeContext(deps.endpointSlug, deps.priceMicroUsd);
  if (!sameBytes(token.authInput.challengeDigest, expectedChallengeDigest(challengeContext))) {
    return {
      ok: false,
      reason: "invalid_token",
      detail: "the token answers a different challenge (this endpoint and price use another redemption context)",
    };
  }

  let valid = false;
  try {
    valid = await issuer.verify(token);
  } catch {
    valid = false;
  }
  if (!valid) {
    return { ok: false, reason: "invalid_token", detail: "the blind signature does not verify under this issuer key" };
  }

  const nullifier = `pp:${sha256Hex(token.serialize())}`;
  const spent = await deps.store.markSpent(
    [{ nullifier, rail: "privacy-pass", endpoint_slug: deps.endpointSlug }],
    deps.now?.toISOString(),
  );
  if (!spent.ok) {
    return spent.reason === "already_spent"
      ? { ok: false, reason: "token_already_spent", detail: "this token has already been redeemed; a replay is refused" }
      : { ok: false, reason: "store_unavailable", detail: spent.detail };
  }
  return { ok: true, rail: "privacy-pass" };
}
