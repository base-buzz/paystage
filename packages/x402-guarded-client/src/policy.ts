/**
 * The gate as an x402 `PaymentPolicy` — with a correction to how that has to work (#582).
 *
 * `client.registerPolicy(policy)` runs **after** the 402 has been parsed and **before** the payload is signed, which is the right place for the check.
 * But the policy type is **synchronous**:
 *
 *     type PaymentPolicy = (version, reqs) => PaymentRequirements[];
 *
 * so a policy cannot `await` our evaluator. "Register a policy that calls the endpoint" is not implementable as written, and a policy that pretends to
 * while returning a cached `pay` for everything is worse than no policy.
 *
 * What is implementable, and fail-closed:
 *
 *  - the **async** check runs first (the `onBeforePaymentCreation` hook, or any caller-supplied path) and its decisions land here;
 *  - the policy filters requirements against those decisions, **refusing anything it has no approval for** — no decision, an expired decision, and a
 *    decision for a different payee all return `[]`, which is how a policy says no;
 *  - `[]` means the client has no acceptable requirement and throws instead of signing.
 *
 * So the pairing is: async check decides, sync policy enforces. A caller that only registers the policy gets refusals, not silent payments — which is
 * the correct failure for a gate that has not run.
 */

/** What the gate decided about one requirement, keyed by the payee it was decided for. */
export interface PolicyDecision {
  /** `pay` lets it through; `review` does too only when `stepUpAnswer` records a matched instrument; everything else refuses. */
  verdict: "pay" | "review" | "do_not_pay" | string;
  /** ISO timestamp of the decision. A decision older than `maxAgeMs` is not used. */
  at: string;
  /** Optional: the asset/network the decision was made for. A mismatch refuses. */
  asset?: string;
  network?: string;
  /**
   * Which pre-authorised step-up answer authorised this review (#1032).
   *
   * A `review` decision without this is refused, because a review is a question and a blanket
   * `onReview: "pay"` is not an answer to it. The sync policy never verifies the instrument; it only
   * requires the async check to have recorded that one was matched.
   */
  stepUpAnswer?: { answer: string; instrumentId: string };
}

export interface PolicyOptions {
  /** Decisions by payee, lower-cased. */
  decisions: Map<string, PolicyDecision> | Record<string, PolicyDecision>;
  /**
   * Retained for source compatibility; no longer authorises a `review` (#1032). A review passes only
   * when its decision carries a `stepUpAnswer` from a matched pre-authorised instrument.
   */
  onReview?: "pay" | "refuse";
  /** A decision older than this is stale and refuses. Default 5 minutes. */
  maxAgeMs?: number;
  /** Clock injection, so the tests do not race the wall. */
  now?: () => number;
}

interface RequirementLike {
  payTo?: string;
  asset?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
}

/** Structural, so this package needs no import from `@x402/core` and works across its versions. */
export type PaymentPolicyLike = (version: number, requirements: RequirementLike[]) => RequirementLike[];

/**
 * Build the policy. It never throws: a malformed decision is a refusal, because a gate that errors is a gate that passed.
 */
export function verdictPolicy(options: PolicyOptions): PaymentPolicyLike {
  const now = options.now ?? Date.now;
  const maxAgeMs = options.maxAgeMs ?? 5 * 60_000;
  const lookup = (payTo: string): PolicyDecision | undefined =>
    options.decisions instanceof Map ? options.decisions.get(payTo) : options.decisions[payTo];

  return (_version, requirements) => {
    if (!Array.isArray(requirements)) return [];
    return requirements.filter((requirement) => {
      const payTo = typeof requirement?.payTo === "string" ? requirement.payTo.toLowerCase() : "";
      if (payTo === "") return false;
      const decision = lookup(payTo);
      if (decision === undefined) return false;

      const allowed =
        decision.verdict === "pay" ||
        (decision.verdict === "review" &&
          decision.stepUpAnswer !== undefined &&
          typeof decision.stepUpAnswer.answer === "string" &&
          typeof decision.stepUpAnswer.instrumentId === "string");
      if (!allowed) return false;

      const at = Date.parse(decision.at);
      if (!Number.isFinite(at) || now() - at > maxAgeMs) return false;

      // A decision made for one asset or network does not authorise another.
      if (decision.asset !== undefined && requirement.asset !== undefined && decision.asset !== requirement.asset) return false;
      if (decision.network !== undefined && requirement.network !== undefined && decision.network !== requirement.network) return false;

      return true;
    });
  };
}
