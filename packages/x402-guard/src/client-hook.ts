/**
 * The gate as an `@x402/core` client hook.
 *
 * `guardFetch` covers anyone paying through `x402-fetch`. Anyone driving `x402Client` directly — which is
 * what most SDK integrations do — got nothing, because the wrapper was one layer too high. Core exposes
 * `onBeforePaymentCreation`, which runs before a payment payload is created and can abort with a reason,
 * so the same gate belongs there as a single registration:
 *
 *   const client = x402Client.fromConfig({ schemes: [...] });
 *   client.onBeforePaymentCreation(paystageClientHook({ policy }));
 *
 * The same policy, the same verdicts, the same reason codes as every other surface in this project.
 *
 * ## Requirement-relative, not policy-relative
 *
 * A policy check answers "is this payee allowed and is this amount under my cap?" That is a *weaker*
 * question than "do the facts this signature commits to equal the requirement being asked for?" A valid
 * signature can name a payee on the allow-list but not the payee in the challenge, a settlement proxy the
 * requirement does not name, or an amount under the cap but not the price quoted. Agreeing with the weaker
 * requirement is not agreement with the requirement being asked, so the guard compares the signed facts
 * with the requirement itself and names the field that failed.
 */

import {
  evaluatePayment,
  resolveCategoryAttestation,
  type CategoryAttestation,
  type ReviewPacket,
  type StepUpRequirement,
} from "@paystage/preflight";
import { PASS_RULES, evaluatePass, evaluatePassOptions, type PassLedger, type VouchPassSpec } from "./pass.js";
import {
  resolveStepUp,
  stepUpRefusalText,
  type StepUpAuthorisation,
  type StepUpCredential,
} from "./step-up.js";
import {
  createTrustGuardCheck,
  type TrustGuardCheckOptions,
  type TrustGuardContext,
  type TrustGuardRefusal,
} from "./trust-guard.js";
import { batchSettlementDepositAmount } from "./batch-settlement.js";
import { settlementFields, type SettlementAmounts } from "./amounts.js";

/** The verdict a hook reports, with the step-up fields when the evaluator produced a review. */
export interface ClientHookVerdict extends SettlementAmounts {
  verdict: string;
  reasonCodes: string[];
  payTo?: string;
  /** The category attestation that matched allowed_categories, when one was supplied (#1325). */
  category?: CategoryAttestation;
  at: string;
  stepUp?: StepUpRequirement;
  packet?: ReviewPacket;
  stepUpAnswer?: StepUpAuthorisation;
  refusal?: string;
}

export interface PaymentRequirementsLike {
  scheme?: string;
  network?: string;
  amount?: string;
  maxAmountRequired?: string;
  asset?: string;
  payTo?: string;
  maxTimeoutSeconds?: number;
  /** x402 carries scheme-specific terms here, e.g. `assetTransferMethod` and a named settlement proxy. */
  extra?: Record<string, unknown>;
}

/** The `payload` half of an x402 `PaymentPayload` — the facts the signature actually commits to. */
export interface SignedPayloadLike {
  signature?: string;
  /** EIP-3009 `transferWithAuthorization`. */
  authorization?: {
    from?: string;
    to?: string;
    value?: string;
    validAfter?: string;
    validBefore?: string;
    nonce?: string;
  };
  /** Permit2 `PermitWitnessTransferFrom` — the x402 exact/upto Permit2 path. */
  permit2Authorization?: {
    from?: string;
    permitted?: { token?: string; amount?: string };
    spender?: string;
    nonce?: string;
    deadline?: string;
    witness?: { to?: string; validAfter?: string; facilitator?: string };
  };
}

/** A signed x402 object, when one is present in the context being judged. */
export interface PaymentPayloadLike {
  x402Version?: number;
  /** The requirement the signature was created against. In an attack this is the *weaker* one. */
  accepted?: PaymentRequirementsLike;
  payload?: SignedPayloadLike;
}

