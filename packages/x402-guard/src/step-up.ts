/**
 * Answering a `step_up` review without a browser (#1032).
 *
 * `@paystage/preflight` returns `review` plus a `StepUpRequirement` (trigger, threshold, the answers the
 * principal pre-authorised) and a `ReviewPacket` (amount, payee, rule). A client guard that drops those two
 * fields leaves a headless caller with one choice — `onReview: "pay"` or refuse — and the first is the
 * defect: a blanket `pay` is not an answer to "prove the principal authorised this".
 *
 * This module carries the requirement and the packet into the verdict, and matches them against
 * **instruments** the caller already holds. An instrument is scoped to one answer, one payee, one atomic
 * amount, optionally one asset, and an expiry. Anything unknown, absent, expired or scoped differently is a
 * refusal with a named reason, never an allow.
 *
 * The refusal text prints the packet and the exact option shape that would authorise the payment, so a
 * caller reading a log learns what to change rather than only that it failed.
 */

import type { ReviewPacket, StepUpRequirement } from "@paystage/preflight";
import { humanToAtomic } from "@paystage/policy";
import { verify, type Mandate, type Revocation, type VerifyOptions } from "@paystage/mandate";

/** The headless answers `@paystage/policy` names. Repeated structurally so this module needs no runtime import. */
export type StepUpAnswer = "pre_signed_allowance" | "second_key" | "bounded_auto_approve";

/**
 * A pre-authorised instrument a caller holds before the payment is attempted.
 *
 * It is deliberately data: a mandate, allowance, co-signature or bounded auto-approval is verified by
 * whatever component issued it. The guard's job is to refuse to *match* one it cannot scope — it never
 * invents an approval and never treats an unknown instrument as permission.
 */
export interface StepUpInstrument {
  /** Stable id recorded on the verdict when this instrument authorises the payment. */
  id: string;
  /** The named answer this instrument satisfies; must be one of `stepUp.answers`. */
  answer: StepUpAnswer;
  /** The payee this instrument is scoped to. EVM addresses compare case-insensitively. */
  payee: string;
  /** The atomic token amount this instrument is scoped to (e.g. `"600000"` for 0.60 USDC). */
  amountAtomic: string;
  /** Optional token address; when set it must match the packet's asset. */
  asset?: string;
  /** ISO 8601 instant after which the instrument does not authorise. Required: no expiry is no instrument. */
  expiresAt: string;
}

/**
 * A `pre_signed_allowance` answer carried as a signed mandate (#1041).
 *
 * The plain `StepUpInstrument` is data the caller asserts; this one is an envelope the guard can
 * check by itself. Every fact a scope check needs comes out of the verified mandate, never out of
 * fields beside it: a payee or amount written next to an unverified envelope would be a claim the
 * signature does not cover.
 *
 * `keys` / `jwk` are the published verification key(s), `revocations` are the signed statements the
 * caller already holds. Omit `revocations` and the verdict says the revocation check is
 * `unverified` rather than implying it ran.
 */
export interface StepUpMandateInstrument {
  /** Stable id recorded on the verdict. */
  id: string;
  answer: "pre_signed_allowance";
  /** The signed mandate envelope; verified with `@paystage/mandate` before anything is matched. */
  mandate: unknown;
  /** One pinned published key. */
  jwk?: VerifyOptions["jwk"];
  /** A published key set, selected by the mandate's `kid`. */
  keys?: VerifyOptions["keys"];
  /** Signed revocation statements. Their source is the issuer (or any channel it published them on). */
  revocations?: readonly Revocation[];
}

/** Anything a caller can present as a step-up answer. */
export type StepUpCredential = StepUpInstrument | StepUpMandateInstrument;

/** Which instrument answered the step-up, recorded on the verdict. */
export interface StepUpAuthorisation {
  answer: StepUpAnswer;
  instrumentId: string;
  /** The verified mandate's serial, when the answer came from a signed mandate (#1041). */
  mandateSerial?: string;
  /** Scope checks that could not be performed locally; in v1 that is `scope.window_amount`. */
  unchecked?: string[];
  /** `checked` when the caller supplied revocation statements, `unverified` when it did not. */
  revocation?: "checked" | "unverified";
}

