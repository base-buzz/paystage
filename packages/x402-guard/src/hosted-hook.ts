/**
 * The gate as an `@x402/core` client hook, backed by the **hosted** evaluator.
 *
 * `paystageClientHook` (./client-hook.ts) decides locally, from the caller's policy. That is the right
 * default — a policy check belongs in the caller's process — but it cannot reach what only the hosted
 * service can: `seller_reputation` (domain and certificate age), the maintained payee lists and the
 * address-risk feed. This hook posts the challenge to `POST /v1/evaluate_mcp_payment` and turns the
 * answer into the same seam.
 *
 * ## A network answer is only trustworthy if the receipt is
 *
 * The hosted API returns its verdict *plus a signed receipt*. A hook that reads the JSON `decision`
 * and ignores the receipt is trusting the TLS connection and whatever produced the response — a proxy,
 * a cached body, a compromised host. So the receipt is verified with `@paystage/receipt-verify` before
 * the verdict is acted on, against the **exact terms of the requirement being signed**:
 *
 *   - signature      ES256 over the canonical receipt payload, key selected by `kid` from the JWKS
 *   - amount         the atomic amount the challenge asks for
 *   - payee          the `payTo` the challenge names
 *   - asset          the token contract the challenge names
 *   - network        the CAIP-2 network the challenge names
 *   - expiry         the receipt's `expires_at` must exist and not have passed
 *
 * A receipt that fails any of those is not a weaker approval; it is a refusal (`receipt_mismatch`).
 *
 * ## Refusal codes, and why they are only two
 *
 * - `gate_unreachable` — timeout, network error, non-2xx, a body that is not JSON, a body that is not a
 *   verdict, or a receipt that cannot be checked because the issuer's key cannot be fetched.
 * - `receipt_mismatch` — a receipt that is present but does not cover these exact terms (bad signature,
 *   wrong amount/payee/asset/network, no expiry, expired, or a decision different from the response's).
 *
 * There is no third failure path: a broken network, a broken server and a broken receipt all end in
 * `{ abort: true, reason }`, never in an allow. The local hook keeps its own reason vocabulary
 * (`paystage_*`) because its rules are different; these two names describe failures of *the hosted
 * path itself*, and the rule the hosted evaluator fired is carried after the colon.
 */

import type { x402Client } from "@x402/core/client";
import { verifyReceipt, type ReceiptLike } from "@paystage/receipt-verify";

/** The default hosted evaluator. Override `endpoint` for a self-hosted deployment or a test. */
export const DEFAULT_HOSTED_EVALUATE_URL = "https://api.paystage.xyz/v1/evaluate_mcp_payment";

/**
 * The hook type `@x402/core` registers: `x402Client["onBeforePaymentCreation"]` takes this function.
 *
 * Spelled as `Parameters<Parameters<x402Client["onBeforePaymentCreation"]>[0]>[0]` in the comment
 * because that is the honest derivation: `onBeforePaymentCreation` itself is the *registration*
 * method, whose first parameter is the hook, and the hook's first parameter is the context core
 * passes. Typing the returned function with the registration method's first parameter instead would
 * describe a function that takes a hook, which is not what core calls.
 */
type RegisteredBeforePaymentCreationHook = Parameters<x402Client["onBeforePaymentCreation"]>[0];

/** Exactly the argument `@x402/core` passes a registered `onBeforePaymentCreation` hook. */
export type HostedPaymentCreationContext = Parameters<RegisteredBeforePaymentCreationHook>[0];

/** The shape the registration accepts; `hostedVerdictHook` returns a function of this type. */
export type HostedBeforePaymentCreationHook = RegisteredBeforePaymentCreationHook;

export interface HostedVerdictRecord {
  verdict: "pay" | "review" | "do_not_pay";
  reasonCodes: string[];
  payTo?: string;
  at: string;
}

