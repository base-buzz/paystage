/**
 * The hosted-verdict hook: the same `onBeforePaymentCreation` seam as `paystageClientHook`, but the
 * decision comes from the hosted evaluator — the one that can reach `seller_reputation` — and is
 * only acted on after its **signed receipt** is verified for the exact terms being paid.
 *
 *   const client = x402Client.fromConfig({ schemes: [...] });
 *   client.onBeforePaymentCreation(paystageHostedHook({ policy }));
 *
 * The local hook fills this seam with `evaluatePayment` and makes no network call. This one POSTs
 * the selected requirement to `https://api.paystage.xyz/v1/evaluate_mcp_payment` (or a configured
 * base), then verifies the returned receipt with `@paystage/receipt-verify` (ES256 signature, the
 * signed payment terms and the receipt's expiry). A response that says `pay` without a receipt that
 * covers these exact terms is not an approval:
 *
 * - `gate_unreachable` — timeout, network failure, non-2xx (including 5xx), malformed body;
 * - `receipt_mismatch` — the receipt does not verify, has expired, or covers different terms;
 * - `do_not_pay` — the verified receipt says no; the reason carries the gate's rule;
 * - `review_refused` — a verified `review` is a question, not an answer; `onReview: "pay"` is the
 *   explicit opt-in for a caller that has already arranged that answer.
 *
 * The challenge posted is narrowed to `selectedRequirements`: the hosted receipt binds one payment,
 * so the hook asks about the option the client is actually about to sign rather than `accepts[0]` of
 * a multi-option offer. The selected requirement must still be one the challenge named.
 */

import type { x402Client } from "@x402/core/client";
import { verifyReceipt, type JwkLike, type ReceiptLike } from "@paystage/receipt-verify";

/**
 * The hook type `x402Client.onBeforePaymentCreation` registers.
 *
 * Taken from the SDK rather than restated, so a change in the signature breaks this at compile time
 * instead of drifting into a hook that is only structurally close.
 */
export type HostedHook = Parameters<x402Client["onBeforePaymentCreation"]>[0];

/**
 * The context `@x402/core` passes to a hook registered with `onBeforePaymentCreation`.
 *
 * `onBeforePaymentCreation` is the registration method, so its first parameter is the hook and the
 * context is one `Parameters` further in: `Parameters<Parameters<x402Client["onBeforePaymentCreation"]>[0]>[0]`.
 */
export type HostedHookContext = Parameters<HostedHook>[0];

export type HostedRefusalCode =
  | "gate_unreachable"
  | "receipt_mismatch"
  | "do_not_pay"
  | "review_refused";

export type HostedHookOutcome = void | { abort: true; reason: string };

/** Called with every decision the hook can support, and with the code for a refusal it originated. */
export interface HostedHookVerdict {
  verdict: "pay" | "review" | "do_not_pay";
  reasonCodes: string[];
  payTo?: string;
  at: string;
  refusalCode?: HostedRefusalCode;
}

export interface HostedHookOptions {
  /** The policy document sent with the challenge (same schema as the rest of the suite). */
  policy: unknown;
  /** Hosted API root. Defaults to `https://api.paystage.xyz`. */
  baseUrl?: string;
  /** Injected for tests and self-hosted setups. Defaults to global `fetch`. */
  fetchImpl?: typeof fetch;
  /** Injectable clock for receipt expiry, as a Date or a function returning one. */
  now?: Date | (() => Date);
  /** How long the whole evaluate call may take. Defaults to 5,000 ms. */
  timeoutMs?: number;
  /**
   * What to do with a verified `review`. Default `"refuse"`: a review is a question, not a payment
   * authorisation. `"pay"` is the explicit opt-in for a caller that has pre-arranged the answer.
   */
  onReview?: "pay" | "refuse";
  /** The published receipt key, when the caller already holds it. Omit to fetch the JWKS. */
  jwk?: JwkLike;
  /** Override the JWKS URL. Defaults to `<baseUrl>/.well-known/paystage-receipt-key.json`. */
  keyUrl?: string;
  /** Optional agent identity passed through to the hosted evaluator. */
  agentId?: string;
  /** Called with every decision, before the hook returns or aborts. */
  onVerdict?: (record: HostedHookVerdict) => void;
}

