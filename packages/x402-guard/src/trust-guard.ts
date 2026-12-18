/**
 * The optional payout-proof identity check.
 *
 * A 402 names a `payTo` address, and the client has no independent way to know that address belongs
 * to the seller. The seller can prove it with a signed `_x402-payto` DNS record. `x402-trust-guard`
 * already reads those records (and its public seller board) in **free mode** — no key, no payment —
 * so this wraps that implementation instead of re-writing the DNS and proof logic here.
 *
 * The check is opt-in: `guardFetch(fetch, { policy })` still makes no DNS or board request. It is
 * wired only when `trustGuard` is set, and then a 402 whose seller's DNS proof exists in the quote's
 * chain family but does not list `payTo` is refused before policy evaluation and before signing.
 */

import { trustGuardHook, blockedBy, type GuardOptions as UpstreamGuardOptions, type CheckResult } from "x402-trust-guard";

/**
 * Options for the embedded `x402-trust-guard` free-mode check.
 *
 * `mode` is fixed to `"free"` (no check API, no payment), `dnsProofs` to `true`, and
 * `onProofMismatch` to `"block"` — the three settings the payout-proof guarantee depends on. The
 * rest of the upstream options are passed through (`board`, `doh`, `fetch`, `cacheSeconds`,
 * `onCaution`, `onUnknown`, `onError`, `onNewPayout`, `onResult`, …).
 */
export type TrustGuardCheckOptions = Omit<
  UpstreamGuardOptions,
  "mode" | "apiKey" | "onReceipt" | "dnsProofs" | "onProofMismatch" | "api"
>;

export interface TrustGuardContext {
  /** The URL of the resource whose 402 is being judged. */
  url: string;
  /** The requirement being paid, including payTo and the CAIP-2 network the proof is matched in. */
  requirements: {
    payTo?: string;
    network?: string;
    amount?: string;
    asset?: string;
    scheme?: string;
    maxTimeoutSeconds?: number;
  };
}

export interface TrustGuardRefusal {
  blocked: boolean;
  /** Reasons in PayStage's `x-paystage-reason-codes` prose-with-values form. */
  reasons: string[];
  payTo?: string;
}

/** A mismatched DNS proof names the payTo and the proof facts that disagreed with it. */
function isProofMismatch(result: CheckResult | null, reason: string): boolean {
  return (
    result?.dns_outcome === "mismatch" ||
    // `blockedBy` is the supported way to recover the result from a hook abort. This fallback keeps
    // the refusal recognisable if the block cache has rolled over: the upstream proof wording is the
    // sentence PaymentBlocked carried.
    /isn't in the payout proof this seller published/.test(reason)
  );
}

function proofMismatchRefusal(host: string, payTo: string | undefined, result: CheckResult | null): TrustGuardRefusal {
  const quotedPayTo = payTo ?? "(missing)";
  const signature = result?.dns_signature ?? "none";
  const issued = result?.dns_issued ?? "none";
  return {
    blocked: true,
    payTo,
    reasons: [
      `payout proof mismatch: _x402-payto DNS proof for ${host} does not cover payTo ${quotedPayTo} (dns_outcome=mismatch, dns_signature=${signature}, dns_issued=${issued})`,
    ],
  };
}

/**
 * Build the checker once per guard instance, so `x402-trust-guard`'s DNS proof cache is shared across
 * payments. The caller decides whether to create it at all; this function itself does no I/O until
 * the returned function is called.
 */
export function createTrustGuardCheck(options: TrustGuardCheckOptions = {}) {
  const hook = trustGuardHook({
    ...options,
    mode: "free",
    dnsProofs: true,
    onProofMismatch: "block",
  });

  return async (context: TrustGuardContext): Promise<TrustGuardRefusal> => {
    let host: string;
    try {
      const url = new URL(context.url);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("unsupported scheme");
      host = url.hostname.toLowerCase();
    } catch {
      return {
        blocked: true,
        payTo: context.requirements.payTo,
        reasons: [`payout proof check needs an http(s) URL, got ${JSON.stringify(context.url)}`],
      };
    }

    const outcome = await hook({
      paymentRequired: { resource: { url: context.url } },
      selectedRequirements: context.requirements,
    });
    if (!outcome || !("abort" in outcome) || !outcome.abort) {
      return { blocked: false, reasons: [] };
    }

    // The hook returns `{ abort, reason }` rather than the CheckResult; the package's own supported
    // recovery is `blockedBy` over the error (or its message). Use it to tell a DNS proof mismatch
    // from the board's other refusal reasons.
    const result = blockedBy(new Error(outcome.reason));
    const payTo = result?.pay_to?.address ?? context.requirements.payTo;
    if (isProofMismatch(result, outcome.reason)) {
      return proofMismatchRefusal(host, payTo, result);
    }
    return { blocked: true, payTo, reasons: [outcome.reason] };
  };
}