/** The stable reason a step-up review was refused. */
export type StepUpRefusalCode =
  | "stepup_absent"
  | "stepup_not_authorised"
  | "stepup_instrument_unreadable"
  | "stepup_instrument_answer_not_offered"
  | "stepup_instrument_expiry_unreadable"
  | "stepup_instrument_expired"
  | "stepup_instrument_payee_mismatch"
  | "stepup_instrument_amount_mismatch"
  | "stepup_instrument_asset_mismatch"
  | "stepup_mandate_unreadable"
  | "stepup_mandate_unsigned"
  | "stepup_mandate_invalid"
  | "stepup_mandate_expired"
  | "stepup_mandate_revoked"
  | "stepup_mandate_payee_mismatch"
  | "stepup_mandate_decimals_unreadable"
  | "stepup_mandate_per_payment_exceeded";

export type StepUpResolution =
  | { ok: true; authorisation: StepUpAuthorisation; detail: string }
  | { ok: false; code: StepUpRefusalCode; detail: string };

const ANSWERS: readonly StepUpAnswer[] = ["pre_signed_allowance", "second_key", "bounded_auto_approve"];

function isAnswer(value: unknown): value is StepUpAnswer {
  return typeof value === "string" && (ANSWERS as readonly string[]).includes(value);
}

