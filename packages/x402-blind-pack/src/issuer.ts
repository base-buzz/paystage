/**
 * The seller side: one x402 402 buys a pack of N blind tokens, and one middleware redeems
 * them against the issuer public key with no chain call.
 *
 * Issuance is RFC 9578 blind RSA (token type 0x0002, RSABSSA-SHA384-PSSZERO-Deterministic).
 * The cloudflare library supplies the token/challenge/batch codecs and verification; the
 * private-key RSA operation uses Node's OpenSSL raw RSA on the same CryptoKey because the
 * library's pure-JS `powermod` takes ~330 ms per signature (167 s for a 500-token pack,
 * measured 2026-12-15) while OpenSSL signs the same deterministic blinded message in ~1 ms.
 * A test asserts the two produce byte-identical signatures.
 */

import { constants as cryptoConstants, createPrivateKey, privateDecrypt, randomUUID } from "node:crypto";
import {
  TOKEN_TYPES,
  TokenChallenge,
  WWWAuthenticateHeader,
  genericBatched,
  publicVerif,
} from "@cloudflare/privacypass-ts";
import { encodePaymentRequiredHeader, encodePaymentResponseHeader, decodePaymentSignatureHeader } from "@x402/core/http";
import { evaluatePayment, normalizePaymentRequired } from "@paystage/preflight";
import { parsePolicy } from "@paystage/policy";
import { createPackMiddleware } from "./middleware.js";
import {
  PACK_EXTENSION,
  type PackFacilitator,
  type PackMiddleware,
  type PackOffer,
  type PackPaymentRequired,
  type PackPolicyVerdict,
  type PackPrice,
  type PackReceipt,
  type PaymentPayload,
  type PaymentRequirements,
  type RedemptionLogEntry,
  type ReplayStore,
} from "./types.js";

export interface BlindPackServerOptions {
  /** RFC 9577 issuer name (host-like). Bound into the shared token challenge. */
  issuerName: string;
  /** One payment buys `tokensPerPack` tokens. `amount` is atomic asset units. */
  price: PackPrice;
  /** Number of tokens in one pack. Defaults to 100. */
  tokensPerPack?: number;
  /**
   * Policy evaluated on the single purchase payment, using the same evaluator as the guard.
   * Omit only when the caller enforces the policy elsewhere; when supplied it is fail-closed.
   */
  policy?: unknown;
  /** `pay` (default) allows a `review` verdict; `refuse` blocks it. */
  onReview?: "pay" | "refuse";
  /** Verifies and settles the one x402 payment. Never called during redemption. */
  facilitator: PackFacilitator;
  /** Pre-generated issuer keys, e.g. reused across server restarts. */
  keyPair?: CryptoKeyPair;
  /** Defaults to Blind RSA PSSZero (RFC 9578 type 0x0002). */
  mode?: number;
  /** TokenChallenge redemption context. Empty by default and constant across packs. */
  redemptionContext?: Uint8Array;
  maxTokenAgeSeconds?: number;
  /** Resource URL advertised in the x402 402; defaults to the purchase request URL. */
  resourceUrl?: string;
  description?: string;
  mimeType?: string;
  packPath?: string;
  replayStore?: ReplayStore;
  now?: () => Date;
}

export interface BlindPackServerStats {
  issuedPacks: number;
  issuedTokens: number;
  policyRefusals: number;
}

export interface BlindPackServer {
  issuerName: string;
  publicKey: CryptoKey;
  tokenKey: string;
  tokenKeyBytes: Uint8Array;
  tokenType: number;
  tokensPerPack: number;
  challenge: TokenChallenge;
  price: PackPrice;
  /** The issuer's own purchase log: payer/tx metadata, no token material. */
  receipts: PackReceipt[];
  /** The issuer's own redemption log: token hash + outcome + reason, no payer/pack/tx. */
  redemptionLog: RedemptionLogEntry[];
  middleware: PackMiddleware;
  stats: BlindPackServerStats;
  /** Build the x402 402 offer for a pack. */
  paymentRequiredFor(resourceUrl?: string): PackPaymentRequired;
  /** Handle one purchase request: 402 when unpaid, tokens + receipt when paid. */
  handlePurchase(request: Request): Promise<Response>;
  /** Route the purchase path; protected paths are wrapped with `middleware`. */
  fetch(request: Request): Promise<Response>;
}

