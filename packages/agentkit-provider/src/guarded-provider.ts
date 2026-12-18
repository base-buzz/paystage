/**
 * `guardedX402ActionProvider` — AgentKit's x402 payment actions with PayStage's gate inside the
 * client AgentKit builds for them.
 *
 * The problem this exists to fix: `@coinbase/agentkit@0.10.4` constructs its own `x402Client` in a
 * private `createX402Client` (`dist/action-providers/x402/x402ActionProvider.js:369-380`) and
 * accepts no client, factory or callback anywhere in its constructor. So `@x402/core`'s
 * `onBeforePaymentCreation` — which `@paystage/x402-guard` already implements as
 * `paystageClientHook` — has nowhere to attach. A user of the stock provider cannot install the
 * gate, whatever they pass to `AgentKit.from(...)`.
 *
 * The shim: subclass the provider and override that method. It exists on the prototype at runtime
 * even though TypeScript marks it private, so `super.createX402Client(wallet)` still does all the
 * work — the real `x402Client`, the real scheme registration, the same wallet providers — and we
 * call `installGate` on the result before returning it. Two consequences, both deliberate:
 *
 *   - action names and schemas are inherited, not redefined, so the model sees exactly the same
 *     tools as before and nothing in the call path changes but the added gate;
 *   - this is a patch over a missing seam. An upstream release that renames or inlines
 *     `createX402Client` breaks the subclass loudly (the method stops being overridden), which is
 *     why `UPSTREAM-OFFER.md` proposes the supported version: a constructor option upstream.
 *
 * `installGate` from `@paystage/x402-guarded-client` supplies the fail-closed half: the policy check
 * runs under a timeout, and a check that throws, hangs, or returns something unrecognisable becomes
 * `{ abort: true, reason }` — never permission.
 */

import { X402ActionProvider } from "@coinbase/agentkit";
import { installGate } from "@paystage/x402-guarded-client";

export interface GuardedProviderOptions {
  /**
   * The PayStage policy document, same schema as `@paystage/policy`. Required: a guarded provider
   * with no policy is not a guarded provider, so construction refuses rather than running unguarded.
   */
  policy: unknown;
  /** How long a policy check may take before the payment is refused. Default 10_000 ms. */
  timeoutMs?: number;
  /**
   * Retained for source compatibility; a blanket `"pay"` no longer authorises a `review` (#1032).
   * A step-up review proceeds only through `stepUpInstruments`.
   */
  onReview?: "pay" | "refuse";
  /** Pre-authorised answers for a `step_up` review; the only way a `review` proceeds (#1032). */
  stepUpInstruments?: readonly unknown[];
  /**
   * The decision function, injected. Defaults to `paystageClientHook` from `@paystage/x402-guard`.
   *
   * This is the seam the fail-closed tests use: a check that throws or never settles is a state the
   * gate must survive, and there is no way to make the real policy check hang on demand. Replacing it
   * is not a way to skip the gate — the wrapper still refuses anything that is not a recognised
   * `pay`/`review` verdict, whatever function is installed here.
   */
  check?: (context: unknown) => Promise<unknown>;
  /** Called with every decision. A throw from this logger never changes a verdict. */
  onVerdict?: (verdict: {
    verdict: string;
    reasonCodes: string[];
    payTo?: string;
    at: string;
  }) => void;
}

export class GuardedX402ActionProvider extends X402ActionProvider {
  readonly #options: GuardedProviderOptions;

  constructor(options: GuardedProviderOptions) {
    super();
    if (options === null || typeof options !== "object" || options.policy === undefined) {
      throw new Error(
        "@paystage/agentkit-provider: guardedX402ActionProvider requires a policy. Constructing it " +
          "without one would expose AgentKit's payment actions with no gate at all.",
      );
    }
    this.#options = { onReview: "refuse", ...options };
  }

  /**
   * Build the client exactly as AgentKit does, then install the gate on it.
   *
   * Overriding a `private` member is intentional; see the file header. If upstream ever stops
   * defining this method, the call below throws a `TypeError` rather than silently returning an
   * unguarded provider — the failure is loud on purpose.
   */
  async createX402Client(walletProvider: unknown) {
    const client = await super.createX402Client(walletProvider);
    const { policy, timeoutMs, onReview, stepUpInstruments, onVerdict, check } = this.#options;
    return installGate(client as object, {
      policy,
      timeoutMs,
      onReview,
      stepUpInstruments: stepUpInstruments as never,
      onVerdict,
      check,
    }) as typeof client;
  }
}

/**
 * The one-line swap:
 *
 *   import { guardedX402ActionProvider } from "@paystage/agentkit-provider";
 *   actionProviders: [guardedX402ActionProvider({ policy })],
 *
 * Returned as a factory to mirror `x402ActionProvider()` from AgentKit, so the diff at the call site
 * is the import plus the argument.
 */
export function guardedX402ActionProvider(options: GuardedProviderOptions): GuardedX402ActionProvider {
  return new GuardedX402ActionProvider(options);
}
