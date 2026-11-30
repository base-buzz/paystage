/**
 * Evaluate a vAPI payment before it signs (#549).
 *
 * vAPI's `payRequest` sends the request and completes the payment on a 402 — there is no pre-sign hook to inject into
 * (`packages/core/src/x402-pay.ts:176` at v0.16.0). So this wrapper owns the challenge: it fetches the URL once, evaluates the 402 that comes
 * back with `@paystage/preflight`, and **only calls the payment function when the verdict is `pay`**. A refusal here means vAPI never runs,
 * which is the difference between a gate and a log.
 *
 *   import { gatedPay } from "./gate.mjs";
 *   const result = await gatedPay({ url, policy, pay: (input) => payRequest(input) });
 *
 * Exit/throw contract: `gatedPay` returns `{ refused: true, verdict }` on `do_not_pay` or `review`, and never calls `pay`. Anything else is
 * the payment function's own result, or its error.
 */

/**
 * @param {object} args
 * @param {string} args.url                     the resource being paid for
 * @param {object} args.policy                  a @paystage/policy policy object
 * @param {(input: object) => Promise<any>} args.pay   the vAPI call to make once the challenge passes
 * @param {(input: RequestInfo, init?: RequestInit) => Promise<Response>} [args.fetch]
 * @param {(pr: object, policy: object) => { decision: string, reasons?: string[] }} args.evaluate  the evaluator (injected, so this file has no build dependency)
 */
export async function gatedPay({ url, policy, pay, evaluate, fetch: fetchImpl = fetch, init }) {
  const probe = await fetchImpl(url, { ...(init ?? {}), redirect: "manual" });

  // No 402 means no payment is being asked for: hand it back untouched, exactly as vAPI would.
  if (probe.status !== 402) return { paid: false, passthrough: true, status: probe.status, response: probe };

  const challenge = await probe.json();
  const verdict = evaluate(challenge, policy);

  if (verdict.decision !== "pay") {
    // The wallet is never touched, and the refusal carries the reasons so a caller can say why rather than "it failed".
    return {
      refused: true,
      status: 402,
      verdict,
      reason: verdict.decision === "review" ? "review_requires_operator" : "policy_refused",
      reasons: verdict.reasons ?? [],
    };
  }

  return { paid: true, refused: false, verdict, result: await pay({ url, ...(init ? { init } : {}) }) };
}