function sameAddress(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function sameAmount(a: string, b: string): boolean {
  const left = a.trim();
  const right = b.trim();
  if (left === right) return true;
  try {
    return BigInt(left) === BigInt(right);
  } catch {
    return false;
  }
}

/** A packet is only usable when the fields a scope check needs are actually present. */
function packetIsUsable(packet: ReviewPacket | undefined): packet is ReviewPacket {
  return (
    packet !== undefined &&
    typeof packet.amount?.atomic === "string" &&
    packet.amount.atomic.length > 0 &&
    typeof packet.payee?.address === "string" &&
    packet.payee.address.length > 0 &&
    typeof packet.payee?.asset === "string"
  );
}

/** Decimals of the packet amount, derived from the atomic/human pair the evaluator produced. */
function packetDecimals(packet: ReviewPacket): number | null {
  const value = packet.amount.value;
  const atomic = packet.amount.atomic;
  if (!/^\d+(?:\.\d+)?$/.test(value) || !/^\d+$/.test(atomic)) return null;
  const fraction = value.includes(".") ? value.split(".")[1]!.length : 0;
  for (let decimals = fraction; decimals <= 18; decimals += 1) {
    try {
      if (humanToAtomic(value, decimals) === BigInt(atomic)) return decimals;
    } catch {
      // Too many decimal places for this reading; try the next one.
    }
  }
  return null;
}

function isMandateCredential(instrument: StepUpCredential): instrument is StepUpMandateInstrument {
  return typeof instrument === "object" && instrument !== null && "mandate" in instrument;
}

/**
 * Verify a signed mandate and match it against the packet's payee and amount (#1041).
 *
 * The mandate is checked by `@paystage/mandate` first: signature against the supplied published
 * key(s), the revocation statements the caller holds, and expiry. Only a verified mandate is scoped,
 * and every scope value is read from the signed object, never from a field beside it.
 */
async function resolveMandate(
  instrument: StepUpMandateInstrument,
  offered: readonly StepUpAnswer[],
  packet: ReviewPacket,
  now: number,
): Promise<{ ok: true; authorisation: StepUpAuthorisation } | { ok: false; code: StepUpRefusalCode; detail: string }> {
  if (!offered.includes("pre_signed_allowance")) {
    return {
      ok: false,
      code: "stepup_instrument_answer_not_offered",
      detail: `instrument ${instrument.id} answers pre_signed_allowance, which this step_up does not offer (${offered.join(", ")})`,
    };
  }

  const revocations = instrument.revocations;
  const verification = await verify(instrument.mandate, {
    ...(instrument.jwk === undefined ? {} : { jwk: instrument.jwk }),
    ...(instrument.keys === undefined ? {} : { keys: instrument.keys }),
    ...(revocations === undefined ? {} : { revocations }),
    now: new Date(now),
  });
  if (!verification.ok) {
    const serial =
      typeof (instrument.mandate as { serial?: unknown } | null)?.serial === "string"
        ? (instrument.mandate as { serial: string }).serial
        : "<no serial>";
    const code: StepUpRefusalCode =
      verification.status === "unsigned"
        ? "stepup_mandate_unsigned"
        : verification.status === "expired"
          ? "stepup_mandate_expired"
          : verification.status === "revoked"
            ? "stepup_mandate_revoked"
            : verification.status === "malformed"
              ? "stepup_mandate_unreadable"
              : "stepup_mandate_invalid";
    return {
      ok: false,
      code,
      detail: `instrument ${instrument.id} mandate ${serial} is ${verification.status}: ${verification.reason}`,
    };
  }

  const mandate: Mandate = verification.mandate;
  // `now < expires_at` is strict: the instant the mandate names is no longer an authorisation.
  if (Date.parse(mandate.expires_at) <= now) {
    return {
      ok: false,
      code: "stepup_mandate_expired",
      detail: `instrument ${instrument.id} mandate ${mandate.serial} is expired: expires_at ${mandate.expires_at} is not after the check time`,
    };
  }
  const allowed = mandate.scope.allowed_payees;
  if (allowed !== undefined && !allowed.some((payee) => sameAddress(payee, packet.payee.address))) {
    return {
      ok: false,
      code: "stepup_mandate_payee_mismatch",
      detail: `instrument ${instrument.id} mandate ${mandate.serial} allows payees [${allowed.join(", ")}], the packet names ${packet.payee.address}`,
    };
  }

  const decimals = packetDecimals(packet);
  if (decimals === null) {
    return {
      ok: false,
      code: "stepup_mandate_decimals_unreadable",
      detail: `instrument ${instrument.id} mandate ${mandate.serial} cannot be scoped: the packet's amount ${JSON.stringify(packet.amount.value)} and ${packet.amount.atomic} atomic do not agree at any decimals`,
    };
  }
  let perPayment: bigint;
  try {
    perPayment = humanToAtomic(mandate.scope.per_payment, decimals);
  } catch (error) {
    return {
      ok: false,
      code: "stepup_mandate_unreadable",
      detail: `instrument ${instrument.id} mandate ${mandate.serial} has an unreadable scope.per_payment ${JSON.stringify(mandate.scope.per_payment)} at ${decimals} decimals (${error instanceof Error ? error.message : String(error)})`,
    };
  }
  const amount = BigInt(packet.amount.atomic);
  if (amount > perPayment) {
    return {
      ok: false,
      code: "stepup_mandate_per_payment_exceeded",
      detail: `instrument ${instrument.id} mandate ${mandate.serial} has per_payment ${mandate.scope.per_payment}, the packet asks ${packet.amount.value} ${packet.amount.symbol} (${packet.amount.atomic} atomic)`,
    };
  }

  return {
    ok: true,
    authorisation: {
      answer: "pre_signed_allowance",
      instrumentId: instrument.id,
      mandateSerial: mandate.serial,
      // window_amount is defined over settled history the client guard does not hold, so it is
      // reported as unchecked rather than implied verified.
      unchecked: ["scope.window_amount"],
      revocation: revocations === undefined ? "unverified" : "checked",
    },
  };
}

/**
 * Decide whether a held instrument answers a step-up review.
 *
 * Fails closed at every branch: no `stepUp` means the review has no headless answer and is refused; a
 * missing, unreadable, expired, wrong-payee, wrong-amount or wrong-asset instrument is refused with the
 * field named. A valid instrument is the only allow.
 *
 * A `pre_signed_allowance` credential that carries a mandate is verified (`@paystage/mandate`) before
 * it is matched; a plain instrument is caller-asserted data, matched as before.
 */
export async function resolveStepUp(
  stepUp: StepUpRequirement | undefined,
  packet: ReviewPacket | undefined,
  instruments: readonly StepUpCredential[] | undefined,
  now: number = Date.now(),
): Promise<StepUpResolution> {
  if (stepUp === undefined) {
    return {
      ok: false,
      code: "stepup_absent",
      detail:
        "a review with no step_up has no answer a caller can give without a human: a blanket onReview: \"pay\" is not an approval",
    };
  }
  if (!packetIsUsable(packet)) {
    // A step-up we cannot scope is a step-up we cannot answer. This is not the same as "no requirement".
    return {
      ok: false,
      code: "stepup_not_authorised",
      detail: "step_up is present but the review packet has no amount/payee, so no instrument can be scoped to it",
    };
  }

  const offered = (stepUp.answers ?? []).filter(isAnswer);
  if (offered.length === 0) {
    return {
      ok: false,
      code: "stepup_instrument_answer_not_offered",
      detail: "step_up names no non-interactive answer, so no instrument can satisfy it",
    };
  }

  const held = instruments ?? [];
  if (held.length === 0) {
    return {
      ok: false,
      code: "stepup_not_authorised",
      detail: `step_up.${stepUp.trigger.replace(/^step_up\./, "")} requires one of: ${offered.join(", ")}`,
    };
  }

  // A specific refusal is more actionable than "no instrument": keep the first candidate that named the
  // offered answer but failed a scope check, and report that reason if nothing validates.
  let firstFailure: { code: StepUpRefusalCode; detail: string } | undefined;

  for (const instrument of held) {
    if (typeof instrument?.id !== "string" || instrument.id.length === 0 || !isAnswer(instrument.answer)) {
      firstFailure ??= {
        code: "stepup_instrument_unreadable",
        detail: "an instrument is missing a string id or a known answer",
      };
      continue;
    }
    if (!offered.includes(instrument.answer)) {
      firstFailure ??= {
        code: "stepup_instrument_answer_not_offered",
        detail: `instrument ${instrument.id} answers ${instrument.answer}, which this step_up does not offer (${offered.join(", ")})`,
      };
      continue;
    }
    if (isMandateCredential(instrument)) {
      const mandateResult = await resolveMandate(instrument, offered, packet, now);
      if (mandateResult.ok) {
        return {
          ok: true,
          authorisation: mandateResult.authorisation,
          detail: `step_up answered by pre_signed_allowance mandate ${mandateResult.authorisation.mandateSerial} (instrument ${instrument.id}); scope.window_amount unchecked, revocation ${mandateResult.authorisation.revocation}`,
        };
      }
      firstFailure ??= { code: mandateResult.code, detail: mandateResult.detail };
      continue;
    }
    if (typeof instrument.payee !== "string" || !sameAddress(instrument.payee, packet.payee.address)) {
      firstFailure ??= {
        code: "stepup_instrument_payee_mismatch",
        detail: `instrument ${instrument.id} is scoped to payee ${JSON.stringify(instrument.payee ?? null)}, the packet names ${packet.payee.address}`,
      };
      continue;
    }
    if (typeof instrument.amountAtomic !== "string" || !sameAmount(instrument.amountAtomic, packet.amount.atomic)) {
      firstFailure ??= {
        code: "stepup_instrument_amount_mismatch",
        detail: `instrument ${instrument.id} is scoped to amount ${JSON.stringify(instrument.amountAtomic ?? null)} atomic, the packet asks ${packet.amount.atomic} atomic`,
      };
      continue;
    }
    if (
      instrument.asset !== undefined &&
      (typeof instrument.asset !== "string" || !sameAddress(instrument.asset, packet.payee.asset))
    ) {
      firstFailure ??= {
        code: "stepup_instrument_asset_mismatch",
        detail: `instrument ${instrument.id} is scoped to asset ${JSON.stringify(instrument.asset ?? null)}, the packet names ${packet.payee.asset}`,
      };
      continue;
    }
    if (typeof instrument.expiresAt !== "string") {
      firstFailure ??= {
        code: "stepup_instrument_expiry_unreadable",
        detail: `instrument ${instrument.id} has no expiresAt, so it cannot be shown to be valid`,
      };
      continue;
    }
    const expiresAt = Date.parse(instrument.expiresAt);
    if (!Number.isFinite(expiresAt)) {
      firstFailure ??= {
        code: "stepup_instrument_expiry_unreadable",
        detail: `instrument ${instrument.id} has an unreadable expiresAt ${JSON.stringify(instrument.expiresAt)}`,
      };
      continue;
    }
    if (expiresAt <= now) {
      firstFailure ??= {
        code: "stepup_instrument_expired",
        detail: `instrument ${instrument.id} expired at ${instrument.expiresAt}`,
      };
      continue;
    }

    return {
      ok: true,
      authorisation: { answer: instrument.answer, instrumentId: instrument.id },
      detail: `step_up answered by ${instrument.answer} instrument ${instrument.id}`,
    };
  }

  if (firstFailure !== undefined) return { ok: false, ...firstFailure };
  return {
    ok: false,
    code: "stepup_not_authorised",
    detail: `no held instrument answers step_up.${stepUp.trigger.replace(/^step_up\./, "")}`,
  };
}

/**
 * One actionable line, printed with a refusal, naming the option shape that would authorise this packet.
 *
 * It is a template, not an approval: it tells the caller which fields to scope an instrument to, and every
 * value in it comes from the packet the evaluator produced.
 */
export function stepUpAuthorisationLine(
  packet: ReviewPacket | undefined,
  stepUp: StepUpRequirement | undefined,
): string {
  if (stepUp === undefined) {
    return "to authorise: this review carries no step_up, so no pre-authorised instrument is accepted — change the policy (or approve it through the human path)";
  }
  const answer = stepUp.answers?.[0] ?? "pre_signed_allowance";
  if (!packetIsUsable(packet)) {
    return `to authorise: attach a pre-authorised step-up instrument for this payment (no packet was returned, so its scope cannot be printed)`;
  }
  const instrument = {
    id: "<your-instrument-id>",
    answer,
    payee: packet.payee.address,
    amountAtomic: packet.amount.atomic,
    asset: packet.payee.asset,
    expiresAt: "<ISO-8601 instant after now>",
  };
  const plain = `to authorise: pass stepUpInstruments: [${JSON.stringify(instrument)}] to guardFetch / paystageClientHook`;
  if (answer !== "pre_signed_allowance") return plain;
  const mandate = {
    id: "<your-instrument-id>",
    answer: "pre_signed_allowance",
    mandate: "<the signed mandate envelope>",
    keys: ["<the published ES256 key(s) for its kid>"],
    revocations: ["<signed revocation statements you hold, if any>"],
  };
  return `${plain}\nor, with a signed mandate the guard verifies itself: stepUpInstruments: [${JSON.stringify(mandate)}]`;
}

/**
 * The multi-line refusal a caller sees: the named reason, the packet, and the line that would authorise it.
 * Deliberately plain text so it survives a log, a header and a chat message unchanged.
 */
export function stepUpRefusalText(
  code: StepUpRefusalCode,
  detail: string,
  packet: ReviewPacket | undefined,
  stepUp: StepUpRequirement | undefined,
): string {
  const lines = [`PayStage refused a step-up review: ${code} — ${detail}`];
  if (stepUp !== undefined) {
    lines.push(
      `step_up: trigger ${stepUp.trigger}, threshold ${stepUp.threshold}, answers ${stepUp.answers.join(", ")}, fallback ${stepUp.fallback}`,
    );
  }
  if (packetIsUsable(packet)) {
    lines.push(
      `packet: amount ${packet.amount.value} ${packet.amount.symbol} (${packet.amount.atomic} atomic) to payee ${packet.payee.address} on ${packet.payee.network}${packet.payee.origin ? ` (${packet.payee.origin})` : ""}`,
    );
  }
  lines.push(stepUpAuthorisationLine(packet, stepUp));
  return lines.join("\n");
}
