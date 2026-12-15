/**
 * Optional free-mode seller trust check for `@paystage/x402-guard`.
 *
 * This is the integration seam for `x402-trust-guard` (row #1340). Its free mode reads the seller's
 * signed `_x402-payto` DNS proof (and the Settle Watch public seller file) locally and refuses a
 * payment whose `payTo` the proof does not cover. Only free mode is exposed here: no paid check API,
 * no wallet, no per-check cent.
 *
 * **Off by default.** When `trustCheck` is omitted (or `false`) no hook is created and no extra
 * network request happens beyond the payment path's own.
 */

import { trustGuardHook, type CheckResult, type GuardOptions } from "x402-trust-guard";

export type TrustCheckResult = CheckResult | { url: string; verdict: "error"; reasons: string[] };

export interface TrustCheckOptions {
  /** Base URL for Settle Watch's public seller files. Default `https://settlewatch.com/`. */
  board?: string;
  /** DNS-over-HTTPS JSON endpoint used to read `_x402-payto` TXT records. Default Cloudflare. */
  doh?: string;
  /** Fetch implementation for board/DNS lookups (tests, offline use). Defaults to the guard's fetch. */
  fetch?: typeof fetch;
  /** How long to cache board verdicts, in seconds. Default `86400`. */
  cacheSeconds?: number;
  /** Read the seller's `_x402-payto` DNS proof live. Default `true`. */
  dnsProofs?: boolean;
  /** When the seller's proof does not cover `payTo`. Default `"block"`. */
  onProofMismatch?: "block" | "allow";
  /** A `payTo` listed in the proof but still inside the 72-hour hold. Default `"block"`. */
  onNewPayout?: "block" | "allow";
  /** A board verdict of `"caution"`. Default `"allow"`. */
  onCaution?: "allow" | "block";
  /** A seller absent from the board. Default `"allow"`. */
  onUnknown?: "allow" | "block";
  /**
   * The check itself failed (DNS/board unavailable). Default `"allow"`, matching x402-trust-guard's
   * free mode. Pass `"block"` for a strictly fail-closed trust gate.
   */
  onError?: "allow" | "block";
  /** Called with every trust result (board verdict, DNS mismatch, or error). */
  onResult?: (result: TrustCheckResult) => void;
}

/** `true` uses the defaults above; an object configures the free-mode check. */
export type TrustCheckSetting = boolean | TrustCheckOptions;

export interface TrustCheckRequest {
  /** Absolute URL of the resource being paid. */
  url?: string;
  /** The chosen x402 requirement (`payTo`, `network`, `amount`, …). */
  requirements: Record<string, unknown>;
}

export interface TrustCheckAbort {
  /** Stable PayStage reason code, e.g. `payout_proof_mismatch`. */
  reasonCode: string;
  /** x402-trust-guard's human-readable refusal, which names the proof mismatch. */
  reason: string;
}

export type TrustCheckFn = (request: TrustCheckRequest) => Promise<TrustCheckAbort | null>;

/** Map an x402-trust-guard refusal message to a stable PayStage reason code. */
export function reasonCodeForTrustRefusal(reason: string): string {
  if (/manifest/i.test(reason)) {
    return /rollback|older than/i.test(reason) ? "payout_manifest_rollback" : "payout_manifest_mismatch";
  }
  if (/isn't in the payout proof|doesn't list this address/i.test(reason)) return "payout_proof_mismatch";
  if (/72-hour hold/i.test(reason)) return "payout_proof_hold";
  if (/trust check failed/i.test(reason)) return "trust_check_failed";
  return "trust_check_refused";
}

function buildOptions(opts: TrustCheckOptions, defaultFetch?: typeof fetch): GuardOptions {
  // Explicit field-by-field mapping: `mode` is fixed to free, and unknown/paid fields cannot slip
  // through an object spread even if a caller casts a config object into `trustCheck`.
  const hookOptions: GuardOptions = {
    mode: "free",
    dnsProofs: opts.dnsProofs ?? true,
    onProofMismatch: opts.onProofMismatch ?? "block",
    onNewPayout: opts.onNewPayout ?? "block",
    onCaution: opts.onCaution ?? "allow",
    onUnknown: opts.onUnknown ?? "allow",
    onError: opts.onError ?? "allow",
  };
  if (opts.board !== undefined) hookOptions.board = opts.board;
  if (opts.doh !== undefined) hookOptions.doh = opts.doh;
  if (opts.cacheSeconds !== undefined) hookOptions.cacheSeconds = opts.cacheSeconds;
  if (opts.onResult !== undefined) hookOptions.onResult = opts.onResult;
  const fetchImpl = opts.fetch ?? defaultFetch;
  if (fetchImpl !== undefined) hookOptions.fetch = fetchImpl;
  return hookOptions;
}

/**
 * Build a one-shot trust checker, or `null` when the option is off. Create it once per guard
 * instance so x402-trust-guard's DNS and board caches survive across payments.
 */
export function createTrustCheck(
  setting: TrustCheckSetting | undefined,
  defaultFetch?: typeof fetch,
): TrustCheckFn | null {
  if (setting === undefined || setting === false) return null;
  const opts = setting === true ? {} : setting;
  const hook = trustGuardHook(buildOptions(opts, defaultFetch));

  return async ({ url, requirements }) => {
    if (!url) {
      return {
        reasonCode: "trust_check_unavailable",
        reason: "the payment has no absolute resource URL to check against the seller's payout proof",
      };
    }
    try {
      new URL(url);
    } catch {
      return {
        reasonCode: "trust_check_unavailable",
        reason: `${JSON.stringify(url)} is not an absolute URL, so the seller's payout proof cannot be checked`,
      };
    }

    let outcome: Awaited<ReturnType<ReturnType<typeof trustGuardHook>>>;
    try {
      outcome = await hook({
        paymentRequired: { resource: { url } },
        selectedRequirements: requirements,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if ((opts.onError ?? "allow") === "block") {
        return { reasonCode: "trust_check_failed", reason: `trust check failed: ${message}` };
      }
      return null;
    }
    if (!outcome?.abort) return null;
    const reason = outcome.reason || "x402-trust-guard refused this payment";
    return { reasonCode: reasonCodeForTrustRefusal(reason), reason };
  };
}