const DEFAULT_BASE_URL = "https://api.paystage.xyz";
const DEFAULT_TIMEOUT_MS = 5_000;
const EVALUATE_PATH = "/v1/evaluate_mcp_payment";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clockNow(options: HostedHookOptions): Date {
  if (options.now === undefined) return new Date();
  return typeof options.now === "function" ? options.now() : options.now;
}

function refusal(code: HostedRefusalCode, detail: string): { abort: true; reason: string } {
  return { abort: true, reason: `${code}: ${detail}` };
}

function sameAddress(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/** Atomic amounts are integer strings; compare as BigInt so `"01000"` and `"1000"` are the same. */
function sameAmount(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a === b) return true;
  try {
    return BigInt(a) === BigInt(b);
  } catch {
    return false;
  }
}

type RequirementsLike = HostedHookContext["selectedRequirements"] & { maxAmountRequired?: string };

/** Does this accept equal the requirement the client selected? Mirrors the local hook's check. */
function matchesRequirement(accept: RequirementsLike, selected: RequirementsLike): boolean {
  return (
    (accept.scheme ?? "exact") === (selected.scheme ?? "exact") &&
    accept.network === selected.network &&
    sameAddress(accept.asset, selected.asset) &&
    sameAddress(accept.payTo, selected.payTo) &&
    sameAmount(
      accept.amount ?? accept.maxAmountRequired,
      selected.amount ?? selected.maxAmountRequired,
    )
  );
}

