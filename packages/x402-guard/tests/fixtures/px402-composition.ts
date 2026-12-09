/**
 * Documented composition: `guardFetch` decides, then `@prxvt/sdk`'s `makePayment` signs.
 *
 * px402 exposes signing as a separate public step (`makePayment(note, recipient, amount)` in
 * `@prxvt/sdk@1.0.2`, `dist/PrivacySDK.d.ts`) rather than folding it into a fetch wrapper. That is
 * the seam this module uses: the guard's `wrap` callback — the exact place where x402-fetch would
 * sign and retry — is where `makePayment` lives. `guardFetch` only invokes `wrap` after a `pay`
 * decision, so a `do_not_pay` or refused `review` cannot reach the signer.
 *
 * It also checks that the challenge the guard approved is the payment that would be signed. Without
 * that check the guard could approve one recipient while `makePayment` signs another, which is the
 * requirement-relative failure `evaluateBeforeCreation` exists to catch on the x402 path.
 *
 * This is composition/ordering proof, not a live px402 payment: the test replaces `@prxvt/sdk` with
 * a recording stub and `fetchImpl` with a synthetic 402 challenge.
 */
import { decodePaymentRequiredHeader, guardFetch, type GuardOptions } from "../../src/index.js";
import { makePayment } from "@prxvt/sdk";

export interface Px402Payment {
  note: string;
  /** The payee the caller intends to pay; compared with the challenge before signing. */
  recipient: string;
  /** Base units as a decimal string, the same encoding x402 requirements use. */
  amount: string;
}

export interface GuardedPx402Options {
  fetchImpl: typeof fetch;
  policy: unknown;
  walletClient?: unknown;
  onReview?: "pay" | "refuse";
  onVerdict?: GuardOptions["onVerdict"];
}

interface RequirementLike {
  payTo?: string;
  amount?: string;
  maxAmountRequired?: string;
}

/** Create a fetch that runs `guardFetch` first and only then calls px402's `makePayment`. */
export function createGuardedPx402Fetch(payment: Px402Payment, options: GuardedPx402Options) {
  let lastRequirement: RequirementLike | null = null;

  // Capture the challenge so the signing step can check it is signing what the guard approved.
  const capturingFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await options.fetchImpl(input, init);
    if (response.status === 402) {
      const challenge = decodePaymentRequiredHeader(response.headers.get("payment-required")) as
        | { accepts?: RequirementLike[] }
        | null;
      lastRequirement = challenge?.accepts?.[0] ?? null;
    }
    return response;
  }) as typeof fetch;

  return guardFetch(capturingFetch, {
    policy: options.policy,
    walletClient: options.walletClient,
    onReview: options.onReview,
    onVerdict: options.onVerdict,
    // The seam: guardFetch calls `wrap` only after it has decided `pay`.
    wrap: () => async () => {
      if (!lastRequirement) {
        throw new Error("@paystage/x402-guard: refusing px402 payment — no guarded 402 challenge to sign");
      }
      const challengeRecipient = lastRequirement.payTo;
      const challengeAmount = lastRequirement.amount ?? lastRequirement.maxAmountRequired;
      if (challengeRecipient !== payment.recipient || challengeAmount !== payment.amount) {
        throw new Error(
          `@paystage/x402-guard: refusing px402 payment — the guarded challenge pays ${String(challengeRecipient)} amount ${String(challengeAmount)}, but makePayment would sign ${payment.recipient} amount ${payment.amount}`,
        );
      }

      const receipt = await makePayment(payment.note, payment.recipient, payment.amount);
      return new Response(JSON.stringify(receipt), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
}
