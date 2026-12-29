import {
  humanToAtomic,
  atomicToHuman,
  resolveAgentPolicy,
  type Policy,
  type Asset,
  type StepUpAnswer,
} from "@paystage/policy";
import { isKnownDrainer, isNonReceivable, isZeroPayee } from "./known-drainers.js";
import { regulatedInstrumentFor } from "./regulated-instruments.js";
import { solanaNonPayeeFor } from "./solana-non-payee.js";
import type { PayerAgeInput } from "./payer-first-seen.js";
import { SANCTIONED_ADDRESSES } from "./sanctioned-addresses.js";
import {
  CIRCLE_BLACKLIST_STATES,
  CIRCLE_BLACKLIST_CHAIN_ID,
  CIRCLE_BLACKLIST_COVERED_FROM_BLOCK,
} from "./circle-blacklist-addresses.js";
import { circleBlacklistVerdict } from "./circle-blacklist.js";
import { verifiedPayeeFor } from "./verified-payees.js";
import {
  categoryProvenanceText,
  validateCategoryAttestation,
  type CategoryAttestation,
  type CategorySource,
} from "./category.js";
import {
  currentSvmPeer,
  isSolanaNetwork,
  SVM_PEER_ABSENT_DETAIL,
  SVM_PEER_PRESENT_DETAIL,
  SVM_WILDCARD,
  validateSolanaAccept,
  type SvmValidationPeer,
} from "./solana.js";

export type { CategoryAttestation, CategorySource } from "./category.js";

/** Base mainnet — the chain Circle's USDC contract, and therefore this corpus, covers. */
const CIRCLE_BLACKLIST_NETWORK = `eip155:${CIRCLE_BLACKLIST_CHAIN_ID}`;
/** `51000000` → `51,000,000`; the block is read from the generated corpus, never retyped. */
const CIRCLE_COVERAGE_FROM = CIRCLE_BLACKLIST_COVERED_FROM_BLOCK.toLocaleString("en-US");

/**
 * The coverage limit that has to travel with the Circle check.
 *
 * A hit is a hit: an address in the set was blacklisted by Circle on Base, and that fact does not depend on the scan
 * window. Absence is different. The free RPC cannot reach blocks below 51,000,000, so the collector starts there, and a
 * non-match proves only that no event was seen in the covered range. This sentence is in `not_checked` on every review
 * packet so a reader cannot mistake the list for chain-wide history.
 */
const CIRCLE_BLACKLIST_NOT_CHECKED = `Circle USDC blacklist on Base: absence proves nothing — events below block ${CIRCLE_COVERAGE_FROM} are not covered by the free RPC, so a non-match is not proof the address was never blacklisted, nor that it was never unfrozen`;

/**
 * #370: the latest event per address decides the state. `circleBlacklistVerdict` refuses only `blacklisted`, and
 * returns the `unblacklisted` row so the transcript can say the freeze was lifted rather than that nothing was found.
 * `CIRCLE_BLACKLISTED_ADDRESSES` stays exported from the corpus for readers/tests that want the enforced set alone.
 */
const circleVerdict = (payee: string) => circleBlacklistVerdict(CIRCLE_BLACKLIST_STATES, payee);