async function postEvaluate(
  fetchImpl: typeof fetch,
  url: string,
  body: unknown,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`the hosted gate did not answer within ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Run the hosted gate for one payment-creation attempt.
 *
 * Exported separately from the hook factory so the network, verification and decision logic can be
 * tested without an x402 client (and reused by a different hook system).
 */
export async function evaluateHostedCreation(
  context: HostedHookContext,
  options: HostedHookOptions,
): Promise<HostedHookOutcome> {
  const requirement = context?.selectedRequirements as RequirementsLike | undefined;
  const payTo = typeof requirement?.payTo === "string" ? requirement.payTo : undefined;
  const at = clockNow(options).toISOString();

  const announce = (
    verdict: HostedHookVerdict["verdict"],
    reasonCodes: string[],
    refusalCode?: HostedRefusalCode,
  ) => {
    try {
      options.onVerdict?.({
        verdict,
        reasonCodes,
        ...(payTo === undefined ? {} : { payTo }),
        at,
        ...(refusalCode === undefined ? {} : { refusalCode }),
      });
    } catch {
      // A caller's logger must never change whether a payment is allowed.
    }
  };

  const unreachable = (detail: string) => {
    announce("do_not_pay", ["gate_unreachable"], "gate_unreachable");
    return refusal("gate_unreachable", detail);
  };
  const mismatch = (detail: string) => {
    announce("do_not_pay", ["receipt_mismatch"], "receipt_mismatch");
    return refusal("receipt_mismatch", detail);
  };

  try {
    if (
      requirement === undefined ||
      requirement === null ||
      typeof requirement.scheme !== "string" ||
      typeof requirement.network !== "string" ||
      typeof requirement.asset !== "string" ||
      typeof requirement.payTo !== "string" ||
      typeof (requirement.amount ?? requirement.maxAmountRequired) !== "string"
    ) {
      return unreachable("the hook context carries no readable selectedRequirements");
    }

    const challenge = context.paymentRequired;
    if (challenge === null || typeof challenge !== "object") {
      return unreachable("the hook context carries no paymentRequired challenge");
    }

    const named = (challenge.accepts ?? []).some((accept) =>
      matchesRequirement(accept as RequirementsLike, requirement),
    );
    if (!named) {
      return mismatch(
        "selectedRequirements matches no requirement the challenge named, so no receipt can cover these terms",
      );
    }

    const amount = (requirement.amount ?? requirement.maxAmountRequired) as string;
    const expectedPayment = {
      scheme: requirement.scheme,
      network: requirement.network,
      asset: requirement.asset,
      amount,
      payee: requirement.payTo,
    };

    const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    let response: Response;
    try {
      response = await postEvaluate(
        fetchImpl,
        `${baseUrl}${EVALUATE_PATH}`,
        {
          payment_required: { ...challenge, accepts: [requirement] },
          policy: options.policy,
          ...(options.agentId === undefined ? {} : { agent_id: options.agentId }),
        },
        timeoutMs,
      );
    } catch (error) {
      return unreachable(messageOf(error));
    }

    if (!response.ok) {
      return unreachable(`the hosted gate answered HTTP ${response.status}`);
    }

    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      return unreachable(`the hosted gate's body could not be read: ${messageOf(error)}`);
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return unreachable("the hosted gate answered a malformed body (not JSON)");
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return unreachable("the hosted gate answered a malformed body (expected a JSON object)");
    }
    const record = body as { decision?: unknown; receipt?: unknown };
    const receiptCandidate = record.receipt;
    if (
      receiptCandidate === null ||
      typeof receiptCandidate !== "object" ||
      Array.isArray(receiptCandidate)
    ) {
      return unreachable("the hosted gate answered a malformed body (expected a receipt object)");
    }
    const receipt = receiptCandidate as ReceiptLike;

    let verification: Awaited<ReturnType<typeof verifyReceipt>>;
    try {
      verification = await verifyReceipt(receipt, {
        ...(options.jwk === undefined ? {} : { jwk: options.jwk }),
        keyUrl: options.keyUrl ?? `${baseUrl}/.well-known/paystage-receipt-key.json`,
        fetchImpl,
        now: clockNow(options),
        payment: expectedPayment,
      });
    } catch (error) {
      return mismatch(`the receipt could not be verified: ${messageOf(error)}`);
    }
    if (!verification.ok) {
      return mismatch(`${verification.status}: ${verification.reason}`);
    }

    if (typeof receipt.expires_at !== "string" || receipt.expires_at.length === 0) {
      return mismatch(
        "the verified receipt carries no expires_at, so it cannot be shown to still cover this payment",
      );
    }

    const signedDecision = receipt.verdict?.decision;
    if (
      signedDecision !== "pay" &&
      signedDecision !== "review" &&
      signedDecision !== "do_not_pay"
    ) {
      return mismatch(
        `the verified receipt carries no recognised verdict (${JSON.stringify(signedDecision)})`,
      );
    }
    if (typeof record.decision === "string" && record.decision !== signedDecision) {
      return mismatch(
        `the response says ${JSON.stringify(record.decision)} but the signed receipt says ${JSON.stringify(signedDecision)}`,
      );
    }

    const reasons = (Array.isArray(receipt.verdict?.reasons) ? receipt.verdict.reasons : []).filter(
      (reason): reason is string => typeof reason === "string" && reason.trim() !== "",
    );
    const rule = reasons[0];

    if (signedDecision === "pay") {
      announce("pay", reasons);
      return;
    }

    if (signedDecision === "do_not_pay") {
      announce("do_not_pay", reasons, "do_not_pay");
      return refusal(
        "do_not_pay",
        rule ?? "the gate returned do_not_pay with no reason",
      );
    }

    if (options.onReview === "pay") {
      announce("review", reasons);
      return;
    }
    announce("review", reasons, "review_refused");
    return refusal(
      "review_refused",
      `${rule ?? "the gate returned review with no reason"} — a review is not an approval unless onReview: "pay" is set`,
    );
  } catch (error) {
    return unreachable(`the hosted gate could not be consulted: ${messageOf(error)}`);
  }
}

/** The hook object to hand to `client.onBeforePaymentCreation(...)`. */
export function paystageHostedHook(options: HostedHookOptions): HostedHook {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("@paystage/x402-guard: timeoutMs must be a positive number");
  }
  return (context: HostedHookContext): Promise<HostedHookOutcome> =>
    evaluateHostedCreation(context, options);
}
