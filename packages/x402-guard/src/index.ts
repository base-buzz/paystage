/**
 * @paystage/x402-guard — the ten lines between "the agent decided to pay" and "the money
 * moved".
 *
 * `x402-fetch` handles the payment loop well: request, read 402, sign, retry. What it does
 * not do is ask whether the payment should happen. This wraps it so the policy is evaluated
 * against the actual challenge — before the wallet signs — and a denial never reaches the
 * signing step at all.
 *
 *   const guarded = guardFetch(fetch, {
 *     walletClient,
 *     policy: { version: 1, max_amount: { value: "0.05", asset: "USDC", decimals: 6 }, … },
 *   });
 *   const res = await guarded("https://api.example.com/paid");
 *
 * `res.headers.get("x-paystage-verdict")` is `pay`, `review` or `do_not_pay`, always present,
 * including on a refusal. Nothing here signs anything: staging the signature belongs to
 * x402-fetch, and this only decides whether it is allowed to.
 */

import { createRequire } from "node:module";
import {
  evaluatePayment,
  normalizePaymentRequired,
  overCapWarnings,
  resolveCategoryAttestation,
  type CategoryAttestation,
  type OverCapWarning,
  type ReviewPacket,
  type StepUpRequirement,
} from "@paystage/preflight";
import { batchSettlementDepositAmount } from "./batch-settlement.js";
import { BuilderCodeClientExtension } from "@x402/extensions";
import { parsePolicy } from "@paystage/policy";
import {
  resolveStepUp,
  stepUpRefusalText,
  type StepUpAuthorisation,
  type StepUpCredential,
} from "./step-up.js";
import { PASS_RULES, evaluatePass, evaluatePassOptions, type PassLedger, type PassQuoteDetails, type VouchPassSpec } from "./pass.js";
import { createTrustGuardCheck, type TrustGuardCheckOptions, type TrustGuardContext } from "./trust-guard.js";
import {
  atomicAmount,
  applySettlement,
  decodeSettlementAmount,
  formatSettlementLine,
  settlementFields,
  type SettlementAmounts,
} from "./amounts.js";

export type Verdict = "pay" | "review" | "do_not_pay";

export {
  atomicAmount,
  applySettlement,
  decodeSettlementAmount,
  formatSettlementLine,
  settlementFields,
  type SettlementAmounts,
} from "./amounts.js";

export {
  resolveStepUp,
  stepUpAuthorisationLine,
  stepUpRefusalText,
  type StepUpAnswer,
  type StepUpAuthorisation,
  type StepUpCredential,
  type StepUpInstrument,
  type StepUpMandateInstrument,
  type StepUpRefusalCode,
  type StepUpResolution,
} from "./step-up.js";