const DEFAULT_TOKENS_PER_PACK = 100;
const MAX_REQUEST_BYTES = 10 * 1024 * 1024;

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function decodeBase64url(value: unknown, field: string): Uint8Array {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error(`${field} must be base64url without padding`);
  }
  return new Uint8Array(Buffer.from(value, "base64url"));
}

function sameHexAddress(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

function assertPaymentMatchesRequirement(paymentPayload: PaymentPayload, requirement: PaymentRequirements): void {
  if (paymentPayload?.x402Version !== 2) {
    throw new Error("payment payload must be x402Version 2");
  }
  const accepted = paymentPayload.accepted as Partial<PaymentRequirements> | undefined;
  if (!accepted) throw new Error("payment payload has no accepted requirement");
  if (accepted.scheme !== requirement.scheme) throw new Error("payment scheme does not match the pack price");
  if (accepted.network !== requirement.network) throw new Error("payment network does not match the pack price");
  if (String(accepted.amount) !== String(requirement.amount)) {
    try {
      if (BigInt(String(accepted.amount)) !== BigInt(String(requirement.amount))) {
        throw new Error("payment amount does not match the pack price");
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("does not match")) throw error;
      throw new Error("payment amount is not an integer atomic amount");
    }
  }
  if (!sameHexAddress(accepted.asset, requirement.asset)) throw new Error("payment asset does not match the pack price");
  if (!sameHexAddress(accepted.payTo, requirement.payTo)) throw new Error("payment payee does not match the pack price");
}

/**
 * Generate an issuer keypair for the pack. Blind RSA 2048-bit, RFC 9578 type 0x0002.
 */
export async function generateBlindPackKeys(mode: number = publicVerif.BlindRSAMode.PSSZero): Promise<CryptoKeyPair> {
  return publicVerif.Issuer.generateKey(mode as publicVerif.BlindRSAMode, {
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  });
}

function blindSignWithNodeKey(nodePrivateKey: ReturnType<typeof createPrivateKey>, blindedMsg: Uint8Array): Uint8Array {
  const sig = privateDecrypt({ key: nodePrivateKey, padding: cryptoConstants.RSA_NO_PADDING }, Buffer.from(blindedMsg));
  return new Uint8Array(sig);
}

/**
 * The RFC 9474 raw RSA private operation `s = m^d mod n` through Node's OpenSSL binding.
 * Exported so a test can assert it is byte-identical to the library's pure-JS `blindSign`.
 */
export async function blindSignBlindedMessage(privateKey: CryptoKey, blindedMsg: Uint8Array): Promise<Uint8Array> {
  const key = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)),
    format: "der",
    type: "pkcs8",
  });
  return blindSignWithNodeKey(key, blindedMsg);
}

