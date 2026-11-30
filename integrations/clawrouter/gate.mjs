/**
 * A payee rule for @blockrun/clawrouter, attached through the hook it already exposes (#576).
 *
 * The router forwards `client.schemeHooks.onBeforePaymentCreation` into the payment path and installs its own cost cap beside it. A cap answers "how
 * much may this session spend"; this answers "may this address be paid at all". They compose — neither replaces the other, and a drainer payee passes a
 * cap every time.
 *
 * The wrapper never patches the router: it registers another hook, so the router's own behaviour is unchanged for every provider the gate allows.
 */

/**
 * @param {object} client                     the router's x402 client (has `schemeHooks`)
 * @param {object} options
 * @param {(pr: object, policy: object) => {decision: string, reasons?: string[]}} options.evaluate
 * @param {object} [options.policy]
 * @param {"refuse"|"allow"} [options.onReview]   default "refuse": a router has no prompt channel
 * @param {number} [options.timeoutMs]
 */
export function guardClawrouter(client, { evaluate, policy = {}, onReview = "refuse", timeoutMs = 2_000 } = {}) {
  if (!client || typeof client !== "object") throw new Error("guardClawrouter: a client is required");
  if (typeof evaluate !== "function") throw new Error("guardClawrouter: an evaluate function is required");

  const hooks = client.schemeHooks;
  if (!hooks || typeof hooks.onBeforePaymentCreation !== "function") {
    throw new Error("guardClawrouter: this client does not expose schemeHooks.onBeforePaymentCreation");
  }

  hooks.onBeforePaymentCreation(async (...args) => {
    /** A check that never answers must not become a payment: the timeout is a refusal, not a pass. */
    const verdict = await Promise.race([
      Promise.resolve().then(() => evaluate(args[0] ?? {}, policy)),
      new Promise((_, reject) => setTimeout(() => reject(new Error("paystage_check_timeout")), timeoutMs)),
    ]).catch((error) => ({ decision: "do_not_pay", reasons: [error?.message ?? "paystage_check_failed"] }));

    if (verdict.decision === "pay") return;
    if (verdict.decision === "review" && onReview === "allow") return;

    /**
     * Throwing here aborts this payment only. The router retries the next model rather than failing the request, which is why the test asserts the
     * session still routes after a refusal.
     */
    const reason = (verdict.reasons ?? []).join("; ") || verdict.decision;
    const error = new Error(`PayStage refused ${verdict.decision}: ${reason}`);
    error.paystage = { verdict };
    throw error;
  });

  return client;
}
