/**
 * The `pre_signed_allowance` step-up answer (#1041): verify a mandate and check the challenge
 * against its scope before the guard lets a payment through.
 *
 * `packages/policy/src/types.ts` defines the answer as "a mandate/allowance the principal signed in
 * advance, scoped to a payee, an amount and an expiry. The runtime presents it; the signer verifies
 * it." The envelope and its verifier live in `@paystage/mandate`; the verify path there is pure
 * (ES256 over canonical JSON with `globalThis.crypto`, no service token, no KMS, no database), so
 * the client guard can run it in-process without a server dependency.
 *
 * ## Why the asset and network come from the policy
 *
 * `MandateScope` in `packages/mandate/src/types.ts` has `per_payment`, `window_amount`,
 * `window_seconds` and an optional `allowed_payees`. It deliberately has **no** asset and **no**
 * network field in v1: "the seller supplies the asset's decimals when evaluating, and must
 * separately check that the asset is the one it expects." So the guard does that separate check
 * against the policy that named the step-up — the principal's own pre-authorisation — rather than
 * inventing fields the envelope does not define. The scope amounts are decimal strings in whole
 * units of the payment asset, so the asset's decimals are needed to read them at all.
 *
 * ## Fail closed
 *
 * Every path that cannot verify returns a named refusal. A mandate is never treated as valid
 * because it could not be checked. The `@paystage/mandate` runtime import is optional: the package
 * is not on npm yet (`private: true` in its manifest), and a published guard must stay installable
 * without it. When it is absent the answer is `paystage_mandate_unverifiable`, not a pass — and a
 * consumer that wants the pre-signed path installs it as a peer.
 */

import { parsePolicy, type Policy } from "@paystage/policy";
import type { JwkLike } from "@paystage/receipt-verify";

/**
 * The refusal and approval codes this module can return. They are stable identifiers, not prose:
 * a caller logs them, tests assert them, and a refusal is arguable because of them.
 */
export const MANDATE_REASON_CODES = {
  /** A step-up offered `pre_signed_allowance`, but the caller supplied no envelope. */
  missing: "paystage_mandate_missing",
  /** The envelope could not be checked: no keys, no verifier, or an unreadable policy. */
  unverifiable: "paystage_mandate_unverifiable",
  /** The signature does not match the payload, or the envelope is unsigned. */
  signatureInvalid: "paystage_mandate_signature_invalid",
  /** The envelope names a `kid` the supplied key set does not publish. */
  unknownKey: "paystage_mandate_unknown_key",
  /** The envelope is not a valid object or carries a malformed field. */
  malformed: "paystage_mandate_malformed",
  /** The mandate's `expires_at` is before the verifier's clock. */
  expired: "paystage_mandate_expired",
  /** A verified revocation statement names the mandate's serial. */
  revoked: "paystage_mandate_revoked",
  /** The challenge payee is outside the mandate's `allowed_payees`. */
  payeeMismatch: "paystage_mandate_payee_mismatch",
  /** The challenge amount exceeds the mandate's `per_payment` ceiling. */
  amountMismatch: "paystage_mandate_amount_mismatch",
  /** The challenge amount plus recorded spend exceeds the mandate's `window_amount`. */
  windowExceeded: "paystage_mandate_window_exceeded",
  /** The challenge asset is not the asset the naming policy pre-authorised. */
  assetMismatch: "paystage_mandate_asset_mismatch",
  /** The challenge network is not a network the naming policy pre-authorised. */
  networkMismatch: "paystage_mandate_network_mismatch",
  /** The approval code recorded when a verified mandate answers a step-up. */
  answered: "step_up.pre_signed_allowance",
} as const;

export type MandateReasonCode = (typeof MANDATE_REASON_CODES)[keyof typeof MANDATE_REASON_CODES];

/**
 * A `pre_signed_allowance` envelope, structurally.
 *
 * This mirrors `Mandate` in `packages/mandate/src/types.ts` field for field — no field is added or
 * renamed. It is declared here, and imported as a type only, so the published guard's declarations
 * do not require consumers to install a package that is not on npm yet.
 */