export interface PaymentCreationContextLike {
  paymentRequired?: {
    x402Version?: number;
    accepts?: PaymentRequirementsLike[];
    resource?: { url?: string } | string;
  };
  selectedRequirements?: PaymentRequirementsLike;
  /**
   * The signed object, when the caller is checking one that already exists. `onBeforePaymentCreation`
   * itself runs before a payload exists, so core does not pass this; a caller reusing
   * `evaluateBeforeCreation` as a pre-verification check can. When it is present the guard compares the
   * signature's facts with the requirement being asked, instead of trusting the payload's `accepted`.
   */
  paymentPayload?: PaymentPayloadLike;
}

export interface ClientHookOptions {
  /** Policy document or pre-parsed policy. Optional when a pass is supplied. */
  policy?: unknown;
  /**
   * The VouchGuard pass read before anything is signed (#1319). A pass row/object, a resolver
   * function, or `{ get() }` returning one. When present its limits are enforced as an
   * additional restriction beside the policy, and a refusal happens before payload creation.
   */
  pass?: VouchPassSpec;
  /** Per-pass spend ledger. Use `createFilePassLedger` for a budget that survives a restart. */
  ledger?: PassLedger;
  /** Injectable clock for expiry, W-03 and the fixed UTC day window. */
  now?: Date | (() => Date);
  /** Decimals of the challenge asset for the pass caps. Defaults to 6 (USDC). */
  decimals?: number;
  requestId?: string;
  /** Direct category attestation for the payment (#1325). */
  category?: CategoryAttestation;
  /** Seller manifest or directory record to resolve the route's seller-declared category from. */
  categorySource?: unknown;
  /**
   * Retained for source compatibility; a blanket `"pay"` no longer authorises a `review` (#1032).
   * A step-up review proceeds only through a matching `stepUpInstruments` entry.
   */
  onReview?: "pay" | "refuse";
  /** Pre-authorised answers for a step-up review; the only way a `review` proceeds (#1032). */
  stepUpInstruments?: readonly StepUpCredential[];
  /** Called with every decision, mirroring guardFetch's `onVerdict`. */
  onVerdict?: (v: ClientHookVerdict) => void;
  /**
   * Optional payout-proof identity check (`x402-trust-guard`, free mode). **Off by default.** When
   * set, the selected requirement's seller is checked for a signed `_x402-payto` DNS proof that
   * lists `payTo` before the requirement and policy are evaluated. The context must carry
   * `paymentRequired.resource.url`; if it does not, the check fails closed.
   */
  trustGuard?: boolean | TrustGuardCheckOptions;
}

// The trust check owns upstream DNS/board caches, so keep one per options object (the hook factory's
// stable object) rather than rebuilding it on every payment.
const trustChecks = new WeakMap<object, ReturnType<typeof createTrustGuardCheck>>();

function trustCheckFor(options: ClientHookOptions) {
  if (!options.trustGuard) return null;
  let check = trustChecks.get(options);
  if (!check) {
    check = createTrustGuardCheck(typeof options.trustGuard === "object" ? options.trustGuard : {});
    trustChecks.set(options, check);
  }
  return check;
}

/**
 * `proceed` is explicit on purpose: the fail-closed adapter around this hook must not infer permission from
 * `void`, and a `review` that was answered by an instrument has to say so rather than look like a `pay`.
 */
export type ClientHookOutcome =
  | void
  | { abort: true; reason: string }
  | { proceed: true; stepUpAnswer: StepUpAuthorisation };

/**
 * The settlement proxies an x402 Permit2 requirement names. `@x402/evm` uses these fixed addresses: the
 * exact-scheme proxy for `assetTransferMethod: "permit2"` and a different proxy for `upto`. They are
 * repeated here, not imported, so the base guard keeps no runtime dependency on the EVM scheme — the
 * requirement can also name its proxy explicitly in `extra`, which the fixtures do.
 */
const X402_EXACT_PERMIT2_PROXY = "0x402085c248EeA27D92E8b30b2C58ed07f9E20001";
const X402_UPTO_PERMIT2_PROXY = "0x4020A4f3b7b90ccA423B9fabCc0CE57C6C240002";

function isAddressLike(value: unknown): value is string {
  return typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);
}