export interface HostedVerdictHookOptions {
  /** Policy document (same schema as `@paystage/policy`/`evaluate_mcp_payment`). Sent with the challenge. */
  policy: unknown;
  /** Override the hosted evaluator URL. */
  endpoint?: string;
  /** Optional agent id carried to the hosted evaluator (per-agent budgets, repeat checks). */
  agentId?: string;
  /**
   * `pay` lets a `review` verdict proceed; every other value (the default) refuses it.
   *
   * Unlike the local hook, the default is **refuse**: the hosted verdict is a network answer, and a
   * network answer should not spend money by default.
   */
  onReview?: "pay" | "refuse";
  /** Abort the HTTP request after this many milliseconds. Default 10_000. */
  timeoutMs?: number;
  /** Fetch used for both the evaluation POST and the JWKS lookup; injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Override the receipt JWKS URL (defaults to the published PayStage key set). */
  keyUrl?: string;
  /** Injectable clock for expiry checks. */
  now?: Date;
  /** Called with every decision, including refusals, mirroring the local `paystageClientHook`. */
  onVerdict?: (verdict: HostedVerdictRecord) => void;
}

export type HostedHookOutcome = void | { abort: true; reason: string };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Ask the hosted evaluator, verify its receipt, and decide.
 *
 * Exported separately from the factory so it can be called — and tested — with a context alone.
 */
