/**
 * Shared types for the x402 prepaid blind-token pack.
 *
 * A pack is one x402 payment for N Privacy Pass tokens (RFC 9577/9578, Blind RSA
 * public-verifiable type 0x0002). The buyer submits N blinded nonces with the payment
 * proof; the seller returns N blind signatures. Each call after that presents one token
 * in `Authorization: PrivateToken token="…"` and is verified against the issuer public
 * key with no chain call.
 */

import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SettleResponse,
  VerifyResponse,
} from "@x402/core/types";
import type { TokenChallenge } from "@cloudflare/privacypass-ts";

/** The x402 `extensions` key that carries the pack challenge in the 402. */
export const PACK_EXTENSION = "paystage-blind-pack";

/** Price and settlement terms for one pack. `amount` is in atomic asset units. */
export interface PackPrice {
  amount: string;
  asset: string;
  network: string;
  payTo: string;
  scheme?: string;
  maxTimeoutSeconds?: number;
  extra?: Record<string, unknown>;
}

/** The x402 402 the pack purchase endpoint returns before payment. */
export interface PackPaymentRequired extends PaymentRequired {
  extensions?: Record<string, unknown> & {
    [PACK_EXTENSION]?: PackOffer;
  };
}

/** The public pack offer inside the 402 `extensions` map. */
export interface PackOffer {
  version: 1;
  /** Number of tokens in the pack. */
  tokens: number;
  /** RFC 9577 issuer name — also inside the serialized TokenChallenge. */
  issuerName: string;
  /** RFC 9578 token type; 2 is Blind RSA (2048-bit), public-verifiable. */
  tokenType: number;
  /** Base64url (no padding) of the issuer public key bytes. */
  tokenKey: string;
  /** Base64url (no padding) of the serialized RFC 9577 TokenChallenge. */
  challenge: string;
}

/**
 * The payment rail the seller injects to verify and settle the one purchase payment.
 *
 * It matches the shape of `@x402/core`'s facilitator client (`verify` / `settle` against a
 * `PaymentPayload` and one `PaymentRequirements` row), so a real x402 facilitator and the
 * in-memory test rail are interchangeable. Redemption never touches this object.
 */
export interface PackFacilitator {
  verify(paymentPayload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>;
  settle(paymentPayload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>;
}

/** The receipt issued for a purchased pack. It never contains token material. */
export interface PackReceipt {
  version: 1;
  packId: string;
  issuerName: string;
  tokenType: number;
  tokens: number;
  price: {
    amount: string;
    asset: string;
    network: string;
    payTo: string;
  };
  payment: {
    payer?: string;
    transaction?: string;
    network?: string;
    settledAt: string;
  };
  policy?: {
    verdict: string;
    reasonCodes: string[];
  };
  issuedAt: string;
}

/** One line in the issuer's redemption log. Deliberately carries no payer, pack or tx link. */
export interface RedemptionLogEntry {
  at: string;
  /** SHA-256 hex of the serialized token, or null when no token could be parsed. */
  tokenId: string | null;
  outcome: "accepted" | "refused";
  reason?: string;
}

/** A single-use record per token id. `consume` returns true only the first time. */
export interface ReplayStore {
  consume(tokenId: string): boolean;
}

/** A client-side bearer-token store. Methods may be sync or async. */
export interface TokenStore {
  add(tokens: string[]): void | Promise<void>;
  take(): string | undefined | Promise<string | undefined>;
  size(): number | Promise<number>;
}

export type PackNext = (request: Request) => Response | Promise<Response>;

export interface PackMiddlewareOptions {
  issuerName: string;
  publicKey: CryptoKey;
  /** Defaults to Blind RSA PSSZero, the RFC 9578 type 0x0002 suite. */
  mode?: number;
  redemptionContext?: Uint8Array;
  challenge?: TokenChallenge;
  tokenKey?: Uint8Array;
  replayStore?: ReplayStore;
  now?: () => Date;
  maxTokenAgeSeconds?: number;
}

export interface PackMiddleware {
  (request: Request, next: PackNext): Promise<Response>;
  redemptionLog: RedemptionLogEntry[];
  replayStore: ReplayStore;
  challenge: TokenChallenge;
}

export type PackPolicyVerdict = "pay" | "review" | "do_not_pay";

export interface PackPolicyDecision {
  verdict: PackPolicyVerdict;
  reasonCodes: string[];
  payTo?: string;
  at: string;
}

/** The subset of an x402 client the pack helper needs to create one payment payload. */
export interface PackPaymentClient {
  createPaymentPayload(paymentRequired: PaymentRequired): Promise<PaymentPayload>;
}

export type { PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse, VerifyResponse };