export async function createBlindPackServer(options: BlindPackServerOptions): Promise<BlindPackServer> {
  const tokensPerPack = options.tokensPerPack ?? DEFAULT_TOKENS_PER_PACK;
  if (!Number.isSafeInteger(tokensPerPack) || tokensPerPack < 1) {
    throw new Error("@paystage/x402-blind-pack: tokensPerPack must be a positive integer");
  }
  if (!/^\d+$/.test(options.price.amount) || BigInt(options.price.amount) <= 0n) {
    throw new Error("@paystage/x402-blind-pack: price.amount must be a positive integer atomic amount");
  }
  const policy = options.policy !== undefined ? parsePolicy(options.policy) : undefined;
  const onReview = options.onReview ?? "pay";
  const mode = options.mode ?? publicVerif.BlindRSAMode.PSSZero;
  const now = options.now ?? (() => new Date());
  const packPath = options.packPath ?? "/pack";
  const resourceUrl = options.resourceUrl ?? "";

  const keyPair = options.keyPair ?? (await generateBlindPackKeys(mode));
  const privateKey = keyPair.privateKey;
  const publicKey = keyPair.publicKey;
  const tokenKeyBytes = await publicVerif.getPublicKeyBytes(publicKey);
  const tokenKey = base64url(tokenKeyBytes);
  const keyId = new Uint8Array(await crypto.subtle.digest("SHA-256", tokenKeyBytes as BufferSource));
  const truncatedTokenKeyId = keyId[keyId.length - 1]!;

  const origin = new publicVerif.Origin(mode as publicVerif.BlindRSAMode);
  const challenge = origin.createTokenChallenge(options.issuerName, options.redemptionContext ?? new Uint8Array(0));
  const challengeHeader = new WWWAuthenticateHeader(challenge, tokenKeyBytes, options.maxTokenAgeSeconds).toString();

  const nodePrivateKey = createPrivateKey({
    key: Buffer.from(await crypto.subtle.exportKey("pkcs8", privateKey)),
    format: "der",
    type: "pkcs8",
  });

  const receipts: PackReceipt[] = [];
  const stats: BlindPackServerStats = { issuedPacks: 0, issuedTokens: 0, policyRefusals: 0 };
  const middleware = await createPackMiddleware({
    issuerName: options.issuerName,
    publicKey,
    mode,
    challenge,
    tokenKey: tokenKeyBytes,
    replayStore: options.replayStore,
    now,
    maxTokenAgeSeconds: options.maxTokenAgeSeconds,
  });

  const requirement = (): PaymentRequirements => ({
    scheme: options.price.scheme ?? "exact",
    network: options.price.network as PaymentRequirements["network"],
    amount: options.price.amount,
    asset: options.price.asset,
    payTo: options.price.payTo,
    maxTimeoutSeconds: options.price.maxTimeoutSeconds ?? 300,
    extra: options.price.extra ?? {},
  });

  const offer = (): PackOffer => ({
    version: 1,
    tokens: tokensPerPack,
    issuerName: options.issuerName,
    tokenType: TOKEN_TYPES.BLIND_RSA.value,
    tokenKey,
    challenge: base64url(challenge.serialize()),
  });

  const paymentRequiredFor = (requestUrl?: string): PackPaymentRequired => ({
    x402Version: 2,
    error: "payment required",
    resource: {
      url: resourceUrl || requestUrl || "https://pack.invalid" + packPath,
      description: options.description ?? `prepaid pack of ${tokensPerPack} Privacy Pass tokens`,
      mimeType: options.mimeType ?? "application/json",
    },
    accepts: [requirement()],
    extensions: { [PACK_EXTENSION]: offer() },
  });

  const validateTokenRequests = (raw: Uint8Array): genericBatched.BatchedTokenRequest => {
    const batch = genericBatched.BatchedTokenRequest.deserialize(raw);
    const requests = [...batch];
    if (requests.length !== tokensPerPack) {
      throw new Error(`expected ${tokensPerPack} token requests, received ${requests.length}`);
    }
    for (const request of requests) {
      if (request.tokenType !== TOKEN_TYPES.BLIND_RSA.value) {
        throw new Error(`unsupported token type ${String(request.tokenType)}; expected Blind RSA (2)`);
      }
      if (request.truncatedTokenKeyId !== truncatedTokenKeyId) {
        throw new Error("token request was blinded for a different issuer key id");
      }
      if (request.blindMsg.length !== TOKEN_TYPES.BLIND_RSA.Nk) {
        throw new Error("token request blinded message has the wrong length");
      }
    }
    return batch;
  };

  const issueResponses = (batch: genericBatched.BatchedTokenRequest): genericBatched.GenericBatchTokenResponse => {
    const responses = [];
    for (const request of batch) {
      // Raw RSA private operation on the blinded message: identical to RFC 9474 blindSign.
      const blindSig = blindSignWithNodeKey(nodePrivateKey, request.blindMsg);
      if (blindSig.length !== TOKEN_TYPES.BLIND_RSA.Nk) {
        throw new Error(`blind signature had length ${blindSig.length}, expected ${TOKEN_TYPES.BLIND_RSA.Nk}`);
      }
      responses.push(new genericBatched.OptionalTokenResponse(new publicVerif.TokenResponse(new Uint8Array(blindSig))));
    }
    return new genericBatched.GenericBatchTokenResponse(responses);
  };

  const handlePurchase = async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { error: "method_not_allowed", message: "POST a pack purchase request" }, { allow: "POST" });
    }
    const paymentRequired = paymentRequiredFor(request.url);
    const signatureHeader = request.headers.get("payment-signature");
    if (!signatureHeader) {
      return jsonResponse(402, paymentRequired, {
        "payment-required": encodePaymentRequiredHeader(paymentRequired),
        "www-authenticate": challengeHeader,
      });
    }

    let paymentPayload: PaymentPayload;
    try {
      paymentPayload = decodePaymentSignatureHeader(signatureHeader);
      assertPaymentMatchesRequirement(paymentPayload, paymentRequired.accepts[0]);
    } catch (error) {
      return jsonResponse(400, {
        error: "invalid_payment_signature",
        message: error instanceof Error ? error.message : String(error),
      });
    }

    let rawTokenRequests: Uint8Array;
    let batch: genericBatched.BatchedTokenRequest;
    try {
      const declaredLength = Number(request.headers.get("content-length") ?? "0");
      if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
        throw new Error("request body is too large");
      }
      const text = await request.text();
      if (text.length > MAX_REQUEST_BYTES) throw new Error("request body is too large");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        throw new Error("request body must be JSON");
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new Error("request body must be an object");
      }
      rawTokenRequests = decodeBase64url((body as { tokenRequests?: unknown }).tokenRequests, "tokenRequests");
      batch = validateTokenRequests(rawTokenRequests);
    } catch (error) {
      return jsonResponse(400, {
        error: "invalid_token_request",
        message: error instanceof Error ? error.message : String(error),
      });
    }

    let policyDecision: PackReceipt["policy"];
    if (policy) {
      try {
        const result = evaluatePayment(normalizePaymentRequired(paymentRequired) as never, policy as never);
        const verdict = result.decision as PackPolicyVerdict;
        const reasonCodes = result.reasons ?? [];
        policyDecision = { verdict, reasonCodes };
        const refuse = verdict !== "pay" && !(verdict === "review" && onReview === "pay");
        if (refuse) {
          stats.policyRefusals += 1;
          return jsonResponse(403, {
            error: "policy_refused",
            verdict,
            reasonCodes,
            payTo: paymentRequired.accepts[0].payTo,
          });
        }
      } catch (error) {
        stats.policyRefusals += 1;
        return jsonResponse(403, {
          error: "policy_evaluation_failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const requirements = paymentRequired.accepts[0];
    let verification;
    try {
      verification = await options.facilitator.verify(paymentPayload, requirements);
    } catch (error) {
      return jsonResponse(502, {
        error: "facilitator_verify_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (!verification?.isValid) {
      return jsonResponse(
        402,
        {
          ...paymentRequiredFor(request.url),
          error: verification?.invalidReason ?? "payment_verification_failed",
        },
        { "payment-required": encodePaymentRequiredHeader(paymentRequiredFor(request.url)) },
      );
    }

    // Produce the blind responses before settling so a local signing error cannot charge for nothing.
    let responseBatch: genericBatched.GenericBatchTokenResponse;
    try {
      responseBatch = issueResponses(batch);
    } catch (error) {
      return jsonResponse(500, {
        error: "issuance_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }

    let settlement;
    try {
      settlement = await options.facilitator.settle(paymentPayload, requirements);
    } catch (error) {
      return jsonResponse(502, {
        error: "facilitator_settle_failed",
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (!settlement?.success) {
      return jsonResponse(402, {
        error: settlement?.errorReason ?? "settlement_failed",
        message: settlement?.errorMessage,
      });
    }

    const settledAt = now().toISOString();
    const settlementResponse = {
      success: true,
      transaction: settlement.transaction ?? "",
      network: settlement.network ?? requirements.network,
      payer: settlement.payer ?? verification.payer,
      amount: settlement.amount ?? requirements.amount,
    };
    const receipt: PackReceipt = {
      version: 1,
      packId: randomUUID(),
      issuerName: options.issuerName,
      tokenType: TOKEN_TYPES.BLIND_RSA.value,
      tokens: tokensPerPack,
      price: {
        amount: requirements.amount,
        asset: requirements.asset,
        network: requirements.network,
        payTo: requirements.payTo,
      },
      payment: {
        payer: settlementResponse.payer,
        transaction: settlementResponse.transaction,
        network: settlementResponse.network,
        settledAt,
      },
      ...(policyDecision ? { policy: policyDecision } : {}),
      issuedAt: settledAt,
    };
    receipts.push(receipt);
    stats.issuedPacks += 1;
    stats.issuedTokens += tokensPerPack;

    return jsonResponse(
      200,
      {
        tokens: tokensPerPack,
        tokenResponses: base64url(responseBatch.serialize()),
        receipt,
      },
      { "payment-response": encodePaymentResponseHeader(settlementResponse as never) },
    );
  };

  const server: BlindPackServer = {
    issuerName: options.issuerName,
    publicKey,
    tokenKey,
    tokenKeyBytes,
    tokenType: TOKEN_TYPES.BLIND_RSA.value,
    tokensPerPack,
    challenge,
    price: { ...options.price },
    receipts,
    redemptionLog: middleware.redemptionLog,
    middleware,
    stats,
    paymentRequiredFor,
    handlePurchase,
    async fetch(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname === packPath) return handlePurchase(request);
      return jsonResponse(404, { error: "not_found" });
    },
  };
  return server;
}