export interface MandateLike {
  v: number;
  serial: string;
  principal: string;
  agent: string;
  scope: {
    per_payment: string;
    window_amount: string;
    window_seconds: number;
    allowed_payees?: string[];
  };
  issued_at: string;
  expires_at: string;
  revocable: boolean;
  kid: string;
  signature: string;
}

/** One settled payment already made under the mandate, for the rolling-window total. */
export interface MandateSpendLike {
  amount: string;
  at: string;
  payee?: string;
}

/** The challenge terms the mandate must cover. */
export interface MandateChallengeTerms {
  network?: string;
  asset?: string;
  amount?: string;
  payee?: string;
}

export interface MandateCheckInput {
  /** The envelope the caller presented. `unknown` because it arrives from JSON, not from our code. */
  mandate: unknown;
  /** The published/known key set the envelope's `kid` selects. Empty or absent means unverifiable. */
  keys: readonly JwkLike[] | undefined;
  /** Signed revocation statements to check against the serial. */
  revocations?: readonly unknown[];
  /** Payments already settled under the mandate inside its window. Absent means "none recorded". */
  spend?: readonly MandateSpendLike[];
  /** The policy that named the step-up. Its `allowed_assets` / `allowed_networks` pin the asset and network. */
  policy: unknown;
  terms: MandateChallengeTerms;
  /** Injectable clock, used by the tests. */
  now?: Date;
}

export type MandateCheck =
  | { ok: true; serial: string; mandate: MandateLike }
  | { ok: false; code: MandateReasonCode; reason: string };

/** The shape of `@paystage/mandate` this module is compiled against, imported for types only. */
type MandatePackage = typeof import("@paystage/mandate");

function fail(code: MandateReasonCode, detail: string): MandateCheck {
  return { ok: false, code, reason: `${code}: ${detail}` };
}

/**
 * Load the verifier at run time.
 *
 * A static import would make `@paystage/mandate` a hard install-time dependency of a published
 * package it is not yet published for. The catch is load-bearing: a missing verifier is a refusal
 * (`paystage_mandate_unverifiable`), never a pass.
 */
async function loadMandatePackage(): Promise<MandatePackage | null> {
  try {
    return (await import("@paystage/mandate")) as MandatePackage;
  } catch {
    return null;
  }
}

/** EVM addresses compare case-insensitively; Solana base58 is case-sensitive. */
function addressEq(network: string | undefined, a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  return network !== undefined && network.startsWith("solana:") ? a === b : a.toLowerCase() === b.toLowerCase();
}

/** CAIP-2 matching, including `@x402/svm`'s `solana:*` wildcard. */
function networkMatches(pattern: string, network: string): boolean {
  if (pattern === network) return true;
  return pattern === "solana:*" && network.startsWith("solana:");
}

function verificationFailure(status: string, reason: string): MandateCheck {
  switch (status) {
    case "expired":
      return fail(MANDATE_REASON_CODES.expired, reason);
    case "revoked":
      return fail(MANDATE_REASON_CODES.revoked, reason);
    case "unknown-kid":
      return fail(MANDATE_REASON_CODES.unknownKey, reason);
    case "malformed":
      return fail(MANDATE_REASON_CODES.malformed, reason);
    case "tampered":
    case "unsigned":
    default:
      return fail(MANDATE_REASON_CODES.signatureInvalid, reason);
  }
}

function scopeFailure(rule: string, reason: string): MandateCheck {
  switch (rule) {
    case "payee":
      return fail(MANDATE_REASON_CODES.payeeMismatch, reason);
    case "per-payment":
      return fail(MANDATE_REASON_CODES.amountMismatch, reason);
    case "window":
      return fail(MANDATE_REASON_CODES.windowExceeded, reason);
    case "expiry":
      return fail(MANDATE_REASON_CODES.expired, reason);
    case "revoked":
      return fail(MANDATE_REASON_CODES.revoked, reason);
    case "malformed":
    default:
      return fail(MANDATE_REASON_CODES.malformed, reason);
  }
}

/**
 * Verify the mandate's signature, then check the challenge against its scope.
 *
 * The order is deliberate: the signature is checked before expiry (an expired mandate is reported
 * as expired only when it is genuinely signed), and both are checked before the scope, so a forged
 * envelope is never described as merely "outside its scope". Asset and network are checked against
 * the policy because the mandate has no such fields — see the file comment.
 */
