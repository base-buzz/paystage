/**
 * The policy a session key carries (#437).
 *
 * A session key is the second key on an ERC-4337 smart account: the account is owned by a passkey,
 * and the session key is a narrower credential the agent may use. The point of moving the limit into
 * this object is enforcement: a policy checked only by the buyer's software is advice, while the same
 * policy checked by the account's validator module is a payment that cannot be signed into existence.
 *
 * The wire object is deliberately close to a mandate (`packages/mandate`): decimal-string amounts,
 * EVM payees compared case-insensitively, an ISO expiry. It is not the mandate. The mandate is a
 * seller-verifiable document signed by a principal; the session key is an account-local permission
 * signed by the account owner and enforced by the account. `mandate.ts` maps one onto the other, and
 * the two divergences (a 24h window only, and deny-by-default payees) are refused rather than guessed.
 *
 * Amounts are decimal strings in whole units of `asset` (`"2.00"`, not atomic units), matching
 * `MandateScope`. The evaluating caller supplies `asset`'s decimals, exactly as the mandate evaluator
 * does; a cap with no asset is not a cap.
 */

/** The only policy version this implementation understands. */
export const SESSION_KEY_VERSION = 1;

/** The window `per_24h` is defined over. A session key has one window length, not a configurable one. */
export const SESSION_KEY_WINDOW_SECONDS = 86_400;

/** CAIP-2 identifiers. `network` is a chain identifier, never a display name invented per client. */
export const CAIP2_BASE_SEPOLIA = "eip155:84532";
export const CAIP2_BASE = "eip155:8453";

/**
 * The session key's signer.
 *
 * A WebAuthn passkey is a P-256 key with a credential id, so `p256` carries the uncompressed public key
 * (64 bytes, no `0x04` prefix in the on-chain encoding; the string here is `0x` + 128 hex chars). An
 * `eoa` key is kept for the case where the account owner explicitly delegates to one; the validator
 * treats both as "the signer this key names", not as different authority levels.
 */
export type SessionKeySigner =
  | { type: "p256"; public_key: string }
  | { type: "eoa"; address: string };

/**
 * What the on-chain validator enforces, and what `validateSessionKeySpend()` reproduces off-chain.
 *
 * `account` and `key` are part of the signed object because a policy that does not name its account
 * and signer can be replayed against another account or another key. `asset` is part of it because the
 * cap is denominated in it. The row names `{limit, payees, expiry, network}`; the limit is split into
 * `per_purchase` and `per_24h`, and the three identity fields are the minimum needed to bind the rest.
 */
export interface SessionKeyPolicy {
  v: number;
  /** The smart account the key belongs to. An EVM address; compared case-insensitively. */
  account: string;
  /** The key the agent signs user operations with. */
  key: SessionKeySigner;
  /** Ceiling for one payment, inclusive. Decimal string in whole units of `asset`. */
  per_purchase: string;
  /** Ceiling for the sum of payments inside the rolling 24h window, inclusive. */
  per_24h: string;
  /**
   * Payee allow-list. EVM addresses compare case-insensitively.
   *
   * **Empty means deny every payee.** This is deliberately stricter than `MandateScope.allowed_payees`,
   * where an omitted field means "any payee": a widened session key must be a visible list, never an
   * absent field a reader mistakes for a default.
   */
  payees: string[];
  /** ISO 8601 instant the key stops being usable. Checked against the validator's clock. */
  expiry: string;
  /** CAIP-2 chain id the policy is bound to, e.g. `eip155:84532` for Base Sepolia. */
  network: string;
  /** ERC-20 (or native sentinel) the amounts are denominated in. EVM address, case-insensitive. */
  asset: string;
}

/** The bytes a passkey signs at issuance: the policy, canonically serialised. */
export type SessionKeyPayload = SessionKeyPolicy;

/**
 * The signature the account owner (the passkey) produces over `sessionKeyDigest(policy)`.
 *
 * A WebAuthn assertion is more than a raw signature: it carries `authenticatorData` and
 * `clientDataJSON`, and the account's owner validator checks both before the P-256 signature. The
 * session-key package stops at the digest; assembling the assertion belongs to the passkey flow.
 */
export interface SessionKeyGrant {
  policy: SessionKeyPolicy;
  /** The credential that signed, i.e. the account owner's passkey credential id. */
  credential_id: string;
  /** `0x`-prefixed P-256 `r||s` signature over the 32-byte digest. */
  signature: string;
}

/** A payment the validator is asked to allow. Amounts are atomic units, as the account sees them. */
export interface SessionKeySpend {
  /** Atomic units as a decimal string, e.g. "3000000" for 3.00 USDC at 6 decimals. */
  amount: string;
  payee: string;
  /** The asset actually moving. Must equal the policy's asset. */
  asset: string;
  /** CAIP-2 chain the payment executes on. Must equal the policy's network. */
  network: string;
  /** Decimals of `asset`, needed to read the decimal-string caps. */
  decimals: number;
  /** Optional ticker for readable reasons, e.g. "USDC". */
  symbol?: string;
}

/** One settled payment inside the 24h window. */
export interface SessionKeySpendRecord {
  /** Atomic units as a string. */
  amount: string;
  /** ISO 8601 instant the payment settled. */
  at: string;
  payee?: string;
}

/** The rule names a refusal can carry. Stable strings, parsed by callers, not prose. */
export type SessionKeyRule =
  | "malformed"
  | "network"
  | "expiry"
  | "asset"
  | "payee"
  | "per-purchase"
  | "per-24h";

export interface SessionKeyRefusal {
  ok: false;
  rule: SessionKeyRule;
  reason: string;
}

export type SessionKeyValidation = { ok: true; policy: SessionKeyPolicy } | SessionKeyRefusal;

export interface ValidateSessionKeySpendInput {
  policy: SessionKeyPolicy;
  spend: SessionKeySpend;
  /**
   * Payments already settled inside the window. The validator keeps no history of its own off-chain;
   * the on-chain module is the authority and this is the reproduction of its rule.
   */
  history?: readonly SessionKeySpendRecord[];
  /** Injectable clock for expiry and window tests. */
  now?: Date;
}

/**
 * Input for applying one policy against the account-wide history shared by every mandate for the
 * same account, asset and agent key (#1180).
 */
export interface ValidateSessionKeySpendAcrossMandatesInput extends ValidateSessionKeySpendInput {
  /**
   * Every policy installed on this account for the same asset and agent key. Each must name the same
   * account, asset and signer as `policy`; a group mixing any of them is refused as malformed.
   */
  policies: readonly SessionKeyPolicy[];
}
