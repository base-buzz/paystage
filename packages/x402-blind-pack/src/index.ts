/**
 * @paystage/x402-blind-pack — an x402 prepaid blind-token pack.
 *
 * One x402 payment buys N Privacy Pass tokens (RFC 9577/9578, Blind RSA public-verifiable
 * type 0x0002). The seller signs N blinded nonces in one batch and returns the blind
 * signatures; the buyer unblinds and stores the tokens. Each protected call presents one
 * `Authorization: PrivateToken token="…"` and is verified against the issuer public key
 * with no chain call.
 *
 * The privacy property, stated exactly: tokens carry no payer, pack or deposit reference,
 * and the issuer's redemption log stores only a hash of the token itself, so the issuer's
 * stored records do not link a redeemed token to the deposit. Unlinkability holds against
 * that record only when many buyers' tokens are in circulation; an issuer that is also the
 * verifier observes each call's connection and timing, and bearer tokens are not refundable.
 */

export {
  blindSignBlindedMessage,
  createBlindPackServer,
  generateBlindPackKeys,
  type BlindPackServer,
  type BlindPackServerOptions,
  type BlindPackServerStats,
} from "./issuer.js";

export {
  createMemoryReplayStore,
  createPackMiddleware,
  type PackNext,
  type PackMiddleware,
  type PackMiddlewareOptions,
} from "./middleware.js";

export {
  FileTokenStore,
  MemoryTokenStore,
  PackClient,
  PackPolicyRefusalError,
  PackPurchaseError,
  type PackClientOptions,
  type PackPurchaseResult,
} from "./client.js";

export {
  PACK_EXTENSION,
  type PackFacilitator,
  type PackOffer,
  type PackPaymentClient,
  type PackPaymentRequired,
  type PackPolicyDecision,
  type PackPolicyVerdict,
  type PackPrice,
  type PackReceipt,
  type PaymentPayload,
  type PaymentRequired,
  type PaymentRequirements,
  type RedemptionLogEntry,
  type ReplayStore,
  type SettleResponse,
  type TokenStore,
  type VerifyResponse,
} from "./types.js";