export async function checkMandate(input: MandateCheckInput): Promise<MandateCheck> {
  const keys = input.keys ?? [];
  if (keys.length === 0) {
    return fail(
      MANDATE_REASON_CODES.unverifiable,
      "no published key was supplied for the mandate's kid, so the signature cannot be checked",
    );
  }

  const pkg = await loadMandatePackage();
  if (pkg === null) {
    return fail(
      MANDATE_REASON_CODES.unverifiable,
      "@paystage/mandate is not installed, so no verifier is available; install it to present a pre_signed_allowance",
    );
  }

  const now = input.now ?? new Date();
  const verification = await pkg.verify(input.mandate, {
    keys,
    ...(input.revocations === undefined ? {} : { revocations: input.revocations as never }),
    now,
  });
  if (!verification.ok) return verificationFailure(verification.status, verification.reason);
  const mandate = verification.mandate;

  // The policy is re-parsed here rather than trusting a caller-supplied object: the asset's
  // decimals are what turn the mandate's decimal scope into an atomic comparison, and a policy
  // that cannot be read must not be guessed at.
  let policy: Policy;
  try {
    policy = parsePolicy(input.policy as never);
  } catch (error) {
    return fail(
      MANDATE_REASON_CODES.unverifiable,
      `the policy that named the step-up could not be read to decide which asset and network the mandate covers (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  const network = input.terms.network ?? "";
  const assetAddress = input.terms.asset ?? "";
  if (!policy.allowed_networks.some((allowed) => networkMatches(allowed, network))) {
    return fail(
      MANDATE_REASON_CODES.networkMismatch,
      `network ${JSON.stringify(network)} is not in the policy's allowed_networks ${JSON.stringify(
        policy.allowed_networks,
      )} — the mandate was pre-authorised for a different network`,
    );
  }

  // An allowed_assets entry with no `network` matches the address on any allowed network (#37);
  // one that names a network must name this one. A challenge whose asset is not in the policy at
  // all is an asset the principal never pre-authorised for this authority.
  const sameAsset = policy.allowed_assets.filter((candidate) =>
    addressEq(network, candidate.address, assetAddress),
  );
  if (sameAsset.length === 0) {
    return fail(
      MANDATE_REASON_CODES.assetMismatch,
      `asset ${JSON.stringify(assetAddress)} is not in the policy's allowed_assets, so the mandate's scope is not denominated in it`,
    );
  }
  const asset = sameAsset.find(
    (candidate) => candidate.network === undefined || networkMatches(candidate.network, network),
  );
  if (asset === undefined) {
    return fail(
      MANDATE_REASON_CODES.networkMismatch,
      `asset ${JSON.stringify(assetAddress)} is allowed only on ${JSON.stringify(
        sameAsset.map((candidate) => candidate.network ?? "any"),
      )}, not on ${JSON.stringify(network)}`,
    );
  }

  const amount = input.terms.amount;
  if (typeof amount !== "string" || !/^\d+$/.test(amount)) {
    return fail(
      MANDATE_REASON_CODES.unverifiable,
      `the challenge amount ${JSON.stringify(amount ?? null)} is not an atomic integer, so the mandate's decimal scope cannot be applied`,
    );
  }
  if (typeof input.terms.payee !== "string" || input.terms.payee.trim() === "") {
    return fail(
      MANDATE_REASON_CODES.payeeMismatch,
      "the challenge names no payee, so the mandate's payee scope cannot be checked",
    );
  }

  const evaluation = pkg.evaluateMandate({
    mandate,
    payment: {
      amount,
      payee: input.terms.payee,
      decimals: asset.decimals,
      ...(asset.symbol === undefined ? {} : { symbol: asset.symbol }),
    },
    ...(input.spend === undefined ? {} : { history: input.spend }),
    ...(input.revocations === undefined ? {} : { revocations: input.revocations as never }),
    now,
  });
  if (!evaluation.ok) return scopeFailure(evaluation.rule, evaluation.reason);

  return { ok: true, serial: mandate.serial, mandate: mandate as unknown as MandateLike };
}