export interface GuardOptions {
  /**
   * The signer **`x402-fetch` (v1, unscoped)** takes — a viem `Signer`, passed through untouched.
   *
   * v2 lives in a different package with a different shape: `@x402/fetch@2` takes an `x402Client`, not a
   * wallet, and `guardFetch` cannot drive it. Use `paystageClientHook` for that path rather than this option;
   * passing a v2 client here now raises a named error instead of failing inside the peer with
   * `createPaymentPayload is not a function`.
   */
  walletClient?: unknown;
  /** Policy document (same schema as @paystage/policy) or a pre-parsed policy. Optional with a pass. */
  policy?: unknown;
  /**
   * The VouchGuard pass read before anything is signed (#1319). A pass row/object, a resolver
   * function, or `{ get() }` returning one. The pass is an additional restriction beside the
   * policy and its refusal returns the original 402 with no signature created.
   */
  pass?: VouchPassSpec;
  /** Per-pass spend ledger; use `createFilePassLedger` for a budget that survives a restart. */
  ledger?: PassLedger;
  /** Injectable clock for pass expiry, W-03 and the fixed UTC day window. */
  now?: Date | (() => Date);
  /** Decimals of the challenge asset for pass caps. Defaults to 6 (USDC). */
  decimals?: number;
  requestId?: string;
  /**
   * The category attestation for this payment (#1325).
   *
   * A category is a seller's claim, recorded as `seller-declared` with the declaration date; the
   * guard shows the provenance and never labels it verified. `categorySource` can resolve one
   * from a seller manifest or a directory record by the challenge's resource URL instead.
   */
  category?: CategoryAttestation;
  /**
   * A seller manifest, directory record or array of records to resolve the route's
   * seller-declared category from. Looked up by the challenge's `resource.url`.
   */
  categorySource?: unknown;
  /**
   * Retained for source compatibility, but a blanket `"pay"` **no longer authorises a `review`** (#1032).
   *
   * A review is a question, and "pay" is not an answer to it. A step-up review proceeds only when a
   * `stepUpInstruments` entry scopes a pre-authorised answer to this payee and amount; a review with no
   * `stepUp` refuses. This is the fail-closed half of the change: a refusal must not become an allow.
   */
  onReview?: "pay" | "refuse";
  /**
   * Pre-authorised answers the caller already holds (#1032).
   *
   * When a `review` carries a `stepUp` requirement, a matching instrument lets the payment proceed and the
   * verdict records `stepUpAnswer` (which answer, which instrument). No instrument, an expired one, or one
   * scoped to a different payee/amount/asset is a refusal whose reason names the field.
   */
  stepUpInstruments?: readonly StepUpCredential[];
  /**
   * Maximum value in base units, passed as `x402-fetch`'s third argument. **v1 only** — `@x402/fetch@2`
   * removed the parameter, so on v2 this is dropped silently and the ceiling is the policy's job.
   */
  maxValue?: bigint;
  /**
   * Base Builder Code (ERC-8021) for the payments this wrapper causes.
   *
   * 1-32 characters, lowercase alphanumeric and underscores. Opt-in: it goes on payments our code
   * drives, never on ones we merely observe.
   */
  builderCode?: string;
  /**
   * Called with every decision, before the request proceeds or is refused.
   *
   * The guard cannot persist anything itself: it runs inside the caller's process and has no business
   * writing to a database or calling a network it was not given. This is the seam — wire it to your
   * logger, your telemetry table, or the hosted endpoint via `telemetryUrl`.
   */
  onVerdict?: (verdict: GuardVerdict) => void;
  /**
   * POST each verdict to a collector, e.g. `https://api.paystage.xyz/v1/guard-verdict`.
   *
   * **Opt-in and fire-and-forget.** The payload is the verdict, the reason codes, the payee and a
   * timestamp — no wallet address, no signature, no body of the request being made. A refusal you
   * cannot audit afterwards is the thing this exists to fix; a silent phone-home would be a worse
   * problem than the one it solves.
   */
  telemetryUrl?: string;
  /**
   * Source label sent with the telemetry row. Defaults to `unknown-agent`: the guard cannot know who
   * is behind the caller, and a label it invented would be a claim it cannot support.
   *
   * The four current labels are accepted, and the three legacy values still map on the server for one
   * release, so an integrator's pinned config does not break.
   */
  telemetrySource?: "dev-loadgen" | "our-probe" | "operator-agent" | "unknown-agent" | "real" | "synthetic" | "test";
  /**
   * Optional payout-proof identity check, powered by `x402-trust-guard` in **free mode**.
   *
   * **Off by default.** When unset, the guard performs no DNS lookup and no board request — the
   * default path only evaluates the local policy. Set `true` (or pass options) to make a 402 whose
   * seller has a `_x402-payto` DNS proof that does not list `payTo` refuse before policy evaluation
   * and signing. The refusal carries a reason like
   * `payout proof mismatch: _x402-payto DNS proof for <host> does not cover payTo <payTo> …`.
   *
   * The check is the upstream package's free mode: no API key and no payment. `mode`, `dnsProofs`
   * and `onProofMismatch` are fixed to `"free"`, `true` and `"block"`.
   */
  trustGuard?: boolean | TrustGuardCheckOptions;
  /**
   * Called with a request-body field above the seller's documented cap, **before the wallet signs** (#1854).
   *
   * The warning is advisory: it never changes the verdict and never blocks an allowed payment. The 402
   * amount is the price signed under the x402 `exact` scheme (settlement equals the quote; a refund is a
   * separate transfer the scheme does not make), so the guard's warning is a caution, not a price change.
   * The same warnings ride on the verdict record as `overCapWarnings`. A throw from this callback is ignored.
   */
  onOverCap?: (warnings: readonly OverCapWarning[]) => void;
  /** Injected for tests; defaults to `x402-fetch`'s wrapFetchWithPayment. */
  wrap?: (
    fetchImpl: typeof fetch,
    walletClient: unknown,
    maxValue?: bigint,
  ) => (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

export interface GuardVerdict extends SettlementAmounts {
  verdict: Verdict;
  reasonCodes: string[];
  payTo?: string;
  /**
   * The category attestation that matched `allowed_categories`, when one was supplied and
   * matched. Its `source` is `seller-declared` for a seller's manifest/directory field; the
   * guard never labels it verified.
   */
  category?: CategoryAttestation;
  at: string;
  /**
   * The step-up requirement when this `review` came from a policy threshold (#1032).
   *
   * Carried here rather than dropped, because a client that only sees `review` cannot tell a caller which
   * pre-authorised answer would satisfy it. The evaluator's shape is passed through unchanged.
   */
  stepUp?: StepUpRequirement;
  /** The case a human (or a pre-authorised instrument) is being asked to decide (#1032). */
  packet?: ReviewPacket;
  /** Present only when a held instrument answered the step-up and the payment proceeded. */
  stepUpAnswer?: StepUpAuthorisation;
  /** The plain-text refusal, including the packet and the line that would authorise it. */
  refusal?: string;
  /**
   * Request-body fields above the seller's documented cap (#1854). Advisory only: a warning never
   * changes the verdict, and the 402 amount remains the price signed (settlement equals the quote;
   * no refund in the exact scheme).
   */
  overCapWarnings?: OverCapWarning[];
  /**
   * The 402 quote the VouchGuard pass judged (#1904), when a pass was enforced. It is the quote
   * the attempt faced — copied, never lowered — so an allowed or refused verdict joins to its 402.
   */
  passQuote?: PassQuoteDetails;
}

export interface GuardResult {
  response: Response;
  verdict: Verdict;
  /** The rule ids that produced the verdict, for logs and receipts. */
  reasonCodes: string[];
  /** The category attestation that matched allowed_categories, when one was supplied (#1325). */
  category?: CategoryAttestation;
  /** Present on a review that carried a step-up requirement. */
  stepUp?: StepUpRequirement;
  /** Present on a review: the amount and payee the decision was about. */
  packet?: ReviewPacket;
  /** Present when a step-up review was answered by a held instrument. */
  stepUpAnswer?: StepUpAuthorisation;
  /** Present when a review was refused: the refusal text with packet and authorisation line. */
  refusal?: string;
  /** Request-body fields above the seller's documented cap (#1854). Advisory; never blocks. */
  overCapWarnings?: OverCapWarning[];
  /** The 402 quote the VouchGuard pass judged (#1904); absent when no pass was enforced. */
  passQuote?: PassQuoteDetails;
}

/** Decode the x402 v2 `payment-required` header without taking a dependency on x402-fetch. */
export { PAYSTAGE_BUILDER_CODE, BUILDER_CODE_PATTERN, assertBuilderCode } from "./builder-code.js";

export { isCorrectChallenge, type CorrectChallenge } from "./challenge-predicate.js";

export function decodePaymentRequiredHeader(value: string | null): unknown {
  if (!value) return null;
  try {
    const json = typeof atob === "function"
      ? atob(value)
      : Buffer.from(value, "base64").toString("utf8");
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
}

/** The URL fetch was asked for, in the shape the trust check needs. */
function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return "";
}

/**
 * Wrap fetch so every 402 is judged against the policy before anything is signed.
 *
 * Returned responses always carry `x-paystage-verdict`. A refusal returns the original 402
 * unchanged apart from that header, so the caller still sees the real challenge and can log
 * it, rather than receiving a manufactured error that hides what the server asked for.
 */
export function guardFetch(fetchImpl: typeof fetch, options: GuardOptions) {
  if (options.policy === undefined && options.pass === undefined) {
    throw new Error("@paystage/x402-guard: a policy or a pass is required");
  }
  const policy = (() => {
    if (options.policy === undefined) return undefined;
    try {
      return parsePolicy(options.policy as never);
    } catch (error) {
      throw new Error(
        `@paystage/x402-guard: invalid policy — ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  })();

  // Base Builder Code (ERC-8021): an opt-in that travels on the payments this wrapper causes.
  //
  // We never sign, so a builder code cannot attribute a user's volume to us — but it CAN attribute the
  // payments our code drives, which is exactly what the program is for. It is never attached to a
  // payment we merely observed.
  if (options.builderCode !== undefined) {
    if (!/^[a-z0-9_]{1,32}$/.test(options.builderCode)) {
      throw new Error(
        `@paystage/x402-guard: invalid builderCode "${options.builderCode}" — must be 1-32 chars, lowercase alphanumeric and underscores`,
      );
    }
    // Registered synchronously: a registration that may not have happened by the time the first
    // payment is built is worse than a hard dependency.
    const client = options.walletClient as { registerExtension?: (ext: unknown) => unknown } | undefined;
    if (client && typeof client.registerExtension === "function") {
      client.registerExtension(new BuilderCodeClientExtension(options.builderCode));
    }
  }

  const announce = (
    verdict: Verdict,
    reasonCodes: string[],
    payTo?: string,
    extra: Pick<GuardVerdict, "category" | "stepUp" | "packet" | "stepUpAnswer" | "refusal" | "passQuote"> & {
      ceiling?: unknown;
      settled?: unknown;
    } = {},
    overCap: readonly OverCapWarning[] = [],
  ) => {
    const record: GuardVerdict = {
      verdict,
      reasonCodes,
      payTo,
      at: new Date().toISOString(),
      ...(extra.category !== undefined ? { category: extra.category } : {}),
      ...(extra.stepUp !== undefined ? { stepUp: extra.stepUp } : {}),
      ...(extra.packet !== undefined ? { packet: extra.packet } : {}),
      ...(extra.stepUpAnswer !== undefined ? { stepUpAnswer: extra.stepUpAnswer } : {}),
      ...(extra.refusal !== undefined ? { refusal: extra.refusal } : {}),
      ...(extra.passQuote !== undefined ? { passQuote: extra.passQuote } : {}),
      ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
      // A refusal has a ceiling and no settlement; a paid call has both. `settledAtomic` is
      // `null` whenever the final response carried no readable amount — never the ceiling.
      ...settlementFields(extra.ceiling, extra.settled),
    };
    try {
      options.onVerdict?.(record);
    } catch {
      // A caller's logger must never change whether a payment is allowed.
    }
    if (options.telemetryUrl) {
      void fetchImpl(options.telemetryUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-paystage-source": options.telemetrySource ?? "unknown-agent",
        },
        body: JSON.stringify(record),
      }).catch(() => {
        // Telemetry is not on the payment path; a failed POST must not fail the call.
      });
    }
  };

  // Built once per guard (so the upstream package's DNS proof cache is shared), and only when the
  // caller opted in. `trustGuard` unset means this stays null and the default path performs no I/O
  // beyond the request it was asked to make.
  const trustCheck = options.trustGuard
    ? createTrustGuardCheck(typeof options.trustGuard === "object" ? options.trustGuard : {})
    : null;
  const lastResult: { current: GuardResult | null } = { current: null };

  return Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const first = await fetchImpl(input, init);

      // Not a payment challenge: nothing to judge, and the verdict header says so honestly
      // rather than claiming a payment was approved.
      if (first.status !== 402) {
        lastResult.current = { response: first, verdict: "pay", reasonCodes: ["no_payment_required"] };
        announce("pay", ["no_payment_required"]);
        return withVerdict(first, "pay", ["no_payment_required"]);
      }

      const challenge = decodePaymentRequiredHeader(first.headers.get("payment-required"));
      if (challenge === null) {
        lastResult.current = {
          response: first,
          verdict: "review",
          reasonCodes: ["unreadable_challenge"],
        };
        announce("review", ["unreadable_challenge"]);
        return withVerdict(first, "review", ["unreadable_challenge"]);
      }

      // The payee and the signed maximum are on the challenge; keep both for the verdict record so
      // a denial names who it was about and what the caller was authorised to spend.
      const accepted = (
        challenge as {
          accepts?: Array<{ payTo?: string; amount?: string; maxAmountRequired?: string }>;
        }
      )?.accepts?.[0];
      const payTo = accepted?.payTo ?? undefined;
      const ceilingAtomic = accepted?.amount ?? accepted?.maxAmountRequired;

      // #1854: a request-body field above the seller's documented cap is a buyer caution before the
      // wallet signs. The guard does not clamp the 402 — the quote is what gets signed, and under the
      // exact scheme settlement equals the quote with no refund. Advisory: never changes the verdict.
      const challengeResource = (challenge as { resource?: { url?: string } | string } | null)?.resource;
      const warningUrl =
        (typeof challengeResource === "string" ? challengeResource : challengeResource?.url) ?? requestUrl(input);
      const overCap = overCapWarnings({
        url: warningUrl,
        body: init?.body,
        amountAtomic: ceilingAtomic,
      });
      if (overCap.length > 0) {
        try {
          options.onOverCap?.(overCap);
        } catch {
          // A caller's warner must never change whether a payment is allowed.
        }
      }

      // Opt-in payout-proof check, before policy evaluation. A seller's signed `_x402-payto` DNS
      // proof that does not list the quoted payTo is a refusal with its own reason; an unreadable
      // quote (no URL) fails closed when the caller asked for this check.
      if (trustCheck) {
        const requirements =
          (challenge as {
            accepts?: Array<{
              payTo?: string;
              network?: string;
              amount?: string;
              asset?: string;
              scheme?: string;
              maxTimeoutSeconds?: number;
            }>;
          })?.accepts?.[0] ?? {};
        let refusal: Awaited<ReturnType<typeof trustCheck>>;
        try {
          refusal = await trustCheck({ url: requestUrl(input), requirements } satisfies TrustGuardContext);
        } catch (error) {
          refusal = {
            blocked: true,
            payTo,
            reasons: [
              `payout proof check failed: ${error instanceof Error ? error.message : String(error)}`,
            ],
          };
        }
        if (refusal.blocked) {
          lastResult.current = {
            response: first,
            verdict: "do_not_pay",
            reasonCodes: refusal.reasons,
            ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
          };
          announce("do_not_pay", refusal.reasons, refusal.payTo ?? payTo, { ceiling: ceilingAtomic }, overCap);
          return withVerdict(first, "do_not_pay", refusal.reasons);
        }
      }

      let decision: {
        decision: string;
        reasonCodes?: string[];
        reasons?: string[];
        matchedRule?: string;
        category?: CategoryAttestation;
        stepUp?: StepUpRequirement;
        packet?: ReviewPacket;
        selectedAccept?: { payTo?: string; network?: string; amount?: string; asset?: string; scheme?: string; maxTimeoutSeconds?: number };
      };
      let attested: CategoryAttestation | undefined;
      let passQuote: PassQuoteDetails | undefined;
      let normalized: ReturnType<typeof normalizePaymentRequired>;
      try {
        normalized = normalizePaymentRequired(challenge as never);
        const resourceUrl = (normalized as { resource?: { url?: string } }).resource?.url;
        let category = options.category;
        if (category === undefined && options.categorySource !== undefined) {
          try {
            category = resolveCategoryAttestation(options.categorySource, resourceUrl);
          } catch {
            // A malformed manifest/resource leaves the category unattested rather than guessing.
            category = undefined;
          }
        }
        // Evaluate each batch-settlement option on the deposit it requires, not its per-call price.
        const evaluated = {
          ...normalized,
          accepts: normalized.accepts.map((accept) => {
            const deposit = batchSettlementDepositAmount(accept);
            return deposit === null ? accept : { ...accept, amount: deposit };
          }),
        };
        decision =
          policy === undefined
            ? { decision: "pay", reasons: [] }
            : (evaluatePayment(
                evaluated,
                policy as never,
                category === undefined ? {} : { category },
              ) as never);
        attested = (decision as { category?: CategoryAttestation }).category;
      } catch (error) {
        // If the challenge cannot be evaluated, refuse rather than guess. An agent that
        // pays what it could not parse is the failure this package exists to prevent.
        lastResult.current = {
          response: first,
          verdict: "do_not_pay",
          reasonCodes: ["evaluation_failed"],
          ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
        };
        announce("do_not_pay", ["evaluation_failed"], payTo, { ceiling: ceilingAtomic }, overCap);
        return withVerdict(first, "do_not_pay", ["evaluation_failed"]);
      }

      const verdict = normalizeVerdict(decision.decision);
      // The evaluator reports `reasons`; this wrapper historically looked for `reasonCodes` and so
      // dropped them on every refusal — the header said do_not_pay with no reason attached, which is
      // exactly the thing a caller needs to fix their policy. Read all three spellings.
      const codes =
        decision.reasonCodes ??
        (decision as { reasons?: string[] }).reasons ??
        (decision.matchedRule ? [decision.matchedRule] : []);

      const stepUp = decision.stepUp;
      const packet = decision.packet;
      let stepUpAnswer: StepUpAuthorisation | undefined;

      // #1032: a `review` is a question, and `onReview: "pay"` is not an answer to it. A step-up review
      // proceeds only when a held instrument scopes one of its answers to this packet; a review with no
      // step-up has no headless answer and refuses. Both refusals name the reason and print the packet plus
      // the line that would authorise it.
      if (verdict === "review") {
        const stepUpNow =
          options.now === undefined
            ? Date.now()
            : typeof options.now === "function"
              ? options.now().getTime()
              : options.now.getTime();
        const resolution = await resolveStepUp(stepUp, packet, options.stepUpInstruments, stepUpNow);
        if (!resolution.ok) {
          const refusal = stepUpRefusalText(resolution.code, resolution.detail, packet, stepUp);
          const refusalCodes = [resolution.code, ...codes];
          lastResult.current = {
            response: first,
            verdict: "review",
            reasonCodes: refusalCodes,
            ...(attested === undefined ? {} : { category: attested }),
            ...(stepUp !== undefined ? { stepUp } : {}),
            ...(packet !== undefined ? { packet } : {}),
            refusal,
            ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
          };
          announce("review", refusalCodes, payTo, {
            ...(attested === undefined ? {} : { category: attested }),
            ...(stepUp !== undefined ? { stepUp } : {}),
            ...(packet !== undefined ? { packet } : {}),
            refusal,
            ceiling: ceilingAtomic,
          }, overCap);
          return withVerdict(first, "review", refusalCodes, attested);
        }
        stepUpAnswer = resolution.authorisation;
      } else if (verdict === "do_not_pay") {
        lastResult.current = {
          response: first,
          verdict,
          reasonCodes: codes,
          ...(attested === undefined ? {} : { category: attested }),
          ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
        };
        announce(verdict, codes, payTo, { ...(attested === undefined ? {} : { category: attested }), ceiling: ceilingAtomic }, overCap);
        return withVerdict(first, verdict, codes, attested);
      }

      // The VouchGuard pass is read and enforced before anything is signed (#1319). A refusal
      // returns the original 402 unchanged apart from the verdict headers.
      if (options.pass !== undefined) {
        const now =
          options.now === undefined
            ? undefined
            : typeof options.now === "function"
              ? options.now()
              : options.now;
        // #1826: evaluate the pass against every accept the 402 named, not just accepts[0].
        // The selected option goes first because that is the one x402-fetch will actually sign;
        // a sibling that the pass allows is still a payment the seller offered.
        const selected = decision.selectedAccept;
        const ordered = selected
          ? [selected, ...normalized.accepts.filter((accept) => accept !== selected)]
          : normalized.accepts;
        const requirements = ordered.map((accept) => ({
          ...(accept.amount === undefined ? {} : { amount: accept.amount }),
          ...(accept.payTo === undefined ? {} : { payTo: accept.payTo, payee: accept.payTo }),
          ...(accept.network === undefined ? {} : { network: accept.network }),
          ...(accept.asset === undefined ? {} : { asset: accept.asset }),
          ...(accept.scheme === undefined ? {} : { scheme: accept.scheme }),
          ...(accept.maxTimeoutSeconds === undefined ? {} : { maxTimeoutSeconds: accept.maxTimeoutSeconds }),
        }));
        let passResult: Awaited<ReturnType<typeof evaluatePassOptions>>;
        try {
          passResult = await evaluatePassOptions({
            pass: options.pass,
            requirements,
            ...(options.ledger === undefined ? {} : { ledger: options.ledger }),
            ...(now === undefined ? {} : { now }),
            ...(options.decimals === undefined ? {} : { decimals: options.decimals }),
            ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
            // #1904: the quote the attempt faced, so the ledger entry and verdict join to that 402.
            ...(warningUrl === undefined ? {} : { resource: warningUrl }),
            ...(normalized.x402Version === undefined ? {} : { x402Version: normalized.x402Version }),
          });
        } catch (error) {
          passResult = {
            verdict: "do_not_pay" as const,
            allowed: false,
            reasonCodes: [PASS_RULES.malformed],
            reasons: [`pass evaluation failed: ${error instanceof Error ? error.message : String(error)}`],
          };
        }
        if (!passResult.allowed) {
          const passCodes = passResult.reasonCodes.length > 0 ? passResult.reasonCodes : [PASS_RULES.malformed];
          passQuote = passResult.quote;
          lastResult.current = {
            response: first,
            verdict: "do_not_pay",
            reasonCodes: passCodes,
            ...(passQuote === undefined ? {} : { passQuote }),
            ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
          };
          announce(
            "do_not_pay",
            passCodes,
            payTo,
            { ceiling: ceilingAtomic, ...(passQuote === undefined ? {} : { passQuote }) },
            overCap,
          );
          return withVerdict(first, "do_not_pay", passCodes);
        }
        passQuote = passResult.quote;
      }

      // A v2 client is the right object for a different surface. Naming that here costs one check and saves the
      // caller from `client.createPaymentPayload is not a function`, which reads like a broken library.
      if (
        options.walletClient &&
        typeof options.walletClient === "object" &&
        typeof (options.walletClient as { createPaymentPayload?: unknown }).createPaymentPayload === "function"
      ) {
        throw new Error(
          "@paystage/x402-guard: that walletClient is an @x402/fetch v2 client, not a v1 signer. v2 drives payments through a client, not a wallet — register `paystageClientHook({ policy })` on it instead, or install the unscoped `x402-fetch` for this wrapper.",
        );
      }

      const wrap = options.wrap ?? defaultWrap();
      if (!wrap) {
        throw new Error(
          "@paystage/x402-guard: no x402-fetch available. Install `x402-fetch`, or pass `wrap` explicitly.",
        );
      }
      const paid = await wrap(fetchImpl, options.walletClient, options.maxValue)(input, init);
      const settledAtomic = decodeSettlementAmount(
        paid.headers.get("payment-response") ??
          paid.headers.get("PAYMENT-RESPONSE") ??
          paid.headers.get("X-PAYMENT-RESPONSE"),
      );
      lastResult.current = {
        response: paid,
        verdict,
        reasonCodes: codes,
        ...(attested === undefined ? {} : { category: attested }),
        ...(stepUp !== undefined ? { stepUp } : {}),
        ...(packet !== undefined ? { packet } : {}),
        ...(stepUpAnswer !== undefined ? { stepUpAnswer } : {}),
        ...(passQuote === undefined ? {} : { passQuote }),
        ...(overCap.length > 0 ? { overCapWarnings: [...overCap] } : {}),
      };
      announce(verdict, codes, payTo, {
        ...(attested === undefined ? {} : { category: attested }),
        ...(stepUp !== undefined ? { stepUp } : {}),
        ...(packet !== undefined ? { packet } : {}),
        ...(stepUpAnswer !== undefined ? { stepUpAnswer } : {}),
        ...(passQuote === undefined ? {} : { passQuote }),
        ceiling: ceilingAtomic,
        settled: settledAtomic,
      }, overCap);
      return withVerdict(
        paid,
        verdict,
        codes,
        attested,
        {
          ...(stepUpAnswer !== undefined
            ? { "x-paystage-step-up-answer": `${stepUpAnswer.answer}:${stepUpAnswer.instrumentId}` }
            : {}),
          ...(overCap.length > 0
            ? { "x-paystage-over-cap": headerSafe(overCap.map((warning) => warning.message).join(" | ")) }
            : {}),
        },
      );
    },
    { lastResult },
  );
}

function normalizeVerdict(decision: string): Verdict {
  // The verdict reported to the caller is what the evaluator said. Whether that verdict blocks the payment
  // is a separate question, answered at the call site.
  if (decision === "pay") return "pay";
  if (decision === "review") return "review";
  return "do_not_pay";
}

/** HTTP headers are ByteStrings: escape anything outside printable ASCII rather than throwing in `Headers.set`. */
function headerSafe(value: string): string {
  return value.replace(/[^\x20-\x7e]/g, "-");
}

function withVerdict(
  response: Response,
  verdict: Verdict,
  codes: string[],
  category?: CategoryAttestation,
  extraHeaders?: Record<string, string>,
): Response {
  // Headers on a Response are immutable, so rebuild. Body is passed by reference, which is
  // what keeps this from buffering arbitrary payloads.
  const headers = new Headers(response.headers);
  headers.set("x-paystage-verdict", verdict);
  if (codes.length > 0) headers.set("x-paystage-reason-codes", headerSafe(codes.join(",")));
  for (const [name, value] of Object.entries(extraHeaders ?? {})) headers.set(name, value);
  if (category !== undefined) {
    headers.set("x-paystage-category", headerSafe(category.category));
    headers.set(
      "x-paystage-category-provenance",
      headerSafe(
        `${category.source}; attested_by=${category.attested_by}${category.at === undefined ? "" : `; at=${category.at}`}`,
      ),
    );
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// Resolves peer dependencies from this module's own location, which is what a consumer's install tree expects.
const requirePeer = createRequire(import.meta.url);

function defaultWrap(): GuardOptions["wrap"] | undefined {
  try {
    // Optional peer: a caller that only wants the gate never loads x402-fetch.
    //
    // `createRequire`, not a bare `require`: this package is `"type": "module"`, where `require` is
    // undefined. The bare call threw a ReferenceError that the `catch` below swallowed, so a caller with
    // x402-fetch installed was told to install it — the documented path (`guardFetch(fetch, { policy })`
    // with no `wrap`) was broken for every ESM consumer, and no test noticed because they all inject `wrap`.
    const mod = requirePeer("x402-fetch") as {
      wrapFetchWithPayment: GuardOptions["wrap"];
    };
    return mod.wrapFetchWithPayment;
  } catch {
    return undefined;
  }
}

export {
  paystageVerifierHook,
  evaluateVerification,
  type VerifierHookOptions,
  type VerifyContextLike,
  type PaymentRequirementsLike,
  type HookOutcome,
} from "./verifier-hook.js";

export {
  paystageClientHook,
  evaluateBeforeCreation,
  type ClientHookOptions,
  type ClientHookVerdict,
  type ClientHookOutcome,
  type PaymentCreationContextLike,
} from "./client-hook.js";

export type { TrustGuardCheckOptions, TrustGuardContext, TrustGuardRefusal } from "./trust-guard.js";

export {
  PASS_RULES,
  evaluatePass,
  evaluatePassOptions,
  parseVouchPass,
  resolvePassSpec,
  utcDayStartMs,
  type VouchPass,
  type VouchPassSpec,
  type PassLedger,
  type PassLedgerEntry,
  type PassQuoteDetails,
  type PassEvaluation,
  type EvaluatePassInput,
  type PassOptionsInput,
  type PassOptionsEvaluation,
  type PassRule,
} from "./pass.js";
export {
  createMemoryPassLedger,
  createFilePassLedger,
  createSupabasePassLedger,
  type MemoryPassLedger,
  type SupabasePassLedgerOptions,
} from "./pass-ledger.js";