export interface AcceptOption {
  scheme: string;
  network: string;
  amount: string; // ATOMIC
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

export interface PaymentResource {
  url: string;
  description?: string;
  mimeType?: string;
}

export interface PaymentRequest {
  x402Version: number;
  accepts: AcceptOption[];
  error?: string;
  resource?: PaymentResource;
}

/**
 * What a catalogue or directory claims a payment should be (#365).
 *
 * A catalogue entry is a claim with a timestamp, not the endpoint's own words: 2 of 56 live challenges in the #158
 * measurement named a payee the catalogue did not, and one asked 4.5× the catalogue price. This is the caller's
 * opportunity to hand the evaluator that claim so the two can be compared at pay time.
 *
 * Every field is optional and absent fields are not compared — a directory that only knows the payee must not be read
 * as making a claim about the price. `amount` is atomic, matching `AcceptOption.amount`, because that is what the
 * catalogue inventory stores and converting it here would add a second unit ambiguity.
 */
export interface ExpectedClaim {
  payTo?: string;
  /** ATOMIC, like `AcceptOption.amount`. */
  amount?: string;
  network?: string;
  asset?: string;
}

export type Decision = "pay" | "review" | "do_not_pay";
export type AcceptStatus = "pay" | "review" | "do_not_pay";

/**
 * The non-interactive answers a step-up offers when a policy does not narrow them (#414).
 *
 * All three are pre-arranged by the principal *before* the agent runs; none needs a browser at decision time. The
 * human approval path is always a fallback, never the only path — a step-up that only a person can answer turns a
 * seller's 402 into an outage.
 */
export const DEFAULT_STEP_UP_ANSWERS: readonly StepUpAnswer[] = Object.freeze([
  "pre_signed_allowance",
  "second_key",
  "bounded_auto_approve",
]);

/** Which threshold turned a would-be `pay` into a `review` (#414). The reason string starts with this id. */
export type StepUpTrigger = "step_up.amount" | "step_up.unknown_payee" | "step_up.first_payment";

/**
 * The requirement a step-up review carries: what fired, how the principal may answer without a browser, and the
 * human fallback. This is data on the existing `review` verdict, not a fourth verdict.
 */
export interface StepUpRequirement {
  schema: "paystage.step-up.v1";
  trigger: StepUpTrigger;
  /** The threshold that fired, in the policy's own units or the novelty condition it named. */
  threshold: string;
  /** Non-interactive answers the principal pre-authorised; never empty. */
  answers: StepUpAnswer[];
  /** The interactive path. Always available, always the fallback. */
  fallback: "human";
}

/**
 * What the caller knows about the payer's own payment history (#414).
 *
 * The evaluator is stateless, so novelty is only knowable if the caller records it. Absent history is **not** "no
 * novelty" — it is "no evidence", and the novelty thresholds fire because a step-up that silently disappears when
 * the caller forgets an input is worse than one that asks.
 *
 * EVM payees are compared case-insensitively, Solana addresses exactly, matching the rest of the evaluator.
 */
export interface PaymentHistory {
  /** Payee addresses this payer has settled a payment to before. */
  payees: readonly string[];
  /** How many settled payments this payer has made. `0` is the cold start. */
  paymentCount: number;
}

/**
 * What the caller presents when paying a regulated instrument (#1272).
 *
 * The evaluator checks that a claim is present; it does not verify a credential, verify identity,
 * or call a KYC provider. An opaque credential (a reference string or a small claim object) is
 * enough, and so is an explicit `geography` together with an explicit `kyc` statement. Absent or
 * empty fields are missing claims, never implicit truth — a missing claim produces `review`, never
 * an automatic refusal.
 */
export interface SecuritiesSettlementClaim {
  /** A verifiable credential presented with the payment. Evaluated as a claim, not verified. */
  credential?: string | Record<string, unknown>;
  /** An explicit geography statement (jurisdiction code, residency claim, or geo-policy statement). */
  geography?: string;
  /** An explicit KYC statement (attestation reference, accreditation claim, or seller KYC policy). */
  kyc?: string;
}

export interface AcceptResult {
  accept: AcceptOption;
  status: AcceptStatus;
  reasons: string[];
  /** Present only when a `step_up` threshold produced this `review` (#414). */
  stepUp?: StepUpRequirement;
}

/**
 * One rule the evaluator actually executed, in the order it executed it.
 *
 * This is the evaluator's own transcript, not a reconstruction. A bundle that re-narrates a
 * verdict from the final reasons can describe a rule that never ran (the evaluator returns at
 * the first refusal); the only honest source for "what happened" is the code that decided.
 * `rule` is a stable identifier, `detail` is the evaluator's own sentence, and `accept_index`
 * ties a per-option step to the accept it judged.
 */
export type EvaluationStepOutcome = "pass" | "fail" | "review" | "skip" | "note";

export interface EvaluationStep {
  /** 1-based position in the transcript. */
  seq: number;
  rule: string;
  scope: "request" | "accept" | "result";
  outcome: EvaluationStepOutcome;
  detail: string;
  accept_index?: number;
}

/**
 * Whether a retried preflight was recognised as the same challenge (#444), and if not, why not.
 *
 * A verdict is a decision about *this* challenge under *this* policy. Re-asking with the same inputs
 * must not produce a second fresh `pay`; the reason token says whether the repeat check ran. The
 * tokens are stable identifiers, not sentences, so a caller can branch on them:
 *
 * - `"first_sight"` — no stored verdict for this challenge and scope; this result is fresh.
 * - `"repeat"` — the original verdict was returned, and `repeated: true` with its `as_of` are present.
 * - `"challenge_store_absent"` — no store was injected; behaviour is exactly the pre-#444 stateless one.
 * - `"challenge_store_unreadable"` — the store threw on lookup; the payment is evaluated fresh.
 * - `"challenge_store_write_failed"` — the fresh verdict could not be remembered; a later retry
 *   will not be recognised.
 * - `"challenge_salt_missing"` — a store was injected without a salt, so no key could be derived;
 *   behaviour is the stateless one. Never silently unsalted.
 * - `"challenge_digest_unavailable"` — the request could not be canonicalised into a digest; the
 *   verdict is still produced and the repeat check did not run.
 */
export interface RepeatCheck {
  /** True when a store answered the repeat question (whether hit or miss). */
  checked: boolean;
  /** A stable reason token, listed on `RepeatCheck` itself. */
  reason: string;
}

export interface EvaluateResult {
  decision: Decision;
  /**
   * Which agent the policy was narrowed for, when one was supplied.
   *
   * Without it, two agents with different caps produce two verdicts that look identical in a log —
   * the operator can see a refusal but not whose budget it was. Absent means the global policy
   * applied, which is a different fact and must not be guessed at.
   */
  agent?: string;
  selectedAccept?: AcceptOption;
  acceptResults: AcceptResult[];
  reasons: string[];
  summary: string;
  /**
   * The rules this call actually ran, in order. Present on every result, including the early
   * refusals, because an evidence bundle must be able to say why a request never reached rule 7.
   */
  steps: EvaluationStep[];
  dailyCapNote?: string;
  /**
   * The case a human is being asked to decide, present only on `review`.
   *
   * `pay` and `do_not_pay` already say what an agent can act on; a `review` says
   * "ask your human", and without this object it hands that human a verdict and
   * nothing else. The field names follow `docs/specs/review-packet/README.md`
   * where that study has them (`schema`, `amount`, `payee`, `decision`); the
   * study deliberately labels agent identity, request id, approval URL and
   * signature scope "proposed, no surface evidence", so they stay out rather
   * than being invented here.
   */
  packet?: ReviewPacket;
  /**
   * The step-up requirement when the selected `review` came from a policy `step_up` threshold (#414).
   *
   * It names the trigger, the threshold and the non-interactive answers the principal pre-authorised. It is not a
   * fourth verdict: `decision` is still `review`, and an integration that only knows `pay` / `review` /
   * `do_not_pay` loses nothing.
   */
  stepUp?: StepUpRequirement;
  /**
   * The category attestation that matched `policy.allowed_categories` (#1325, #1323), with its
   * provenance.
   *
   * `source` is `seller-declared` for a seller's manifest/directory field (or `third-party` for
   * a named outside attester) and the category is never labelled verified. Present only when the
   * policy declares allowed categories and the attestation passed.
   */
  category?: CategoryAttestation;
  /**
   * The canonical digest of the challenge this verdict was issued for (#444).
   *
   * Lowercase 64-hex, no `0x`. It covers the whole payment request — `x402Version`, every accept
   * (including `extra`) and the resource — so a different amount, asset, network, payee, timeout or
   * resource is a different digest by construction. It is **not** the receipt's `payment_digest`
   * (#443): that one covers only the five payment terms of one accept, while this covers the whole
   * request, so a changed resource or timeout is a different digest. One challenge, one digest.
   *
   * Present on results produced by `evaluateWithChallengeIdempotency()` (and by `evaluatePayment()`
   * when the caller passes a precomputed `challengeDigest`). Absent when nobody computed it — the
   * evaluator itself stays synchronous and cannot run WebCrypto's async digest.
   */
  challenge_digest?: string;
  /**
   * Present and `true` only when this result is the verdict already issued for this challenge.
   *
   * The body of the verdict (`decision`, `reasons`, `summary`, `acceptResults`, `steps`) is the
   * original result, not a re-evaluation. `as_of` says when it was first issued.
   */
  repeated?: true;
  /** ISO 8601 instant of the original verdict. Present only together with `repeated: true`. */
  as_of?: string;
  /**
   * Whether the retried-preflight check ran, and the stable reason token when it could not.
   * Present on results from `evaluateWithChallengeIdempotency()`; absent from raw `evaluatePayment()`.
   */
  repeat_check?: RepeatCheck;
}

/**
 * A small, human-readable case for a `review`.
 *
 * Kept flat on purpose: amount and payee and rule are what a person reads first,
 * then the two lists that stop them over-trusting the verdict, then the single
 * question. The `rule` string is the evaluator's own reason text, not a second
 * vocabulary, so it can be matched against `reasons` and `acceptResults[].reasons`.
 */
export interface ReviewPacket {
  schema: "paystage.review-packet.v1";
  amount: {
    value: string;
    symbol: string;
    atomic: string;
    share: {
      /** Which policy ceiling the share is measured against; null when none applies. */
      of: "max_amount" | "require_human_above" | "step_up.amount" | null;
      /** The denominator, named in the policy's own units; "unknown" when no cap applies. */
      denominator: string;
      /** amount / denominator as a percentage; "unknown" when there is no denominator. */
      ratio: string;
    };
  };
  payee: {
    address: string;
    network: string;
    asset: string;
    symbol: string;
    /** The `resource.url` host, when the challenge named one. */
    origin?: string;
  };
  rule: string;
  /** Present when this review is a step-up: which threshold fired and how it can be answered. */
  step_up?: StepUpRequirement;
  checked: string[];
  not_checked: string[];
  decision: {
    question: string;
    options: [string, string];
  };
}

export interface ReviewPacketOptions {
  /** Checks a host performed after the evaluator (for example network reputation). */
  checked?: string[];
  notChecked?: string[];
  /** Set when the host has already run the network checks, so they are not reported as skipped. */
  networkChecks?: boolean;
  /** Set when the evaluator's own verdict was `pay`, so every local rule did run before the host's extra check. */
  allRulesRan?: boolean;
  /** The step-up requirement, when the reason is a `step_up` threshold (#414). */
  stepUp?: StepUpRequirement;
  agentId?: string;
  paymentIdentifier?: string;
  /** Whether the replay check actually ran. False with an identifier means an earlier rule returned review. */
  paymentIdentifierChecked?: boolean;
  /**
   * Whether the catalogue comparison (#365) actually ran. Set only when an `expected` claim was supplied *and* the
   * accept reached the comparison, so `not_checked` never implies a comparison that an earlier refusal skipped.
   */
  expectedCompared?: boolean;
  /**
   * Replaces the default `Pay <amount> to <payee>?` question. Used when the review is about a catalogue mismatch:
   * asking "pay 0.05 USDC?" of a case whose point is "the catalogue said 0.011" hides the actual decision.
   */
  question?: string;
}

function eq(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** A reason produced by a `step_up` rule starts with its trigger id; keep that check in one place. */
function reasonIncludesStepUp(reason: string): boolean {
  return (
    reason.includes("step_up.amount") ||
    reason.includes("step_up.unknown_payee") ||
    reason.includes("step_up.first_payment")
  );
}

/**
 * `allowed_networks` entries are exact CAIP-2 ids, except `solana:*`, which is the wildcard
 * `@x402/svm` itself registers for v2 clients. An EVM entry always matches exactly.
 */
function networkMatches(allowed: string, actual: string): boolean {
  if (allowed === SVM_WILDCARD) return isSolanaNetwork(actual);
  return eq(allowed, actual);
}

/**
 * Solana base58 addresses are case-sensitive, so the EVM habit of lowercasing before comparing
 * would let two different mints or payees compare equal. EVM addresses keep their old,
 * case-insensitive behaviour.
 */
function addressEq(network: string, a: string, b: string): boolean {
  return isSolanaNetwork(network) ? a === b : eq(a, b);
}

type ExpectedField = "payTo" | "amount" | "network" | "asset";

interface ExpectedMismatch {
  field: ExpectedField;
  /** The evaluator's own sentence, naming both values; this is what lands in `reasons`. */
  reason: string;
}

/**
 * `actual / expected` as `4.5×`, rounded to one decimal place with integer math.
 *
 * One decimal is enough to see the war-tracker case (50 000 / 11 000 = 4.545… → 4.5×) and small enough that the
 * reason stays a sentence. A zero catalogue price has no multiple; saying so is honest, inventing infinity is not.
 */
function multiplePhrase(expected: bigint, actual: bigint): string {
  if (expected === 0n) return "the catalogue price is zero, so no multiple exists";
  const tenths = (actual * 20n + expected) / (2n * expected);
  const whole = tenths / 10n;
  const fraction = tenths % 10n;
  const multiple = fraction === 0n ? `${whole}×` : `${whole}.${fraction}×`;
  return `${multiple} the catalogue price`;
}

/**
 * Compare the challenge against the catalogue claim, field by field.
 *
 * Only fields the claim actually carries are compared. Payee and asset use `addressEq` so Solana base58 values stay
 * case-sensitive; network is an exact CAIP-2 id. An unparseable catalogue amount is a mismatch the evaluator cannot
 * measure rather than a pass, because a catalogue that cannot be read is not a catalogue that agreed.
 */
function expectedMismatches(
  accept: AcceptOption,
  expected: ExpectedClaim,
  amount: bigint,
): ExpectedMismatch[] {
  const mismatches: ExpectedMismatch[] = [];

  if (expected.payTo !== undefined && !addressEq(accept.network, expected.payTo, accept.payTo)) {
    mismatches.push({
      field: "payTo",
      reason: `catalogue payee ${expected.payTo} differs from challenge payee ${accept.payTo}`,
    });
  }

  if (expected.amount !== undefined) {
    let expectedAmount: bigint | undefined;
    try {
      expectedAmount = BigInt(expected.amount);
    } catch {
      expectedAmount = undefined;
    }
    if (expectedAmount === undefined) {
      mismatches.push({
        field: "amount",
        reason: `catalogue amount ${expected.amount} is not an atomic integer, so it cannot be compared with challenge amount ${accept.amount} atomic`,
      });
    } else if (expectedAmount !== amount) {
      mismatches.push({
        field: "amount",
        reason: `catalogue amount ${expected.amount} atomic differs from challenge amount ${accept.amount} atomic — the challenge asks ${multiplePhrase(expectedAmount, amount)}`,
      });
    }
  }

  if (expected.network !== undefined && !eq(expected.network, accept.network)) {
    mismatches.push({
      field: "network",
      reason: `catalogue network ${expected.network} differs from challenge network ${accept.network}`,
    });
  }

  if (expected.asset !== undefined && !addressEq(accept.network, expected.asset, accept.asset)) {
    mismatches.push({
      field: "asset",
      reason: `catalogue asset ${expected.asset} differs from challenge asset ${accept.asset}`,
    });
  }

  return mismatches;
}

/** One question for a person: the disagreement itself, not the challenge's amount. */
function expectedQuestion(accept: AcceptOption, expected: ExpectedClaim, amount: bigint): string {
  const mismatches = expectedMismatches(accept, expected, amount);
  return `Catalogue mismatch: ${mismatches.map((m) => m.reason).join("; ")}. Pay the challenge on its terms anyway?`;
}

/**
 * Find the allowed payee whose `substitutes` map authorises `payTo` (#1323).
 *
 * Only keys already in `allowed_pay_to` count; the schema refuses a map keyed on a payee the
 * policy does not allow, and the evaluator re-checks here so a hand-built policy cannot widen
 * the allow-list either.
 */
function substitutePrincipal(
  policy: Policy,
  network: string,
  payTo: string,
): string | undefined {
  if (policy.substitutes === undefined) return undefined;
  for (const [principal, standIns] of Object.entries(policy.substitutes)) {
    if (!policy.allowed_pay_to.some((allowed) => addressEq(network, allowed, principal))) continue;
    if (standIns.some((standIn) => addressEq(network, standIn, payTo))) return principal;
  }
  return undefined;
}

function findAsset(
  policy: Policy,
  network: string,
  assetAddress: string,
): Asset | undefined {
  // An entry with no `network` matches the address on any allowed network (#37); the network allow-list is what bounds which
  // networks are reachable, so this cannot widen the policy beyond what the operator listed.
  return policy.allowed_assets.find(
    (a) =>
      (a.network === undefined || networkMatches(a.network, network)) &&
      addressEq(network, a.address, assetAddress),
  );
}

type RecordStep = (step: Omit<EvaluationStep, "seq">) => void;

/**
 * The channel a `batch-settlement` accept names, if any, and the deposit hint it carries.
 * The x402 batch-settlement scheme settles per call with a cumulative EIP-712 voucher against
 * one deposit channel rather than a per-call transaction; the verdict has to say so and name
 * the channel instead of treating it as an exact transfer.
 */
function batchSettlementTerms(accept: AcceptOption): { channel: string | null; deposit: string | null } {
  const extra = accept.extra ?? {};
  const pick = (value: unknown): string | null =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : null;
  return {
    channel:
      pick(extra.channel) ??
      pick(extra.channelContract) ??
      pick(extra.channelId) ??
      pick(extra.contract) ??
      null,
    deposit: pick(extra.minDeposit) ?? pick(extra.depositAmount) ?? null,
  };
}

/**
 * The deposit a `batch-settlement` call moves out of the wallet, in atomic units.
 *
 * The challenge's `amount` is the per-call price, but the payer signs one ERC-3009 deposit for the
 * channel before any call is served. A policy ceiling applied to the per-call price would let a
 * $0.002 call debit a $0.02 deposit under a $0.005 cap. Return the announced deposit when it is
 * valid and at least the per-call amount; otherwise null (the per-call amount stays the policy base).
 */
function batchDepositAtomic(accept: AcceptOption): bigint | null {
  if (accept.scheme !== "batch-settlement") return null;
  const { deposit } = batchSettlementTerms(accept);
  if (deposit === null || !/^[0-9]+$/.test(deposit)) return null;
  const value = BigInt(deposit);
  if (value <= 0n) return null;
  try {
    if (value < BigInt(accept.amount)) return null;
  } catch {
    return null;
  }
  return value;
}

/** A claim is present only when it carries something; empty strings/objects are missing, not a pass. */
function claimPresent(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value as Record<string, unknown>).length > 0;
  return true;
}

/**
 * Which of the three settlement claims a regulated instrument still needs (#1272).
 *
 * A verifiable credential satisfies the rule on its own; otherwise both an explicit geography and
 * an explicit KYC statement are required. Every missing claim is named, so the review reason says
 * what the caller has to supply rather than a generic "not allowed".
 */
function missingSettlementClaims(claim: SecuritiesSettlementClaim | undefined): string[] {
  if (claimPresent(claim?.credential)) return [];
  const geography = claimPresent(claim?.geography);
  const kyc = claimPresent(claim?.kyc);
  if (geography && kyc) return [];
  const missing = ["credential"];
  if (!geography) missing.push("geography");
  if (!kyc) missing.push("KYC");
  return missing;
}

function evaluateAccept(
  accept: AcceptOption,
  policy: Policy,
  resource: PaymentResource | undefined,
  record: RecordStep,
  acceptIndex: number,
  svmPeer: SvmValidationPeer | null,
  expected: ExpectedClaim | undefined,
  history: PaymentHistory | undefined,
  payerAge: PayerAgeInput | undefined,
  mandate: MandateEvaluationInput | undefined,
  securitiesSettlement: SecuritiesSettlementClaim | undefined,
  now: Date | undefined,
): AcceptResult {
  const reasons: string[] = [];
  const pass = (rule: string, detail: string): void => {
    record({ rule, scope: "accept", accept_index: acceptIndex, outcome: "pass", detail });
  };
  const skip = (rule: string, detail: string): void => {
    record({ rule, scope: "accept", accept_index: acceptIndex, outcome: "skip", detail });
  };
  const deny = (rule: string, detail: string): AcceptResult => {
    reasons.push(detail);
    record({ rule, scope: "accept", accept_index: acceptIndex, outcome: "fail", detail });
    return { accept, status: "do_not_pay", reasons };
  };
  const hold = (rule: string, detail: string): AcceptResult => {
    reasons.push(detail);
    record({ rule, scope: "accept", accept_index: acceptIndex, outcome: "review", detail });
    return { accept, status: "review", reasons };
  };
  const stepUp = policy.step_up;
  const stepUpAnswers = stepUp?.answers ?? [...DEFAULT_STEP_UP_ANSWERS];
  const requirement = (trigger: StepUpTrigger, threshold: string): StepUpRequirement => ({
    schema: "paystage.step-up.v1",
    trigger,
    threshold,
    answers: stepUpAnswers,
    fallback: "human",
  });
  const holdStepUp = (rule: string, detail: string, req: StepUpRequirement): AcceptResult => {
    reasons.push(detail);
    record({ rule, scope: "accept", accept_index: acceptIndex, outcome: "review", detail });
    return { accept, status: "review", reasons, stepUp: req };
  };
  /** Whether the payer's own record includes this payee. Absent history is no evidence, so this is false. */
  const payeeSeen = (payee: string): boolean =>
    history?.payees.some((known) => addressEq(accept.network, known, payee)) ?? false;
  /** A missing count is no evidence of prior payments, so it reads as the cold start. */
  const firstPayment = (): boolean => history === undefined || history.paymentCount === 0;

  // Rule 2: network allowlist
  const networkAllowed = policy.allowed_networks.some((n) =>
    networkMatches(n, accept.network),
  );
  if (!networkAllowed) {
    return deny(
      "accept.network",
      `network ${accept.network} not in allowed_networks`,
    );
  }
  pass("accept.network", `network ${accept.network} is in allowed_networks`);

  // Rule 2.5: SVM requirement assertions. These are the four checks @x402/svm makes on a
  // payment requirement before it builds a payload. They run before the policy asset lookup
  // so a malformed Solana address is reported as `solana.asset`, not as "not in allowed_assets".
  const solana = isSolanaNetwork(accept.network);
  if (solana) {
    // Rule 2.5a: on Solana a missing or empty payTo gets its own refusal, "payTo is missing…", before
    // the SVM assertions. Without this the payee assertion interpolated the missing value and printed
    // `undefined` as the address (#1726).
    const payToValue = typeof accept.payTo === "string" ? accept.payTo.trim() : "";
    if (payToValue.length === 0) {
      return deny(
        "accept.payee_missing",
        "payTo is missing: the challenge named no payee address",
      );
    }
    if (svmPeer) {
      pass("solana.peer", SVM_PEER_PRESENT_DETAIL);
    } else {
      // An optional peer that is absent must not look like a check that passed. The
      // transcript says the built-in copy ran; the verdict still depends on all four rules.
      skip("solana.peer", SVM_PEER_ABSENT_DETAIL);
    }
    const svm = validateSolanaAccept(accept, svmPeer);
    for (const check of svm.assertions) pass(check.rule, check.detail);
    if (!svm.ok) return deny(svm.rule, svm.reason);
  }

  // Rule 3: asset must match allowed_assets with same network
  const asset = findAsset(policy, accept.network, accept.asset);
  if (!asset) {
    return deny(
      "accept.asset",
      `asset ${accept.asset} on ${accept.network} not in allowed_assets`,
    );
  }
  pass("accept.asset", `asset ${asset.symbol} at ${accept.asset} matched allowed_assets on ${accept.network}`);

  // Rule 4: amount is atomic
  let amount: bigint;
  try {
    amount = BigInt(accept.amount);
  } catch {
    return deny("accept.amount", `invalid atomic amount ${accept.amount}`);
  }
  pass("accept.amount", `atomic amount ${accept.amount} parsed`);

  if (accept.scheme === "batch-settlement") {
    const { channel, deposit } = batchSettlementTerms(accept);
    pass(
      "accept.scheme.batch_settlement",
      `batch-settlement names channel ${channel ?? "unstated"}` +
        `${deposit === null ? "" : ` with minimum deposit ${deposit} atomic`}; ` +
        "settlement is a cumulative voucher against the channel, not a per-call transaction",
    );
  }

  // The policy ceiling applies to what leaves the wallet: the channel deposit for batch-settlement,
  // otherwise the per-call amount. Every rule below compares `policyAmount`.
  const policyAmount = batchDepositAtomic(accept) ?? amount;

  /**
   * Rule 4.5: the mandate (#412). A scoped authority is checked before the policy's own ceiling so a
   * refusal names the mandate rule that failed rather than the looser policy cap behind it. The
   * mandate is an *additional* restriction: it can only narrow what the policy already allows.
   */
  if (mandate !== undefined) {
    const verdict = evaluateMandateScope(
      {
        mandate: mandate.mandate,
        ...(mandate.history === undefined ? {} : { history: mandate.history }),
        ...(mandate.revocations === undefined ? {} : { revocations: mandate.revocations }),
      },
      {
        amount: policyAmount.toString(),
        payee: accept.payTo,
        decimals: asset.decimals,
        ...(asset.symbol === undefined ? {} : { symbol: asset.symbol }),
      },
      now ?? new Date(),
    );
    if (!verdict.ok) return deny(`accept.mandate.${verdict.rule}`, verdict.reason);
    pass(
      "accept.mandate",
      `payment is inside mandate ${mandate.mandate.serial} (per_payment ${mandate.mandate.scope.per_payment}, window ${mandate.mandate.scope.window_amount}/${mandate.mandate.scope.window_seconds}s)`,
    );
  }

  // Rule 5: policy-level max_amount, only if asset symbol matches
  if (eq(policy.max_amount.asset, asset.symbol)) {
    // The ceiling is expressed in the unit of the asset this challenge actually matched —
    // NOT in `max_amount.decimals`. Those can disagree when a policy lists the same ticker
    // twice at different decimals, and a ceiling computed in one unit then compared against
    // an amount in another fails open: 400 tokens read as 0.04 against a 0.05 cap.
    // `max_amount.decimals` remains a parse-time cross-check; it must not define the unit.
    const maxAtomic = humanToAtomic(policy.max_amount.value, asset.decimals);
    if (policyAmount > maxAtomic) {
      return deny(
        "accept.max_amount",
        `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} exceeds max_amount ${policy.max_amount.value} ${policy.max_amount.asset}`,
      );
    }
    pass(
      "accept.max_amount",
      `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} is at or under max_amount ${policy.max_amount.value} ${policy.max_amount.asset}`,
    );
  } else {
    skip(
      "accept.max_amount",
      `max_amount not applied: the policy ceiling is denominated in ${policy.max_amount.asset}, the challenge asset is ${asset.symbol}`,
    );
  }

  // Rule 6: timeout
  if (accept.maxTimeoutSeconds > policy.max_timeout_seconds) {
    return deny(
      "accept.timeout",
      `maxTimeoutSeconds ${accept.maxTimeoutSeconds} exceeds policy max_timeout_seconds ${policy.max_timeout_seconds}`,
    );
  }
  pass(
    "accept.timeout",
    `maxTimeoutSeconds ${accept.maxTimeoutSeconds} is within policy max_timeout_seconds ${policy.max_timeout_seconds}`,
  );

  // Rule 1.5a: there has to be a payee at all. An empty or absent payTo is a challenge that never named who to
  // pay, which is a different fact from a malformed address and gets its own rule code. It also runs before the
  // shape check so the message can never be a character count of a value that is not there.
  const payToValue = String(accept.payTo ?? "");
  if (payToValue.length === 0) {
    return deny("accept.payee_missing", "payTo is missing: the challenge named no payee address");
  }
  pass("accept.payee_missing", `payTo is present (${payToValue.length} characters)`);

  if (!solana) {
    // Rule 1.5: the payee must be a 20-byte hex address.
    //
    // An external trading agent found this on our own example: `0x6160…3757e` has 41 hex characters, and the
    // evaluator answered `pay` because the string matched the allow-list as text. A malformed address is either a
    // typo or a swap, and money sent to it is unrecoverable — so it is a refusal with a named reason, not a match.
    //
    // The count is the value's own length. It used to be `length - 2`, which described a `0x` prefix that an empty
    // value does not have and printed "got -2" for the one input a caller most needs to understand.
    if (!ADDRESS_RE.test(payToValue)) {
      return deny(
        "accept.payee_shape",
        `invalid payTo address: expected 0x plus 40 hex characters, got ${payToValue.length}`,
      );
    }
    pass("accept.payee_shape", `payTo ${accept.payTo} is a 20-byte hex address`);

    // Rule 7a1: the zero address is a placeholder, not a payee and not a sink somebody chose (#1709, #1721).
    // It is in the nonReceivable list as a structural entry and stays there, but `isNonReceivable` and
    // `isKnownDrainer` never match it, so a zero payTo (api.cleave.fi, the top reported-income row, and
    // witan.markets all quote it) cannot be reported as "on a list". "Funds are destroyed" describes a burn
    // sentinel like 0x…dEaD and not a payee field that was never filled in; naming the placeholder is the
    // message a caller can act on.
    if (isZeroPayee(accept.payTo)) {
      return deny(
        "accept.payee_placeholder",
        `payTo ${accept.payTo} is the zero-address placeholder (no payable payee was provided)`,
      );
    }
    pass("accept.payee_placeholder", "payee is not the zero-address placeholder");

    // Rule 7a: known drainers — hard deny before unknown_payee review
    if (isKnownDrainer(accept.payTo)) {
      return deny("accept.known_drainer", "known drainer");
    }
    pass("accept.known_drainer", "payee is not on the known-drainer list");

    // Rule 7a2: non-receivable sinks. Separate from the drainer list because the fact is different — paying
    // 0x…dEaD destroys the funds, nobody steals them. Same verdict, truthful reason, and the published drainer
    // list stops claiming a burn address is a thief.
    if (isNonReceivable(accept.payTo)) {
      return deny(
        "accept.non_receivable",
        `non-receivable payee ${accept.payTo} (funds are destroyed, not received)`,
      );
    }
    pass("accept.non_receivable", "payee is not on the non-receivable list");

    // Rule 7b: OFAC sanctions. Separate from the drainer list because the reason for refusing is different —
    // a drainer takes your funds, a sanctioned address may make paying *you* the violation. Both are hard
    // denies, and the reason code says which list fired so a human can check the citation.
    if (SANCTIONED_ADDRESSES.has(String(accept.payTo).toLowerCase())) {
      return deny("accept.sanctions", "sanctioned address (OFAC SDN)");
    }
    pass("accept.sanctions", "payee is not on the OFAC SDN list");

    // Rule 7b2: Circle's on-chain USDC blacklist on Base (#369). Its own reason code because the fact is different:
    // Circle froze this address at its own contract, which is not an OFAC listing and must never be described as one.
    // A refusal that misstates its basis is worse than a narrower list. The corpus holds Base events only, so a payee
    // on another chain is skipped rather than "not matched" — the list cannot see that chain.
    if (accept.network.toLowerCase() === CIRCLE_BLACKLIST_NETWORK) {
      const circle = circleVerdict(accept.payTo);
      if (circle.refused) {
        return deny(
          "accept.payee_blacklisted_onchain",
          "Circle blacklisted this address on Base (eip155:8453 USDC Blacklisted event) — a contract-level freeze by the issuer, not an OFAC listing",
        );
      }
      if (circle.state === "unblacklisted" && circle.entry) {
        pass(
          "accept.payee_blacklisted_onchain",
          `Circle's latest on-chain event for this payee is UnBlacklisted at block ${circle.entry.blockNumber}` +
            `${circle.entry.since ? ` (${circle.entry.since.slice(0, 10)})` : ""} — the freeze was lifted, so it is not refused on that basis`,
        );
      } else {
        pass(
          "accept.payee_blacklisted_onchain",
          `payee is not in the covered range of Circle's Base USDC blacklist (blocks ${CIRCLE_COVERAGE_FROM} and later)`,
        );
      }
    } else {
      skip(
        "accept.payee_blacklisted_onchain",
        `the Circle USDC blacklist in this package holds Base (${CIRCLE_BLACKLIST_NETWORK}) events; it was not applied to this ${accept.network} payee`,
      );
    }
  } else {
    // The drainer and sanctions lists hold EVM addresses. Saying "no match" for a Solana payee
    // would claim a check that cannot see this chain, so the transcript records the skip.
    skip(
      "accept.known_drainer",
      "the known-drainer list holds EVM addresses; it was not applied to this Solana payee",
    );
    skip(
      "accept.non_receivable",
      "the non-receivable list holds EVM addresses; it was not applied to this Solana payee",
    );
    skip(
      "accept.sanctions",
      "the OFAC SDN list in this package holds EVM addresses; it was not applied to this Solana payee",
    );
    skip(
      "accept.payee_blacklisted_onchain",
      "the Circle USDC blacklist in this package holds Base (eip155:8453) EVM events; it was not applied to this Solana payee",
    );
    // Rule 7a2-SVM: Solana programs and mints pass the 32-byte base58 shape check but are not payable
    // wallets. Refused before the allowlist, so even a policy that lists one cannot turn it into `pay`.
    const placeholder = solanaNonPayeeFor(accept.payTo);
    if (placeholder) {
      return deny(
        "accept.payee_placeholder",
        `payTo ${placeholder.address} is the ${placeholder.label} — a Solana ${placeholder.kind} address, not a payable wallet`,
      );
    }
    pass("accept.payee_placeholder", "payee is not a known Solana program/mint placeholder");
  }

  // Rule 7: payee allowlist, with an explicit substitutes map (#1323).
  const directPayeeAllowed = policy.allowed_pay_to.some((p) =>
    addressEq(accept.network, p, accept.payTo),
  );
  const substituteFor = directPayeeAllowed
    ? undefined
    : substitutePrincipal(policy, accept.network, accept.payTo);
  if (!directPayeeAllowed && substituteFor === undefined) {
    if (policy.substitutes !== undefined) {
      // A substitutes policy authorises stand-ins by explicit map, not by review. Anything
      // outside the map is a substitution the principal did not authorise.
      return deny(
        "accept.substitutes",
        `payTo ${accept.payTo} is not in allowed_pay_to and not a stand-in in the policy's substitutes map — refusing a substitution outside the policy's map`,
      );
    }
    if (policy.unknown_payee === "deny") {
      return deny(
        "accept.payee_allowlist",
        `payTo ${accept.payTo} not in allowed_pay_to (deny)`,
      );
    }
    /**
     * An unknown payee is already a `review` under `unknown_payee: "review"`. When the policy configures
     * `step_up.unknown_payee`, that review becomes a step-up: the reason names the novelty threshold and the result
     * carries the principal's non-interactive answers. The decision is unchanged — still `review` — and a deny stays
     * a deny above; step-up can add attestation, never permission.
     */
    if (stepUp?.unknown_payee && !payeeSeen(accept.payTo)) {
      return holdStepUp(
        "accept.step_up.unknown_payee",
        `step_up.unknown_payee: payTo ${accept.payTo} is not in allowed_pay_to and the payer has no recorded payment to it — a new payee needs the principal's attestation`,
        requirement("step_up.unknown_payee", `0 recorded payments to ${accept.payTo}`),
      );
    }
    return hold(
      "accept.payee_allowlist",
      `payTo ${accept.payTo} not in allowed_pay_to (review)`,
    );
  }
  if (substituteFor !== undefined) {
    pass(
      "accept.substitutes",
      `payTo ${accept.payTo} is a mapped stand-in for allowed payee ${substituteFor}`,
    );
    pass(
      "accept.payee_allowlist",
      `payTo ${accept.payTo} is allowed as a substitute for ${substituteFor}`,
    );
  } else {
    pass("accept.payee_allowlist", `payTo ${accept.payTo} is in allowed_pay_to`);
  }

  /**
   * Rule 7b3: securities settlement (#1272).
   *
   * A challenge whose asset is a regulated instrument returns `review` unless the caller presents
   * a verifiable credential or explicit geography and KYC statements. It refuses nothing
   * automatically: the evaluator evaluates the claim, it does not verify identity. A non-regulated
   * asset produces neither a step nor a reason, so every existing verdict and transcript is
   * unchanged. Detection is the policy's `regulated: true` flag or the curated Base tokenized-stock
   * registry; either way the decision stays one of pay / review / do_not_pay, never a fourth verdict.
   *
   * Runs after the hard payee deny and before the allowlist `review` / step-up paths so a
   * securities-shaped challenge names the missing claim rather than the generic unknown-payee
   * review.
   */
  const assetIsRegulated = asset.regulated === true;
  const instrument = assetIsRegulated
    ? undefined
    : regulatedInstrumentFor(accept.network, accept.asset);
  if (assetIsRegulated || instrument !== undefined) {
    const label = instrument
      ? `${instrument.symbol} (${instrument.name})`
      : `${asset.symbol} at ${accept.asset}`;
    const missing = missingSettlementClaims(securitiesSettlement);
    if (missing.length > 0) {
      const missingList = missing.join(", ");
      return hold(
        "accept.securities_settlement",
        `securities settlement: ${label} is a regulated instrument and the claim is missing ${missingList} — present a verifiable credential or an explicit geography and KYC statement`,
      );
    }
    pass(
      "accept.securities_settlement",
      `securities settlement: ${label} is a regulated instrument and the settlement claim is present`,
    );
  }

  /**
   * Rule 7c2: the challenge agrees with what the catalogue claimed (#365).
   *
   * Run after the hard-denies and the allowlist — a drainer, a malformed address or an amount over `max_amount` is a
   * stronger refusal than a catalogue disagreement and must not be downgraded to `review`. A mismatch is `review`,
   * not `do_not_pay`: a provider may legitimately rotate its payee or change its price, and the honest case this
   * comparison exists to surface is exactly the one a person should be allowed to confirm.
   *
   * When no `expected` claim is supplied the rule does not run at all — not even a `skip` step — so a pre-#365
   * verdict is byte-identical.
   */
  if (expected !== undefined) {
    const mismatches = expectedMismatches(accept, expected, amount);
    if (mismatches.length > 0) {
      for (const mismatch of mismatches) {
        reasons.push(mismatch.reason);
        record({
          rule: `accept.expected.${mismatch.field}`,
          scope: "accept",
          accept_index: acceptIndex,
          outcome: "review",
          detail: mismatch.reason,
        });
      }
      return { accept, status: "review", reasons };
    }
    pass(
      "accept.expected",
      "challenge payee, amount, network and asset agree with every field the catalogue claim supplied",
    );
  }

  /**
   * Rule 7c: the payee matches the host's verified record, when we have one (#133 → #164).
   *
   * A challenge names both `resource` and `payTo`, and nothing ties them together: an endpoint can put any host in `resource` and
   * ask to be paid at an address it controls. When that host is one we have probed, a different payee is a fact worth stopping
   * for — `review`, not `do_not_pay`, because a provider may legitimately rotate its payee and refusing on rotation would punish
   * the honest case this registry exists to protect.
   */
  if (solana) {
    // The registry's records are EVM addresses. Comparing a base58 payee to one would produce a
    // `review` for every Solana payment, which is a false positive dressed as a safety check.
    skip(
      "accept.verified_payee",
      "the verified-payee registry holds EVM addresses; it was not compared to this Solana payee",
    );
  } else if (resource?.url) {
    let host: string | undefined;
    try {
      host = new URL(resource.url).host.toLowerCase();
    } catch {
      host = undefined;
    }
    if (host === undefined) {
      skip("accept.verified_payee", "resource.url is not a parseable URL, so there is no host to compare the payee against");
    } else {
      const verified = verifiedPayeeFor(host);
      if (verified && verified.payee !== String(accept.payTo).toLowerCase()) {
        return hold(
          "accept.verified_payee",
          `payTo ${accept.payTo} differs from the verified address for ${verified.host} (${verified.payee}, verified ${verified.verified_at ?? "undated"}) — the endpoint may be a clone, or the provider rotated its payee`,
        );
      }
      if (verified) {
        pass("accept.verified_payee", `payTo ${accept.payTo} matches the verified address for ${verified.host}`);
      } else {
        skip("accept.verified_payee", `no verified-payee record for ${host}`);
      }
    }
  } else {
    skip("accept.verified_payee", "the challenge has no resource.url, so there is no host to compare the payee against");
  }

  /**
   * Rule 7d: step_up — friction only where risk is (#414).
   *
   * Runs after the permission checks (a drainer, a sanctioned address or a payee outside a deny policy is still a
   * refusal) and before `require_human_above`, so a threshold that the principal can answer without a browser is
   * offered before the human-only path. Every reason starts with the trigger id, which is what makes the threshold
   * that fired legible in a log without a second vocabulary.
   */
  if (stepUp) {
    if (stepUp.amount_above) {
      const spec = stepUp.amount_above;
      if (!eq(spec.asset, asset.symbol)) {
        skip(
          "accept.step_up.amount",
          `step_up.amount_above not applied: the threshold is denominated in ${spec.asset}, the challenge asset is ${asset.symbol}`,
        );
      } else {
        const threshold = humanToAtomic(spec.value, spec.decimals);
        if (policyAmount > threshold) {
          return holdStepUp(
            "accept.step_up.amount",
            `step_up.amount: amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} exceeds step_up.amount_above ${spec.value} ${spec.asset}`,
            requirement("step_up.amount", `${spec.value} ${spec.asset}`),
          );
        }
        pass(
          "accept.step_up.amount",
          `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} is at or under step_up.amount_above ${spec.value} ${spec.asset}`,
        );
      }
    } else {
      skip("accept.step_up.amount", "no step_up.amount_above configured");
    }

    if (stepUp.first_payment_from_payer) {
      if (firstPayment()) {
        const recorded = history?.paymentCount ?? 0;
        return holdStepUp(
          "accept.step_up.first_payment",
          `step_up.first_payment: the payer has ${recorded} recorded settled payment${recorded === 1 ? "" : "s"} — the first payment needs the principal's attestation`,
          requirement("step_up.first_payment", `${recorded} prior settled payments from this payer`),
        );
      }
      pass(
        "accept.step_up.first_payment",
        `the payer has ${history!.paymentCount} recorded settled payments, so this is not its first`,
      );
    } else {
      skip("accept.step_up.first_payment", "no step_up.first_payment_from_payer configured");
    }

    if (stepUp.unknown_payee) {
      if (!payeeSeen(accept.payTo)) {
        const recorded = history?.payees.length ?? 0;
        return holdStepUp(
          "accept.step_up.unknown_payee",
          `step_up.unknown_payee: payTo ${accept.payTo} is not among the payer's ${recorded} recorded payees — the first payment to this payee needs the principal's attestation`,
          requirement("step_up.unknown_payee", `0 recorded payments to ${accept.payTo}`),
        );
      }
      pass(
        "accept.step_up.unknown_payee",
        `payTo ${accept.payTo} is in the payer's recorded payment history`,
      );
    } else {
      skip("accept.step_up.unknown_payee", "no step_up.unknown_payee configured");
    }
  }

  /**
   * Rule 7e: payer age (#409) — friction for a new payer, and only a signal.
   *
   * The caller resolves the payer's age from the payer-first-seen store; the age itself never
   * leaves this function. The reason and the transcript name the configured threshold, not the
   * payer's measured age, and no result field carries it.
   *
   * Unknown age is a deliberate **fail-open**: a missing store, an unreadable row or a caller that
   * did not wire the store means the rule is skipped. The lenient choice is the correct one here —
   * treating absent data as "new" would turn a store outage into a review on every payment, and the
   * rule is friction, not a refusal. It does mean the signal is absent exactly when the store is.
   */
  if (policy.payer_age) {
    const spec = policy.payer_age;
    if (!eq(spec.amount_above.asset, asset.symbol)) {
      skip(
        "accept.payer_age",
        `payer_age not applied: the threshold is denominated in ${spec.amount_above.asset}, the challenge asset is ${asset.symbol}`,
      );
    } else if (payerAge === undefined || !payerAge.known) {
      skip(
        "accept.payer_age",
        "payer age unknown: no store answer, so the payer-age rule was skipped (fail-open — a missing store must not turn every payment into a review)",
      );
    } else {
      // The threshold is read in the unit of the asset the challenge actually matched, not in
      // `amount_above.decimals`. Those can disagree when a policy lists the same ticker twice at
      // different decimals, and a threshold computed in the wrong unit fails open (a 0.50 cap read
      // at 18 decimals never fires). `amount_above.decimals` remains a parse-time precision check.
      const threshold = humanToAtomic(spec.amount_above.value, asset.decimals);
      if (policyAmount <= threshold) {
        pass(
          "accept.payer_age",
          `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} is at or under payer_age.amount_above ${spec.amount_above.value} ${spec.amount_above.asset}, so the payer's age does not change the verdict`,
        );
      } else if (payerAge.ageDays < spec.younger_than_days) {
        return hold(
          "accept.payer_age",
          `payer_age: payer first seen fewer than ${spec.younger_than_days} days ago and amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} exceeds payer_age.amount_above ${spec.amount_above.value} ${spec.amount_above.asset} — a new payer over the threshold needs review`,
        );
      } else {
        pass(
          "accept.payer_age",
          `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} exceeds payer_age.amount_above ${spec.amount_above.value} ${spec.amount_above.asset} but the payer is not younger than ${spec.younger_than_days} days, so it is not downgraded`,
        );
      }
    }
  }

  // Rule 8: require_human_above (theta). Over the threshold is `review`, never pay or refuse.
  //
  // The threshold is read in the unit of the asset the challenge actually matched — not in
  // `require_human_above.decimals`. Those can disagree when a policy lists the same ticker twice
  // at different decimals, and a threshold computed in the wrong unit fails open (a 0.50 cap read
  // at 18 decimals never fires). `require_human_above.decimals` is a parse-time cross-check.
  if (policy.require_human_above) {
    const spec = policy.require_human_above;
    if (!eq(spec.asset, asset.symbol)) {
      skip(
        "accept.require_human_above",
        `require_human_above not applied: the threshold is denominated in ${spec.asset}, the challenge asset is ${asset.symbol}`,
      );
    } else {
      const threshold = humanToAtomic(spec.value, asset.decimals);
      if (policyAmount > threshold) {
        return hold(
          "accept.require_human_above",
          `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} exceeds require_human_above ${spec.value} ${spec.asset}`,
        );
      }
      pass(
        "accept.require_human_above",
        `amount ${atomicToHuman(policyAmount, asset.decimals)} ${asset.symbol} is at or under require_human_above ${spec.value} ${spec.asset}`,
      );
    }
  } else {
    skip("accept.require_human_above", "no require_human_above configured, so no human threshold applied");
  }

  pass("accept.result", "all accept rules allowed this option");
  return { accept, status: "pay", reasons };
}

function amountOf(accept: AcceptOption): bigint {
  try {
    return BigInt(accept.amount);
  } catch {
    return BigInt(0);
  }
}

function cheapest(accepts: AcceptOption[]): AcceptOption | undefined {
  if (accepts.length === 0) return undefined;
  return [...accepts].sort((a, b) => {
    const da = amountOf(a);
    const db = amountOf(b);
    if (da < db) return -1;
    if (da > db) return 1;
    return a.maxTimeoutSeconds - b.maxTimeoutSeconds;
  })[0];
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
}

/** Rounded to two decimal places, without scientific notation and without a trailing `.00`. */
function percentOf(amount: bigint, cap: bigint): string {
  if (cap <= 0n) return "unknown";
  const basisPoints = (amount * 10000n + cap / 2n) / cap;
  const whole = basisPoints / 100n;
  const fraction = basisPoints % 100n;
  if (fraction === 0n) return `${whole}%`;
  return `${whole}.${fraction.toString().padStart(2, "0").replace(/0$/, "")}%`;
}

/**
 * The amount's share of the ceiling that actually applies to this challenge.
 *
 * `max_amount` and `require_human_above` are the two ceilings the evaluator
 * enforces with this asset; `daily_cap` is informational and is reported as not
 * checked in the packet rather than used to imply a remaining budget we do not
 * track. When the policy's `max_amount` is denominated in a different asset, the
 * evaluator skips it (rule 5), so the honest denominator is "unknown", not a
 * number computed in the wrong unit.
 */
function shareOfCap(
  policy: Policy,
  asset: Asset | undefined,
  amount: bigint,
  reason: string,
): ReviewPacket["amount"]["share"] {
  const symbol = asset?.symbol ?? policy.max_amount.asset;
  const decimals = asset?.decimals ?? policy.max_amount.decimals;
  const maxApplies = eq(policy.max_amount.asset, symbol);
  const stepUpFired =
    policy.step_up?.amount_above !== undefined && reason.includes("step_up.amount");
  const requireFired = policy.require_human_above !== undefined && reason.includes("require_human_above");

  if (stepUpFired && policy.step_up?.amount_above) {
    const cap = policy.step_up.amount_above;
    return {
      of: "step_up.amount",
      denominator: `${cap.value} ${cap.asset}`,
      ratio: percentOf(amount, humanToAtomic(cap.value, cap.decimals)),
    };
  }
  if (requireFired && policy.require_human_above) {
    const cap = policy.require_human_above;
    return {
      of: "require_human_above",
      denominator: `${cap.value} ${cap.asset}`,
      ratio: percentOf(amount, humanToAtomic(cap.value, decimals)),
    };
  }
  if (maxApplies) {
    return {
      of: "max_amount",
      denominator: `${policy.max_amount.value} ${policy.max_amount.asset}`,
      ratio: percentOf(amount, humanToAtomic(policy.max_amount.value, decimals)),
    };
  }
  return { of: null, denominator: "unknown", ratio: "unknown" };
}

/**
 * Build the case for a human from the same policy and accept the verdict was
 * computed from. Exported so a host that turns a `pay` into a `review` after an
 * extra check (the hosted API's reputation feed) can produce the same object
 * rather than a second, drifting packet.
 */
export function buildReviewPacket(
  policy: Policy,
  accept: AcceptOption,
  resource: PaymentResource | undefined,
  reason: string,
  options: ReviewPacketOptions = {},
): ReviewPacket {
  const asset = findAsset(policy, accept.network, accept.asset);
  const decimals = asset?.decimals ?? policy.max_amount.decimals;
  const symbol = asset?.symbol ?? policy.max_amount.asset;
  const amount = amountOf(accept);
  const human = atomicToHuman(amount, decimals);
  const origin = hostOf(resource?.url);
  const checked: string[] = [];
  const notChecked: string[] = [];

  // The evaluator returns at the first review rule, so a rule after the one that
  // fired did not run. Say so rather than reporting a check the verdict never
  // reached — the point of this list is to stop a person over-trusting it.
  const unknownPayeeReview = reason.includes("not in allowed_pay_to");
  const verifiedPayeeReview = reason.includes("differs from the verified address");
  const requireHumanReview = reason.includes("require_human_above");
  const stepUpReview = reasonIncludesStepUp(reason);
  /** A step-up that runs after the payee checks (rule 7d) did reach the verified-payee registry; the rule-7
   *  unknown-payee step-up returned before it. */
  const stepUpAfterPayeeReview = stepUpReview && !reason.includes("not in allowed_pay_to");
  const replayReview = reason.includes("payment_identifier");
  const expectedReview = reason.startsWith("catalogue ");
  const reachedVerifiedPayee =
    options.allRulesRan === true ||
    verifiedPayeeReview ||
    requireHumanReview ||
    stepUpAfterPayeeReview ||
    replayReview;
  const reachedRequireHuman = options.allRulesRan === true || requireHumanReview || replayReview;

  checked.push(`network: ${accept.network} is in allowed_networks`);
  checked.push(`asset: ${symbol} at ${accept.asset} matched allowed_assets`);
  checked.push(`amount: ${human} ${symbol} (${accept.amount} atomic) parsed and compared`);
  if (eq(policy.max_amount.asset, symbol)) {
    checked.push(`max_amount: ${human} ${symbol} is at or under ${policy.max_amount.value} ${policy.max_amount.asset}`);
  } else {
    notChecked.push(
      `max_amount: not applied — the policy ceiling is denominated in ${policy.max_amount.asset}, the challenge asset is ${symbol}`,
    );
  }
  checked.push(`timeout: ${accept.maxTimeoutSeconds}s is within max_timeout_seconds ${policy.max_timeout_seconds}`);
  const solana = isSolanaNetwork(accept.network);
  const directPayeeAllowed = policy.allowed_pay_to.some((p) =>
    addressEq(accept.network, p, accept.payTo),
  );
  const substituteFor = directPayeeAllowed
    ? undefined
    : substitutePrincipal(policy, accept.network, accept.payTo);
  const payeeAllowed = directPayeeAllowed || substituteFor !== undefined;
  if (solana) {
    checked.push(`SVM network: ${accept.network} is one of the three CAIP-2 networks @x402/svm accepts`);
    checked.push(`SVM asset: ${accept.asset} is a 32-byte base58 address (mint shape; existence and token program not checked)`);
    checked.push(`SVM payee: ${accept.payTo} is a 32-byte base58 address`);
    checked.push(`SVM amount: ${accept.amount} is an unsigned integer inside the SPL Token u64 range`);
    notChecked.push(
      "known-drainer, non-receivable, OFAC SDN and Circle Base blacklist: these lists hold EVM addresses, so they were not applied to this Solana payee",
    );
    notChecked.push(
      "mint existence and token program: not checked — the evaluator makes no RPC calls; @x402/svm reads the mint account before signing",
    );
    notChecked.push(
      "fee payer, compute budget, fee-payer isolation, inner transfers and smart-wallet limits: not checked — @x402/svm verifies these against a signed transaction, and a payment challenge contains none",
    );
    notChecked.push(
      "payee-vs-host verification: skipped — the verified-payee registry holds EVM addresses",
    );
    checked.push(
      payeeAllowed
        ? "payee allowlist: matched"
        : `payee allowlist: no match (unknown_payee=${policy.unknown_payee})`,
    );
  } else {
    checked.push(`payee shape: ${accept.payTo} is a 20-byte hex address`);
    checked.push("known-drainer, non-receivable and OFAC SDN lists: no match");
    if (accept.network.toLowerCase() === CIRCLE_BLACKLIST_NETWORK) {
      checked.push(
        `Circle USDC blacklist on Base: no match in the covered range (blocks ${CIRCLE_COVERAGE_FROM} and later)`,
      );
      notChecked.push(CIRCLE_BLACKLIST_NOT_CHECKED);
    } else {
      notChecked.push(
        `Circle USDC blacklist: holds Base (${CIRCLE_BLACKLIST_NETWORK}) events only, so it was not applied to this ${accept.network} payee`,
      );
    }
    checked.push(
      payeeAllowed
        ? "payee allowlist: matched"
        : `payee allowlist: no match (unknown_payee=${policy.unknown_payee})`,
    );

    if (origin) {
      if (reachedVerifiedPayee) {
        const verified = verifiedPayeeFor(origin);
        if (verified) {
          checked.push(`verified-payee registry: ${origin} is verified at ${verified.payee}`);
        } else {
          notChecked.push(`payee-vs-host verification: skipped — no verified record for ${origin}`);
        }
      } else {
        notChecked.push(
          `payee-vs-host verification: skipped — ${unknownPayeeReview ? "the payee allowlist (or its step-up)" : "an earlier rule"} returned review before the registry was consulted`,
        );
      }
    } else {
      notChecked.push(
        "payee-vs-host verification: skipped — the challenge has no resource.url, so there is no host to compare the payee against",
      );
    }
  }

  if (reason.startsWith("securities settlement:")) {
    checked.push("securities settlement: asset is a regulated instrument and the claim did not satisfy it");
    notChecked.push(
      "securities credential, geography and KYC: evaluated as claims only — the evaluator does not verify identity or credentials",
    );
  }

  if (options.expectedCompared) {
    notChecked.push(
      "catalogue trustworthiness: a matching catalogue is not an honest payee — it says the address is the one the catalogue meant, nothing about whether that address is trustworthy",
    );
  }

  if (policy.require_human_above && reachedRequireHuman) {
    const threshold = humanToAtomic(policy.require_human_above.value, policy.require_human_above.decimals);
    checked.push(
      `require_human_above: ${amount > threshold ? "crossed" : "not crossed"} at ${policy.require_human_above.value} ${policy.require_human_above.asset}`,
    );
  } else if (policy.require_human_above) {
    notChecked.push(
      `require_human_above: skipped — ${expectedReview ? "the catalogue comparison" : "an earlier payee rule"} returned review before the amount threshold was reached`,
    );
  } else {
    notChecked.push("require_human_above: not configured — no amount above which a human is required");
  }

  // Step-up (#414): only described when the policy configures it. Emitting a line for an absent rule would change
  // every pre-#414 packet, and the evaluator's existing baselines are pinned byte-for-byte. Each line says whether
  // the check ran: the evaluator returns at the first review, so a threshold after the one that fired must not be
  // reported as checked.
  if (policy.step_up) {
    const su = policy.step_up;
    const amountFired = reason.includes("step_up.amount");
    const unknownFired = reason.includes("step_up.unknown_payee");
    const firstFired = reason.includes("step_up.first_payment");
    const earlierReview = !stepUpReview;

    if (su.amount_above) {
      if (eq(su.amount_above.asset, symbol)) {
        const threshold = humanToAtomic(su.amount_above.value, su.amount_above.decimals);
        if (amountFired) {
          checked.push(
            `step-up amount: crossed at ${su.amount_above.value} ${su.amount_above.asset}`,
          );
        } else if (earlierReview) {
          notChecked.push(
            "step-up amount: not checked — an earlier rule returned review before the amount threshold",
          );
        } else {
          checked.push(
            `step-up amount: not crossed at ${su.amount_above.value} ${su.amount_above.asset}`,
          );
        }
      } else {
        notChecked.push(
          `step-up amount: not applied — the threshold is denominated in ${su.amount_above.asset}, the challenge asset is ${symbol}`,
        );
      }
    } else {
      notChecked.push("step-up amount: not configured");
    }

    if (su.unknown_payee) {
      if (unknownFired) {
        checked.push("step-up payee novelty: fired — the payer has no recorded payment to this payee");
      } else if (earlierReview) {
        notChecked.push(
          "step-up payee novelty: not checked — an earlier rule returned review before the novelty check",
        );
      } else {
        notChecked.push(
          "step-up payee novelty: not checked — an earlier step-up threshold returned review first",
        );
      }
    } else {
      notChecked.push("step-up payee novelty: not configured");
    }

    if (su.first_payment_from_payer) {
      if (firstFired) {
        checked.push("step-up first payment: fired — the payer has no recorded settled payment");
      } else if (earlierReview) {
        notChecked.push(
          "step-up first payment: not checked — an earlier rule returned review before the cold-start check",
        );
      } else {
        notChecked.push(
          "step-up first payment: not checked — an earlier step-up threshold returned review first",
        );
      }
    } else {
      notChecked.push("step-up first payment: not configured");
    }

    checked.push(
      `step-up answers: ${(su.answers ?? DEFAULT_STEP_UP_ANSWERS).join(", ")} — each answerable without a browser; human approval is the fallback`,
    );
    notChecked.push(
      "step-up attestation: not checked — the evaluator names the requirement; it does not verify the allowance, co-signature or auto-approve that answers it",
    );
  }

  // Payer age (#409): describe the rule only when the policy configures it. The measured age is not
  // printed here either — the packet says whether the rule fired, not how old the payer is.
  if (policy.payer_age) {
    if (reason.includes("payer_age:")) {
      checked.push(
        `payer age: a new payer over ${policy.payer_age.amount_above.value} ${policy.payer_age.amount_above.asset} (younger than ${policy.payer_age.younger_than_days} days)`,
      );
    } else {
      notChecked.push(
        "payer age: not checked — an earlier rule returned review before the payer-age rule; or the payer's age was unknown and the rule failed open",
      );
    }
  }

  if (policy.agents) {
    checked.push(`agent budget: ${options.agentId ? `applied for ${options.agentId}` : "per-agent overlay applied"}`);
  } else {
    notChecked.push("per-agent budget: not configured — the global policy applied");
  }

  const window = (policy as { time_window?: unknown }).time_window;
  if (window) {
    checked.push("time window: checked against the policy's allowed/blocked UTC hours");
  } else {
    notChecked.push("time window: skipped — no time_window configured, so the hour was not a factor");
  }

  if (options.paymentIdentifier) {
    if (options.paymentIdentifierChecked) {
      checked.push(
        `payment-identifier replay: ${replayReview ? "duplicate detected" : "first use of this id"}`,
      );
    } else {
      notChecked.push(
        "payment-identifier replay: skipped — an earlier rule returned review before the identifier was compared",
      );
    }
  } else {
    notChecked.push("payment-identifier replay: skipped — no payment_identifier supplied");
  }

  if (policy.daily_cap) {
    notChecked.push(
      `daily budget remaining: not checked — daily_cap ${policy.daily_cap.value} ${policy.daily_cap.asset} is informational and the evaluator keeps no cross-call history`,
    );
  } else {
    notChecked.push("daily budget remaining: unknown — the policy declares no daily_cap");
  }

  if (!options.networkChecks) {
    notChecked.push(
      "seller reputation and address-risk feed: not checked — the local evaluator makes no network calls",
    );
  }
  notChecked.push("transfer simulation: not checked — the evaluator does not simulate the transfer or its balance changes");
  notChecked.push(
    "agent identity, request id, approval URL and signature scope: omitted — proposed, no surface evidence in the review-packet study",
  );

  checked.push(...(options.checked ?? []));
  notChecked.push(...(options.notChecked ?? []));

  return {
    schema: "paystage.review-packet.v1",
    amount: {
      value: human,
      symbol,
      atomic: accept.amount,
      share: shareOfCap(policy, asset, amount, reason),
    },
    payee: {
      address: accept.payTo,
      network: accept.network,
      asset: accept.asset,
      symbol,
      ...(origin ? { origin } : {}),
    },
    rule: reason,
    ...(options.stepUp ? { step_up: options.stepUp } : {}),
    checked,
    not_checked: notChecked,
    decision: {
      question:
        options.question ?? `Pay ${human} ${symbol} to ${accept.payTo} on ${accept.network}?`,
      options: ["pay", "do_not_pay"],
    },
  };
}

/**
 * The subset of a mandate this evaluator reads (#412).
 *
 * Structural on purpose: `@paystage/preflight` keeps `@paystage/policy` as its only runtime
 * dependency, so a published preflight tarball stays installable before the mandate package is on
 * npm. The canonical implementation and the rule names live in `@paystage/mandate/evaluate.ts`; a
 * parity test in this package keeps the two from drifting.
 */
export interface MandateScopeLike {
  per_payment: string;
  window_amount: string;
  window_seconds: number;
  allowed_payees?: string[];
}

export interface MandateLike {
  v: number;
  serial: string;
  principal: string;
  agent: string;
  scope: MandateScopeLike;
  issued_at: string;
  expires_at: string;
  revocable: boolean;
}

export interface MandateSpendLike {
  amount: string;
  at: string;
  payee?: string;
}

export interface RevocationLike {
  v: number;
  serial: string;
  revoked_at: string;
}

export type MandateRuleLike = "per-payment" | "window" | "payee" | "expiry" | "revoked" | "malformed";

export type MandateScopeVerdict =
  | { ok: true; mandate: MandateLike }
  | { ok: false; rule: MandateRuleLike; reason: string };

export interface MandateEvaluationInput {
  mandate: MandateLike;
  /** Payments already settled inside the window, in the same asset and decimals. */
  history?: readonly MandateSpendLike[];
  /** Verified revocation statements naming this serial. */
  revocations?: readonly RevocationLike[];
}

/** EVM addresses are case-insensitive; Solana base58 is not. Keep the comparison identical to the mandate package. */
function mandatePayeeEq(a: string, b: string): boolean {
  if (a.startsWith("0x") && b.startsWith("0x")) return a.toLowerCase() === b.toLowerCase();
  return a === b;
}

/**
 * The four scope rules, in the same order and with the same reason strings as
 * `@paystage/mandate`'s `evaluateMandate()`.
 */
function evaluateMandateScope(
  input: MandateEvaluationInput,
  payment: { amount: string; payee: string; decimals: number; symbol?: string },
  now: Date,
): MandateScopeVerdict {
  const denied = (rule: MandateRuleLike, reason: string): MandateScopeVerdict => ({ ok: false, rule, reason });
  const { mandate } = input;
  const format = (atomic: bigint): string => {
    const human = atomicToHuman(atomic, payment.decimals);
    return payment.symbol === undefined ? human : `${human} ${payment.symbol}`;
  };

  if (mandate === null || typeof mandate !== "object") {
    return denied("malformed", "mandate.malformed: mandate is not an object");
  }
  if (mandate.scope === null || typeof mandate.scope !== "object") {
    return denied("malformed", "mandate.malformed: mandate carries no scope");
  }

  const expiresAt = Date.parse(mandate.expires_at);
  if (Number.isNaN(expiresAt)) {
    return denied("malformed", `mandate.malformed: expires_at is not a parseable timestamp: ${JSON.stringify(mandate.expires_at)}`);
  }
  if (now.getTime() > expiresAt) {
    const seconds = Math.round((now.getTime() - expiresAt) / 1000);
    return denied("expiry", `mandate.expiry: mandate expired ${seconds}s ago (${mandate.expires_at})`);
  }

  const revocation = (input.revocations ?? []).find((entry) => entry?.serial === mandate.serial);
  if (revocation !== undefined) {
    return denied("revoked", `mandate.revoked: revocation statement at ${revocation.revoked_at} names serial ${mandate.serial}`);
  }

  let amount: bigint;
  try {
    if (!/^\d+$/.test(payment.amount)) throw new Error("not an atomic integer");
    amount = BigInt(payment.amount);
  } catch {
    return denied("malformed", `mandate.malformed: payment amount ${JSON.stringify(payment.amount)} is not an atomic integer`);
  }

  if (mandate.scope.allowed_payees !== undefined) {
    if (!mandate.scope.allowed_payees.some((allowed) => mandatePayeeEq(allowed, payment.payee))) {
      return denied("payee", `mandate.payee: payee ${payment.payee} is not in the mandate's allowed_payees`);
    }
  }

  let perPayment: bigint;
  let windowAmount: bigint;
  try {
    perPayment = humanToAtomic(mandate.scope.per_payment, payment.decimals);
    windowAmount = humanToAtomic(mandate.scope.window_amount, payment.decimals);
  } catch (error) {
    return denied(
      "malformed",
      `mandate.malformed: the scope amount cannot be read at ${payment.decimals} decimals (${error instanceof Error ? error.message : String(error)})`,
    );
  }

  if (amount > perPayment) {
    return denied(
      "per-payment",
      `mandate.per-payment: amount ${format(amount)} exceeds per_payment ${mandate.scope.per_payment}${payment.symbol === undefined ? "" : ` ${payment.symbol}`}`,
    );
  }

  const cutoff = now.getTime() - mandate.scope.window_seconds * 1000;
  let spent = 0n;
  for (const entry of input.history ?? []) {
    const at = Date.parse(entry.at);
    if (Number.isNaN(at)) {
      return denied(
        "malformed",
        `mandate.malformed: spend history entry at ${JSON.stringify(entry.at)} is not a parseable timestamp, so the window cannot be computed`,
      );
    }
    if (at <= cutoff) continue;
    if (!/^\d+$/.test(entry.amount)) {
      return denied(
        "malformed",
        `mandate.malformed: spend history amount ${JSON.stringify(entry.amount)} is not an atomic integer`,
      );
    }
    spent += BigInt(entry.amount);
  }

  const total = spent + amount;
  if (total > windowAmount) {
    return denied(
      "window",
      `mandate.window: ${format(total)} in the last ${mandate.scope.window_seconds}s exceeds window_amount ${mandate.scope.window_amount}${payment.symbol === undefined ? "" : ` ${payment.symbol}`} (this payment ${format(amount)})`,
    );
  }

  return { ok: true, mandate };
}

export interface EvaluateOptions {
  /**
   * Which agent is asking. Required when the policy declares per-agent budgets:
   * a policy with agents must never fall back to the loosest rules in the file.
   */
  agentId?: string;
  /** Injectable clock, so a time-window test does not depend on when it runs. */
  now?: Date;
  /**
   * What the caller knows about this payer's payment history (#414).
   *
   * Required in practice for `step_up.unknown_payee` and `step_up.first_payment_from_payer`: the evaluator is
   * stateless and cannot invent the payer's past. When omitted, both novelty conditions are treated as unmet (every
   * payee is unseen, the payer has made no recorded payments), so the novelty step-ups fire rather than silently
   * passing — see `PaymentHistory`.
   */
  paymentHistory?: PaymentHistory;
  /**
   * The category attestation for this payment (#1325, K-01; #1323).
   *
   * The 402 challenge carries no category. A seller-declared category from a manifest or
   * directory record (or a named third-party attestation) is the attestation; a wallet's
   * observed facts are never substituted for it. Required when `policy.allowed_categories` is
   * configured: absent or unattested means the category is unknown, which the policy's
   * `category_action` sends to `review` or `deny`.
   */
  category?: CategoryAttestation;
  /**
   * What the caller established about when this payer was first seen (#409).
   *
   * Resolve it with `resolvePayerAge()` from `./payer-first-seen.js`; the evaluator never imports a
   * store or a database client. Omit it when the store is unavailable: unknown age is skipped, not
   * treated as new (the lenient fail-open — see `policy.payer_age`).
   */
  payerAge?: PayerAgeInput;
  /**
   * The settlement claim for a regulated instrument (#1272). Required for a `pay` when the asset is
   * a regulated instrument; absent/partial claims produce `review` naming which of credential,
   * geography or KYC is missing. The evaluator evaluates the claim, not the buyer's identity.
   */
  securitiesSettlement?: SecuritiesSettlementClaim;
  /**
   * The client-supplied payment identifier from the x402 payment-identifier extension.
   *
   * When present, a `pay` verdict for an identifier we have already approved inside the window becomes `review` instead. The evaluator is stateless by design, and that statelessness
   * is the gap: an agent that times out after `pay` and retries the same logical purchase gets a second approval for a payment that may already be authorised (#187, issue #228).
   */
  paymentIdentifier?: string;
  /** How long an identifier stays "already judged". Ten minutes covers retry loops; a rebuy is a new challenge or a new identifier. */
  dedupWindowMs?: number;
  /**
   * The optional `@x402/svm` exports, when the host has loaded them.
   *
   * `undefined` uses whatever `loadSvmPeer()` found (the built-in copy when absent); `null`
   * explicitly models an absent peer. An injected peer must expose the same two helpers.
   */
  svmPeer?: SvmValidationPeer | null;
  /**
   * What a catalogue or directory claims about this payment (#365).
   *
   * When absent, no comparison runs and the verdict is exactly the pre-#365 verdict. When present, every field the
   * claim supplies is compared against each accept, and a disagreement makes that accept `review` with a reason
   * naming both values — a catalogue payee that differs from the challenge payee is the failure this exists for.
   */
  expected?: ExpectedClaim;
  /**
   * A scoped, revocable authority to check the payment against (#412).
   *
   * When supplied, every accept must also be inside the mandate. A refusal names the rule that failed
   * (`per-payment`, `window`, `payee`, `expiry`, `revoked`) instead of a generic "outside mandate".
   * Verify the mandate's signature first: this evaluator is synchronous and does not do that.
   */
  mandate?: MandateEvaluationInput;
  /**
   * A precomputed canonical digest of the challenge (#444), echoed onto the verdict.
   *
   * The evaluator is synchronous and the digest needs WebCrypto's async SHA-256, so the caller
   * computes it with `challengeDigest(pr)` (or `evaluateWithChallengeIdempotency()`, which does
   * both). This is an echo, not a check: the evaluator does not verify that the digest matches
   * `pr`, because a duplicate hash of the same bytes would just repeat the same work. Pass only a
   * digest you derived from this exact request.
   */
  challengeDigest?: string;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/**
 * Identifiers this process has already turned into a `pay` verdict, with the time it happened.
 *
 * In memory and per process, deliberately: the evaluator holds no keys and talks to no network, so a shared store would make a security decision depend on a second service being up.
 * The cost is honest and belongs in LIMITS.md — a restart forgets, and on a hosted deployment each isolate has its own view.
 */
const approvedIdentifiers = new Map<string, number>();
export const DEFAULT_DEDUP_WINDOW_MS = 10 * 60 * 1000;

/** Test hook: the cache is process-wide, and a test that leaks state between cases is a test that will one day pass for the wrong reason. */
export function resetPaymentIdentifierCache(): void {
  approvedIdentifiers.clear();
}

export function evaluatePayment(
  pr: PaymentRequest,
  policy: Policy,
  options: EvaluateOptions = {},
): EvaluateResult {
  const steps: EvaluationStep[] = [];
  const record: RecordStep = (step) => {
    steps.push({ seq: steps.length + 1, ...step });
  };
  const evaluationTime = options.now ?? new Date();

  // Rule 0: per-agent budgets. Resolve first — every later rule must run against the
  // narrowed policy, not the global one, or a cheap agent could be judged by the
  // expensive agent's ceiling.
  const resolution = resolveAgentPolicy(policy, options.agentId);
  if (!resolution.ok) {
    record({
      rule: "agent.resolve",
      scope: "request",
      outcome: "fail",
      detail: resolution.reason,
    });
    return {
      decision: "do_not_pay",
      acceptResults: [],
      reasons: [resolution.reason],
      summary: "Agent identity could not be resolved against the policy.",
      steps,
      ...(options.agentId !== undefined ? { agent: options.agentId } : {}),
    };
  }
  const effective = resolution.policy;
  const agent = options.agentId;
  record({
    rule: "agent.resolve",
    scope: "request",
    outcome: "pass",
    detail:
      agent !== undefined
        ? `agent ${agent} resolved to its narrowed policy`
        : "global policy applied (no per-agent overlay)",
  });
  // Rule 0.5: time windows. Policy-wide, not per-accept — the hour does not depend on which payment you choose.
  const window = (effective as { time_window?: { allowed_hours_utc?: [number, number]; blocked_hours_utc?: [number, number] } })
    .time_window;
  if (window) {
    const hour = evaluationTime.getUTCHours();
    // Half-open, and wrapping when end <= start: [22, 6] means 22:00–05:59 UTC.
    const inRange = ([startH, endH]: [number, number]): boolean =>
      startH <= endH ? hour >= startH && hour < endH : hour >= startH || hour < endH;
    const denied =
      (window.allowed_hours_utc !== undefined && !inRange(window.allowed_hours_utc)) ||
      (window.blocked_hours_utc !== undefined && inRange(window.blocked_hours_utc));
    if (denied) {
      const [startH, endH] = (window.allowed_hours_utc ?? window.blocked_hours_utc) as [number, number];
      const pad = (n: number) => String(n).padStart(2, "0");
      record({
        rule: "request.time_window",
        scope: "request",
        outcome: "fail",
        detail: `outside allowed hours: policy permits ${pad(startH)}:00–${pad(endH)}:00 UTC, now ${pad(hour)}:00 UTC`,
      });
      return {
        decision: "do_not_pay",
        acceptResults: [],
        reasons: [`outside allowed hours: policy permits ${pad(startH)}:00–${pad(endH)}:00 UTC, now ${pad(hour)}:00 UTC`],
        summary: "Payment refused: outside the policy's time window.",
        steps,
      };
    }
    record({
      rule: "request.time_window",
      scope: "request",
      outcome: "pass",
      detail: `hour ${String(hour).padStart(2, "0")}:00 UTC is inside the policy's time window`,
    });
  } else {
    record({
      rule: "request.time_window",
      scope: "request",
      outcome: "skip",
      detail: "no time_window configured, so the hour was not a factor",
    });
  }

  // Rule 0.6: valid_from (#1323, W-02). A policy is not in force before its start instant.
  // No step is emitted when the field is absent, so policies that predate it keep their
  // byte-identical transcripts.
  if (effective.valid_from !== undefined) {
    const validFromMs = Date.parse(effective.valid_from);
    const nowMs = evaluationTime.getTime();
    if (Number.isNaN(validFromMs) || nowMs < validFromMs) {
      const detail = Number.isNaN(validFromMs)
        ? `policy valid_from ${JSON.stringify(effective.valid_from)} is not a parseable timestamp`
        : `policy is not yet valid: valid_from ${effective.valid_from} is after now ${evaluationTime.toISOString()}`;
      record({ rule: "request.valid_from", scope: "request", outcome: "fail", detail });
      return {
        decision: "do_not_pay",
        acceptResults: [],
        reasons: [detail],
        summary: "Payment refused: the policy is not yet valid.",
        steps,
      };
    }
    record({
      rule: "request.valid_from",
      scope: "request",
      outcome: "pass",
      detail: `policy valid_from ${effective.valid_from} has passed at ${evaluationTime.toISOString()}`,
    });
  }

  // Rule 1: malformed
  if (!pr || pr.x402Version !== 2) {
    record({
      rule: "request.version",
      scope: "request",
      outcome: "fail",
      detail: `unsupported x402Version ${pr?.x402Version}`,
    });
    return {
      decision: "do_not_pay",
      acceptResults: [],
      reasons: [`unsupported x402Version ${pr?.x402Version}`],
      summary: "Payment request is malformed or unsupported version.",
      steps,
    };
  }
  record({
    rule: "request.version",
    scope: "request",
    outcome: "pass",
    detail: "x402Version is 2",
  });
  if (!Array.isArray(pr.accepts) || pr.accepts.length === 0) {
    record({
      rule: "request.accepts",
      scope: "request",
      outcome: "fail",
      detail: "no accepts in payment request",
    });
    return {
      decision: "do_not_pay",
      acceptResults: [],
      reasons: ["no accepts in payment request"],
      summary: "Payment request has no acceptable payment options.",
      steps,
    };
  }
  record({
    rule: "request.accepts",
    scope: "request",
    outcome: "pass",
    detail: `${pr.accepts.length} accept option(s) to evaluate`,
  });

  // Rule 1.5: required_terms (#1323, A). Every term must appear in the 402 description. No
  // step is emitted when the field is absent, preserving pre-#1323 transcripts byte for byte.
  if (effective.required_terms !== undefined) {
    const terms = effective.required_terms;
    const description = pr.resource?.description;
    if (typeof description !== "string" || description.length === 0) {
      const detail = `required_terms: the 402 resource has no description, so required term${terms.length === 1 ? "" : "s"} ${terms.map((term) => JSON.stringify(term)).join(", ")} cannot be matched`;
      record({ rule: "request.required_terms", scope: "request", outcome: "fail", detail });
      return {
        decision: "do_not_pay",
        acceptResults: [],
        reasons: [detail],
        summary: "Payment refused: the 402 description is missing required terms.",
        steps,
      };
    }
    const lowerDescription = description.toLowerCase();
    const missing = terms.filter((term) => !lowerDescription.includes(term.toLowerCase()));
    if (missing.length > 0) {
      const detail = `required_terms: the 402 description does not include required term${missing.length === 1 ? "" : "s"} ${missing.map((term) => JSON.stringify(term)).join(", ")}`;
      record({ rule: "request.required_terms", scope: "request", outcome: "fail", detail });
      return {
        decision: "do_not_pay",
        acceptResults: [],
        reasons: [detail],
        summary: "Payment refused: the 402 description does not carry the policy's required terms.",
        steps,
      };
    }
    record({
      rule: "request.required_terms",
      scope: "request",
      outcome: "pass",
      detail: `the 402 description includes every required term (${terms.join(", ")})`,
    });
  }

  // Rule 1.6: allowed_categories (#1325, K-01; #1323). The category must be a seller-declared (or
  // explicitly third-party) attestation; the evaluator never infers it from the payee's wallet.
  // `category_action` decides whether an undeclared, unattested or disallowed category is
  // `deny` (default) or `review`.
  let attestedCategory: CategoryAttestation | undefined;
  let categoryReviewReason: string | undefined;
  if (effective.allowed_categories !== undefined) {
    const allowed = effective.allowed_categories;
    const action = effective.category_action ?? "deny";
    const rejectCategory = (detail: string): EvaluateResult | undefined => {
      record({
        rule: "request.category",
        scope: "request",
        outcome: action === "deny" ? "fail" : "review",
        detail,
      });
      if (action === "deny") {
        return {
          decision: "do_not_pay",
          acceptResults: [],
          reasons: [detail],
          summary: "Payment refused: the category is undeclared or not allowed.",
          steps,
        };
      }
      categoryReviewReason = detail;
      return undefined;
    };

    const checked = validateCategoryAttestation(options.category);
    if (!checked.ok) {
      const detail =
        options.category === undefined
          ? `category unattested: policy allowed_categories (${allowed.join(", ")}) requires an attested category and none was supplied — a wallet's observed facts are not the category of the purchase`
          : `category unattested: ${checked.reason} — a wallet's observed facts are not the category of the purchase`;
      const early = rejectCategory(detail);
      if (early !== undefined) return early;
    } else if (!allowed.some((entry) => eq(entry, checked.attestation.category))) {
      const detail =
        `category "${checked.attestation.category}" is ${categoryProvenanceText(checked.attestation)} ` +
        `and is not in allowed_categories (${allowed.join(", ")})`;
      const early = rejectCategory(detail);
      if (early !== undefined) return early;
    } else {
      attestedCategory = checked.attestation;
      record({
        rule: "request.category",
        scope: "request",
        outcome: "pass",
        detail:
          `category "${checked.attestation.category}" is ${categoryProvenanceText(checked.attestation)} ` +
          `and matches allowed_categories (${allowed.join(", ")})`,
      });
    }
  }

  const svmPeer =
    options.svmPeer === undefined ? currentSvmPeer() : options.svmPeer;
  const acceptResults = pr.accepts.map((a, index) =>
    evaluateAccept(
      a,
      effective,
      pr.resource,
      record,
      index,
      svmPeer,
      options.expected,
      options.paymentHistory,
      options.payerAge,
      options.mandate,
      options.securitiesSettlement,
      options.now,
    ),
  );

  const payAccepts = acceptResults
    .filter((r) => r.status === "pay")
    .map((r) => r.accept);
  const reviewAccepts = acceptResults
    .filter((r) => r.status === "review")
    .map((r) => r.accept);

  let decision: Decision;
  let selectedAccept: AcceptOption | undefined;
  /** The exact evaluator reason that made this a review; it becomes `packet.rule`. */
  let reviewReason: string | undefined;
  if (payAccepts.length > 0) {
    decision = "pay";
    selectedAccept = cheapest(payAccepts);
  } else if (reviewAccepts.length > 0) {
    decision = "review";
    selectedAccept = cheapest(reviewAccepts);
    reviewReason = acceptResults.find((r) => r.accept === selectedAccept)?.reasons[0];
  } else {
    decision = "do_not_pay";
  }
  // A category review is a policy instruction: it turns a would-be `pay` into `review`, while a
  // hard `do_not_pay` from an accept rule is not weakened.
  if (categoryReviewReason !== undefined) {
    if (decision === "pay") {
      decision = "review";
      selectedAccept = cheapest(payAccepts);
    }
    if (decision !== "do_not_pay") reviewReason = categoryReviewReason;
  }
  const selectedIndex = selectedAccept
    ? acceptResults.findIndex((r) => r.accept === selectedAccept)
    : -1;
  /**
   * The step-up requirement travels with the selected review, if that review was a step-up. It never changes the
   * verdict: `decision` remains `review`, and this is the machine-readable form of the threshold that fired.
   */
  const selectedStepUp =
    decision === "review" && selectedIndex >= 0 ? acceptResults[selectedIndex]?.stepUp : undefined;
  record({
    rule: "result.select",
    scope: "result",
    outcome: "note",
    detail:
      selectedIndex >= 0
        ? `accept #${selectedIndex} selected from the ${decision === "pay" ? "pay" : "review"}-tier options (cheapest first)`
        : "no accept option reached pay or review",
  });

  const reasons: string[] = [];
  if (categoryReviewReason !== undefined) reasons.push(categoryReviewReason);
  for (const r of acceptResults) {
    for (const reason of r.reasons) reasons.push(reason);
  }

  // Rule 9: daily_cap note only
  let dailyCapNote: string | undefined;
  if (policy.daily_cap) {
    dailyCapNote = `daily_cap ${policy.daily_cap.value} ${policy.daily_cap.asset} (informational only)`;
    record({
      rule: "result.daily_cap",
      scope: "result",
      outcome: "skip",
      detail: `${dailyCapNote}; the evaluator keeps no cross-call history`,
    });
  } else {
    record({
      rule: "result.daily_cap",
      scope: "result",
      outcome: "skip",
      detail: "no daily_cap declared; remaining daily budget is unknown",
    });
  }

  /**
   * Rule 11.5: a retried preflight is not a second approval.
   *
   * Only a `pay` is downgraded: repeating a refusal or a review changes nothing, and those verdicts are the ones an agent should be free to re-ask. The identifier is checked *before*
   * the summary is written so the human-readable line and the decision cannot disagree.
   */
  const identifier = options.paymentIdentifier?.trim();
  let replayChecked = false;
  if (identifier && decision === "pay") {
    replayChecked = true;
    if (identifier.length > 128) {
      decision = "review";
      reviewReason = `payment_identifier is ${identifier.length} characters — refusing to cache a value that long; ask again with a stable, short id`;
      reasons.push(reviewReason);
      record({
        rule: "result.payment_identifier",
        scope: "result",
        outcome: "review",
        detail: reviewReason,
      });
    } else {
      const at = (options.now ?? new Date()).getTime();
      const window = options.dedupWindowMs ?? DEFAULT_DEDUP_WINDOW_MS;
      const seenAt = approvedIdentifiers.get(identifier);
      if (seenAt !== undefined && at - seenAt < window) {
        const seconds = Math.max(0, Math.round((at - seenAt) / 1000));
        decision = "review";
        reviewReason = `payment_identifier ${identifier} already produced a pay verdict ${seconds}s ago (window ${Math.round(window / 1000)}s) — a retried preflight is not a second approval`;
        reasons.push(reviewReason);
        record({
          rule: "result.payment_identifier",
          scope: "result",
          outcome: "review",
          detail: reviewReason,
        });
      } else {
        record({
          rule: "result.payment_identifier",
          scope: "result",
          outcome: "pass",
          detail: `first use of payment_identifier ${identifier} inside the ${Math.round(window / 1000)}s window`,
        });
        approvedIdentifiers.set(identifier, at);
        // Prune inside the same call: an unbounded map is a memory leak with a security name.
        for (const [key, when] of approvedIdentifiers) {
          if (at - when >= window) approvedIdentifiers.delete(key);
        }
      }
    }
  } else if (identifier) {
    record({
      rule: "result.payment_identifier",
      scope: "result",
      outcome: "skip",
      detail: `payment_identifier ${identifier} was not compared because the verdict was already ${decision}`,
    });
  } else {
    record({
      rule: "result.payment_identifier",
      scope: "result",
      outcome: "skip",
      detail: "no payment_identifier supplied",
    });
  }

  // Rule 12: summary
  let summary: string;
  if (selectedAccept) {
    const asset = findAsset(
      policy,
      selectedAccept.network,
      selectedAccept.asset,
    );
    const decimals = asset?.decimals ?? policy.max_amount.decimals;
    const human = atomicToHuman(BigInt(selectedAccept.amount), decimals);
    const symbol = asset?.symbol ?? policy.max_amount.asset;
    if (selectedAccept.scheme === "batch-settlement") {
      const { channel, deposit } = batchSettlementTerms(selectedAccept);
      summary =
        `Decision: ${decision}. Selected ${human} ${symbol} on ${selectedAccept.network} to ${selectedAccept.payTo} ` +
        `via batch-settlement channel ${channel ?? "unstated"}` +
        `${deposit === null ? "" : ` (minimum deposit ${deposit} atomic)`}; ` +
        "settlement is a cumulative voucher, not a per-call transaction.";
    } else {
      summary = `Decision: ${decision}. Selected ${human} ${symbol} on ${selectedAccept.network} to ${selectedAccept.payTo}.`;
    }
  } else {
    summary = `Decision: ${decision}. No acceptable payment option.`;
  }
  record({
    rule: "result.verdict",
    scope: "result",
    outcome: decision === "pay" ? "pass" : decision === "review" ? "review" : "fail",
    detail: summary,
  });

  // Rule 13: the case for a human, on `review` only. A `pay` is for the agent and a
  // `do_not_pay` already carries the reasons it was refused; neither needs a packet,
  // and attaching one would make the three verdicts look interchangeable.
  //
  // The catalogue rule runs after the payee allowlist, so a selected accept that passed that
  // allowlist is the only one where the comparison actually ran. Computing that here keeps the
  // packet's `not_checked` honest when an earlier rule returned review.
  const expectedReachedSelected =
    options.expected !== undefined &&
    selectedAccept !== undefined &&
    effective.allowed_pay_to.some((p) => addressEq(selectedAccept.network, p, selectedAccept.payTo));
  const catalogueQuestion =
    decision === "review" &&
    selectedAccept !== undefined &&
    options.expected !== undefined &&
    expectedReachedSelected &&
    expectedMismatches(selectedAccept, options.expected, amountOf(selectedAccept)).length > 0
      ? expectedQuestion(selectedAccept, options.expected, amountOf(selectedAccept))
      : undefined;
  const packet =
    decision === "review" && selectedAccept
      ? buildReviewPacket(
          effective,
          selectedAccept,
          pr.resource,
          reviewReason ?? reasons[0] ?? "review",
          {
            ...(agent !== undefined ? { agentId: agent } : {}),
            ...(identifier !== undefined ? { paymentIdentifier: identifier } : {}),
            paymentIdentifierChecked: replayChecked,
            ...(expectedReachedSelected ? { expectedCompared: true } : {}),
            ...(catalogueQuestion !== undefined ? { question: catalogueQuestion } : {}),
            ...(selectedStepUp ? { stepUp: selectedStepUp } : {}),
          },
        )
      : undefined;

  return {
    decision,
    ...(agent !== undefined ? { agent } : {}),
    selectedAccept,
    acceptResults,
    reasons,
    summary,
    steps,
    dailyCapNote,
    ...(selectedStepUp ? { stepUp: selectedStepUp } : {}),
    ...(attestedCategory !== undefined ? { category: attestedCategory } : {}),
    ...(packet ? { packet } : {}),
    ...(options.challengeDigest !== undefined
      ? { challenge_digest: options.challengeDigest }
      : {}),
  };
}