function sameAddress(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/** Atomic amounts are integer strings; compare as BigInt so `"01000"` and `"1000"` are not a mismatch. */
function sameAmount(a: unknown, b: unknown): boolean {
  if (typeof a !== "string" && typeof a !== "number") return false;
  if (typeof b !== "string" && typeof b !== "number") return false;
  const left = String(a).trim();
  const right = String(b).trim();
  if (left === right) return true;
  try {
    return BigInt(left) === BigInt(right);
  } catch {
    return false;
  }
}

/** The settlement proxy a requirement names, if it names one. */
function namedSpender(requirements: PaymentRequirementsLike): string | null {
  const extra = requirements.extra ?? {};
  for (const candidate of [extra.spender, extra.proxy, extra.settlementProxy, extra.facilitatorAddress]) {
    if (isAddressLike(candidate)) return candidate;
  }
  if (extra.assetTransferMethod === "permit2") {
    return requirements.scheme === "upto" ? X402_UPTO_PERMIT2_PROXY : X402_EXACT_PERMIT2_PROXY;
  }
  return null;
}

interface SignedFacts {
  payTo?: string;
  amount?: string;
  asset?: string;
  spender?: string;
}

/**
 * Read the authority-relevant facts out of a signed payload. Deliberately structural: the guard does not
 * verify the cryptographic signature (that is the scheme's and facilitator's job); it checks that the
 * facts the signature commits to are the requirement's facts.
 */
function signedFacts(payload: PaymentPayloadLike | undefined): SignedFacts | null {
  const body = payload?.payload;
  if (!body) return null;
  const permit2 = body.permit2Authorization;
  if (permit2) {
    return {
      payTo: permit2.witness?.to,
      amount: permit2.permitted?.amount,
      asset: permit2.permitted?.token,
      spender: permit2.spender,
    };
  }
  const authorization = body.authorization;
  if (authorization) {
    return { payTo: authorization.to, amount: authorization.value };
  }
  return null;
}

interface RequirementFailure {
  field: string;
  detail: string;
}

/**
 * Compare the facts a signature commits to against the requirement being asked for.
 *
 * The failure this exists to catch: the signature is valid and agrees with a *weaker* requirement — the
 * policy's allow-list, the cap, any proxy — while disagreeing with the requirement the challenge actually
 * names. Agreement with a weaker requirement is not agreement with the one being asked.
 */
function checkRequirementRelative(
  facts: SignedFacts,
  requirements: PaymentRequirementsLike,
  permit2: boolean,
): RequirementFailure | null {
  const requiredAmount = requirements.amount ?? requirements.maxAmountRequired;

  const payToField = permit2 ? "witness.to" : "payTo";
  if (!sameAddress(facts.payTo, requirements.payTo)) {
    return {
      field: payToField,
      detail: `${payToField} ${JSON.stringify(facts.payTo ?? null)} does not equal the required payTo ${JSON.stringify(
        requirements.payTo ?? null,
      )}`,
    };
  }

  const spender = namedSpender(requirements);
  // A Permit2 signature always names the spender it authorises; if the requirement names one, an absent
  // or different spender is a mismatch too, so a payload that omits it fails closed rather than skipping.
  if (spender !== null && permit2 && !sameAddress(facts.spender, spender)) {
    return {
      field: "spender",
      detail: `spender ${JSON.stringify(facts.spender ?? null)} is not the settlement proxy the requirement names (${JSON.stringify(
        spender,
      )})`,
    };
  }

  if (!sameAmount(facts.amount, requiredAmount)) {
    const under =
      typeof facts.amount === "string" && typeof requiredAmount === "string"
        ? (() => {
            try {
              return BigInt(facts.amount) < BigInt(requiredAmount);
            } catch {
              return false;
            }
          })()
        : false;
    return {
      field: "amount",
      detail: `amount ${JSON.stringify(facts.amount ?? null)} ${
        under ? "is under" : "does not equal"
      } the required amount ${JSON.stringify(requiredAmount ?? null)}${
        under ? " — the signature agrees with a weaker cap, not the price being asked" : ""
      }`,
    };
  }

  if (requirements.asset !== undefined && !sameAddress(facts.asset, requirements.asset)) {
    return {
      field: "asset",
      detail: `asset ${JSON.stringify(facts.asset ?? null)} does not equal the required asset ${JSON.stringify(
        requirements.asset,
      )}`,
    };
  }

  return null;
}

/**
 * Run the gate for one payment-creation attempt.
 *
 * Exported separately from the hook factory so it can be tested — and reused — without constructing an
 * x402 client.
 */
export async function evaluateBeforeCreation(
  context: PaymentCreationContextLike,
  options: ClientHookOptions,
): Promise<ClientHookOutcome> {
  const requirements = context.selectedRequirements ?? context.paymentRequired?.accepts?.[0];
  if (!requirements) {
    return { abort: true, reason: "paystage_no_requirements" };
  }

  // The maximum the payer is about to sign for, read from the requirement the hook receives.
  const ceilingAtomic = requirements.amount ?? requirements.maxAmountRequired;

  // Every decision names the ceiling. Settlement is a fact about the final response, which does
  // not exist yet, so it is explicitly unknown (`null`) — never copied from the ceiling and never `0`.
  type VerdictExtra = Pick<ClientHookVerdict, "category" | "stepUp" | "packet" | "stepUpAnswer" | "refusal">;
  const report = (
    verdict: string,
    reasonCodes: string[],
    payTo?: string,
    extra: VerdictExtra = {},
    at = new Date().toISOString(),
  ) => {
    options.onVerdict?.({
      verdict,
      reasonCodes,
      ...(payTo === undefined ? {} : { payTo }),
      at,
      ...(extra.category === undefined ? {} : { category: extra.category }),
      ...(extra.stepUp === undefined ? {} : { stepUp: extra.stepUp }),
      ...(extra.packet === undefined ? {} : { packet: extra.packet }),
      ...(extra.stepUpAnswer === undefined ? {} : { stepUpAnswer: extra.stepUpAnswer }),
      ...(extra.refusal === undefined ? {} : { refusal: extra.refusal }),
      ...settlementFields(ceilingAtomic, null),
    });
  };

  // Opt-in payout-proof check, before the requirement-relative and policy checks. The caller asked
  // for this check, so a context that cannot name the resource URL fails closed rather than skipping.
  const trustCheck = trustCheckFor(options);
  if (trustCheck) {
    const trustResource = context.paymentRequired?.resource;
    const trustUrl = typeof trustResource === "string" ? trustResource : trustResource?.url ?? "";
    let refusal: TrustGuardRefusal;
    try {
      refusal = await trustCheck({
        url: trustUrl,
        requirements,
      } satisfies TrustGuardContext);
    } catch (error) {
      refusal = {
        blocked: true,
        payTo: requirements.payTo,
        reasons: [`payout proof check failed: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
    if (refusal.blocked) {
      report("do_not_pay", refusal.reasons, refusal.payTo ?? requirements.payTo);
      return { abort: true, reason: refusal.reasons[0] ?? "payout_proof_refused" };
    }
  }

  // Requirement-relative check, before the policy check. Policy answers the weaker question ("allowed
  // payee, under the cap"); this answers "are these the facts the requirement asked for?".
  const asked = requirements;
  const payload = context.paymentPayload;
  if (payload !== undefined) {
    const facts = signedFacts(payload);
    if (facts === null) {
      report("do_not_pay", ["requirement_unreadable"], asked.payTo);
      return {
        abort: true,
        reason:
          "paystage_requirement_unreadable: the signed payload carries no authorization facts the guard can compare with the requirement",
      };
    }
    const permit2 = Boolean(payload.payload?.permit2Authorization);
    const failure = checkRequirementRelative(facts, asked, permit2);
    if (failure !== null) {
      report("do_not_pay", ["requirement_mismatch"], asked.payTo);
      return { abort: true, reason: `paystage_requirement_mismatch: ${failure.detail}` };
    }
  } else if (context.selectedRequirements && context.paymentRequired?.accepts?.length) {
    // No signed payload yet: the thing about to be signed is `selectedRequirements`. It must be one of
    // the requirements the challenge actually named — a selected requirement that matches none of them is
    // a weaker requirement substituted for the one being asked.
    const named = context.paymentRequired.accepts.some(
      (accept) =>
        (accept.scheme ?? "exact") === (context.selectedRequirements?.scheme ?? "exact") &&
        (accept.network ?? "") === (context.selectedRequirements?.network ?? "") &&
        sameAddress(accept.asset, context.selectedRequirements?.asset) &&
        sameAddress(accept.payTo, context.selectedRequirements?.payTo) &&
        sameAmount(
          accept.amount ?? accept.maxAmountRequired,
          context.selectedRequirements?.amount ?? context.selectedRequirements?.maxAmountRequired,
        ),
    );
    if (!named) {
      const selected = context.selectedRequirements;
      report("do_not_pay", ["requirement_mismatch"], selected.payTo);
      return {
        abort: true,
        reason: `paystage_requirement_mismatch: selectedRequirements (payTo ${JSON.stringify(
          selected.payTo ?? null,
        )}, amount ${JSON.stringify(selected.amount ?? null)}) matches no requirement the challenge named`,
      };
    }
  }

  const amount = requirements.amount ?? requirements.maxAmountRequired;
  // For batch-settlement, the policy base is the deposit that leaves the wallet, not the per-call price.
  const policyAmount = batchSettlementDepositAmount(requirements) ?? amount;
  const value = policyAmount && /^\d+$/.test(policyAmount) ? (Number(policyAmount) / 1e6).toFixed(6) : null;
  if (value === null) {
    // Unpriceable is not permission. A payment we cannot read is a payment we cannot judge.
    report("do_not_pay", ["unreadable_amount"], requirements.payTo);
    return { abort: true, reason: "paystage_unreadable_amount" };
  }

  const at = new Date().toISOString();
  let policyVerdict: string | undefined;
  let policyReasonCodes: string[] = [];
  let attested: CategoryAttestation | undefined;
  let stepUp: StepUpRequirement | undefined;
  let packet: ReviewPacket | undefined;
  let stepUpAnswer: StepUpAuthorisation | undefined;

  if (options.policy !== undefined) {
    try {
      const resource = context.paymentRequired?.resource;
      const resourceUrl = typeof resource === "string" ? resource : resource?.url;
      let category = options.category;
      if (category === undefined && options.categorySource !== undefined) {
        try {
          category = resolveCategoryAttestation(options.categorySource, resourceUrl);
        } catch {
          category = undefined;
        }
      }
      const result = evaluatePayment(
        {
          x402Version: 2,
          accepts: [
            {
              scheme: requirements.scheme ?? "exact",
              network: requirements.network ?? "",
              amount: policyAmount,
              asset: requirements.asset ?? "",
              payTo: requirements.payTo ?? "",
              maxTimeoutSeconds: requirements.maxTimeoutSeconds ?? 300,
              ...(requirements.extra === undefined ? {} : { extra: requirements.extra }),
            },
          ],
          ...(resourceUrl === undefined ? {} : { resource: { url: resourceUrl } }),
        } as never,
        options.policy as never,
        category === undefined ? {} : { category },
      ) as {
        decision: string;
        reasons?: string[];
        stepUp?: StepUpRequirement;
        packet?: ReviewPacket;
        category?: CategoryAttestation;
      };

      policyVerdict = result.decision;
      policyReasonCodes = result.reasons ?? [];
      attested = result.category;
      stepUp = result.stepUp;
      packet = result.packet;

      if (policyVerdict === "do_not_pay") {
        report(policyVerdict, policyReasonCodes, requirements.payTo, { category: attested }, at);
        return { abort: true, reason: policyReasonCodes[0] ?? "paystage_do_not_pay" };
      }

      if (policyVerdict === "review") {
        const stepUpNow =
          options.now === undefined
            ? Date.now()
            : typeof options.now === "function"
              ? options.now().getTime()
              : options.now.getTime();
        const resolution = await resolveStepUp(stepUp, packet, options.stepUpInstruments, stepUpNow);
        if (!resolution.ok) {
          const refusal = stepUpRefusalText(resolution.code, resolution.detail, packet, stepUp);
          const refusalCodes = [resolution.code, ...policyReasonCodes];
          report("review", refusalCodes, requirements.payTo, { category: attested, stepUp, packet, refusal }, at);
          return { abort: true, reason: refusal };
        }
        stepUpAnswer = resolution.authorisation;
      }
    } catch (error) {
      // Fail closed, and name why.
      const message = error instanceof Error ? error.message : String(error);
      report("do_not_pay", ["evaluation_failed"], requirements.payTo, {}, at);
      return { abort: true, reason: `paystage_evaluation_failed: ${message}` };
    }
  }

  if (options.pass !== undefined) {
    const now =
      options.now === undefined
        ? undefined
        : typeof options.now === "function"
          ? options.now()
          : options.now;
    // #1904: the 402 the attempt faced, recorded with the decision so it joins to that quote.
    const passResource = context.paymentRequired?.resource;
    const passResourceUrl = typeof passResource === "string" ? passResource : passResource?.url;
    // #1826: when the client has not chosen an option yet, the pass must be judged against every
    // accept the challenge named. Judging accepts[0] alone refused payments a sibling would allow.
    const passRequirements =
      context.selectedRequirements !== undefined
        ? [requirements]
        : (context.paymentRequired?.accepts ?? []).length > 0
          ? (context.paymentRequired?.accepts ?? [])
          : [requirements];
    let passResult: Awaited<ReturnType<typeof evaluatePassOptions>>;
    try {
      passResult = await evaluatePassOptions({
        pass: options.pass,
        requirements: passRequirements.map((option) => ({
          ...(option.amount === undefined ? {} : { amount: option.amount }),
          ...(option.maxAmountRequired === undefined ? {} : { maxAmountRequired: option.maxAmountRequired }),
          ...(option.payTo === undefined ? {} : { payTo: option.payTo, payee: option.payTo }),
          ...(option.network === undefined ? {} : { network: option.network }),
          ...(option.asset === undefined ? {} : { asset: option.asset }),
          ...(option.scheme === undefined ? {} : { scheme: option.scheme }),
          ...(option.maxTimeoutSeconds === undefined ? {} : { maxTimeoutSeconds: option.maxTimeoutSeconds }),
        })),
        ...(options.ledger === undefined ? {} : { ledger: options.ledger }),
        ...(now === undefined ? {} : { now }),
        ...(options.decimals === undefined ? {} : { decimals: options.decimals }),
        ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
        ...(passResourceUrl === undefined ? {} : { resource: passResourceUrl }),
        ...(context.paymentRequired?.x402Version === undefined
          ? {}
          : { x402Version: context.paymentRequired.x402Version }),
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
      const codes = passResult.reasonCodes.length > 0 ? passResult.reasonCodes : [PASS_RULES.malformed];
      report("do_not_pay", codes, requirements.payTo, {}, at);
      return { abort: true, reason: `${codes[0]}: ${passResult.reasons[0] ?? "the pass refused this payment"}` };
    }
  }

  if (options.policy === undefined && options.pass === undefined) {
    report("do_not_pay", ["no_policy_or_pass"], requirements.payTo, {}, at);
    return { abort: true, reason: "paystage_no_policy_or_pass" };
  }

  if (policyVerdict === "review") {
    report("review", policyReasonCodes, requirements.payTo, { category: attested, stepUp, packet, stepUpAnswer }, at);
    return { proceed: true, stepUpAnswer: stepUpAnswer as StepUpAuthorisation };
  }

  report(policyVerdict ?? "pay", policyReasonCodes, requirements.payTo, { category: attested }, at);
  return;
}

/** The hook object to hand to `client.onBeforePaymentCreation(...)`. */
export function paystageClientHook(options: ClientHookOptions) {
  return (context: PaymentCreationContextLike) => evaluateBeforeCreation(context, options);
}