export async function evaluateHostedVerdict(
  context: HostedPaymentCreationContext,
  options: HostedVerdictHookOptions,
): Promise<HostedHookOutcome> {
  // `selectedRequirements` is the payment about to be signed; without it there is nothing to judge and
  // nothing to bind a receipt to. Core always supplies it, but a context from another client may not.
  const requirements = context?.selectedRequirements;
  if (!requirements) {
    return refuse(options, "do_not_pay", ["gate_unreachable"], undefined, "gate_unreachable: the x402 context carries no selectedRequirements to evaluate");
  }

  const payment = {
    scheme: requirements.scheme,
    network: requirements.network,
    asset: requirements.asset,
    amount: requirements.amount,
    payee: requirements.payTo,
  };

  // Every term is checked against the receipt, so a challenge that omits one cannot be covered. The
  // type requires all five, but a context assembled by another client may not carry them; fail closed
  // rather than let `verifyReceipt` skip an `undefined` expectation.
  const missing = (Object.entries(payment) as Array<[string, unknown]>)
    .filter(([, value]) => typeof value !== "string" || value.length === 0)
    .map(([field]) => field);
  if (missing.length > 0) {
    return refuse(
      options,
      "do_not_pay",
      ["receipt_mismatch"],
      typeof requirements.payTo === "string" ? requirements.payTo : undefined,
      `receipt_mismatch: the challenge does not name ${missing.join(", ")}, so no receipt can cover its terms`,
    );
  }

  // Post the challenge as the hosted API reads it. The accepts array is narrowed to the requirement
  // being signed: the receipt binds `accepts[0]`, so sending a different first accept would produce a
  // receipt for a payment we are not making — the exact mismatch this hook refuses.
  const body = {
    payment_required: { ...context.paymentRequired, accepts: [requirements] },
    policy: options.policy,
    ...(options.agentId === undefined ? {} : { agent_id: options.agentId }),
  };

  const endpoint = options.endpoint ?? DEFAULT_HOSTED_EVALUATE_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    return refuse(
      options,
      "do_not_pay",
      ["gate_unreachable"],
      requirements.payTo,
      `gate_unreachable: the hosted evaluator could not be reached (${messageOf(error)})`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    return refuse(
      options,
      "do_not_pay",
      ["gate_unreachable"],
      requirements.payTo,
      `gate_unreachable: the hosted evaluator answered HTTP ${response.status}`,
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(await response.text());
  } catch (error) {
    return refuse(
      options,
      "do_not_pay",
      ["gate_unreachable"],
      requirements.payTo,
      `gate_unreachable: the hosted evaluator returned a body that is not JSON (${messageOf(error)})`,
    );
  }

  const envelope = payload as {
    decision?: unknown;
    reason_codes?: unknown;
    receipt?: unknown;
  } | null;
  const claimedDecision = envelope?.decision;
  const receipt = envelope?.receipt;
  if (
    envelope === null ||
    typeof envelope !== "object" ||
    typeof claimedDecision !== "string" ||
    !["pay", "review", "do_not_pay"].includes(claimedDecision) ||
    receipt === null ||
    typeof receipt !== "object" ||
    Array.isArray(receipt)
  ) {
    return refuse(
      options,
      "do_not_pay",
      ["gate_unreachable"],
      requirements.payTo,
      "gate_unreachable: the hosted evaluator returned a body that is not a verdict with a receipt",
    );
  }

  const receiptLike = receipt as ReceiptLike;
  // The verifier treats a missing `expires_at` as "no lifetime to check", which is fine for a receipt
  // used as a record but wrong for one used as authority: the row's terms include expiry, so a receipt
  // that does not carry one does not cover the terms.
  if (typeof receiptLike.expires_at !== "string") {
    return refuse(
      options,
      "do_not_pay",
      ["receipt_mismatch"],
      requirements.payTo,
      "receipt_mismatch: the receipt carries no expires_at, so it cannot cover the terms of this payment",
    );
  }

  const verified = await verifyReceipt(receiptLike, {
    payment,
    fetchImpl,
    ...(options.keyUrl === undefined ? {} : { keyUrl: options.keyUrl }),
    ...(options.now === undefined ? {} : { now: options.now }),
  });

  if (!verified.ok) {
    // "Unverifiable" means the proof could not be obtained (the JWKS fetch failed, or the receipt names
    // a key the issuer does not publish): that is the gate being unreachable, not a forged receipt.
    const unreachable = verified.status === "unverifiable";
    const code = unreachable ? "gate_unreachable" : "receipt_mismatch";
    return refuse(
      options,
      "do_not_pay",
      [code],
      requirements.payTo,
      `${code}: ${
        unreachable ? "the receipt could not be verified" : "the receipt does not cover these payment terms"
      } — ${verified.reason}`,
    );
  }

  const signedDecision = verified.verdict;
  if (signedDecision !== claimedDecision) {
    return refuse(
      options,
      "do_not_pay",
      ["receipt_mismatch"],
      requirements.payTo,
      `receipt_mismatch: the response claims ${claimedDecision} but the signed receipt says ${String(
        signedDecision,
      )}`,
    );
  }
  if (signedDecision !== "pay" && signedDecision !== "review" && signedDecision !== "do_not_pay") {
    return refuse(
      options,
      "do_not_pay",
      ["receipt_mismatch"],
      requirements.payTo,
      `receipt_mismatch: the signed receipt names no known verdict (${String(signedDecision)})`,
    );
  }

  const rules = Array.isArray(envelope.reason_codes)
    ? envelope.reason_codes.filter((code): code is string => typeof code === "string" && code.length > 0)
    : [];
  const rule = rules[0] ?? receiptLike.verdict?.reasons?.[0] ?? String(signedDecision);

  if (signedDecision === "pay") {
    announce(options, "pay", rules.length > 0 ? rules : ["pay"], requirements.payTo);
    return;
  }
  if (signedDecision === "review" && options.onReview === "pay") {
    announce(options, "review", rules.length > 0 ? rules : ["review"], requirements.payTo);
    return;
  }
  // `review` without `onReview: "pay"` refuses, and names the rule the hosted evaluator fired.
  return refuse(options, signedDecision, rules, requirements.payTo, `paystage_${signedDecision}: ${rule}`);
}

function announce(
  options: HostedVerdictHookOptions,
  verdict: HostedVerdictRecord["verdict"],
  reasonCodes: string[],
  payTo?: string,
): void {
  try {
    options.onVerdict?.({ verdict, reasonCodes, payTo, at: new Date().toISOString() });
  } catch {
    // A caller's logger must never change whether a payment is allowed.
  }
}

function refuse(
  options: HostedVerdictHookOptions,
  verdict: HostedVerdictRecord["verdict"],
  reasonCodes: string[],
  payTo: string | undefined,
  reason: string,
): { abort: true; reason: string } {
  announce(options, verdict, reasonCodes, payTo);
  return { abort: true, reason };
}

/** The hook object to hand to `client.onBeforePaymentCreation(...)`. */
export function hostedVerdictHook(
  options: HostedVerdictHookOptions,
): (context: HostedPaymentCreationContext) => Promise<HostedHookOutcome> {
  return (context: HostedPaymentCreationContext) => evaluateHostedVerdict(context, options);
}
