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

/** Which instrument answered the step-up, recorded on the verdict. */
export interface StepUpAuthorisation {
  answer: StepUpAnswer;
  instrumentId: string;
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
  | "stepup_instrument_asset_mismatch";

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

/**
 * Decide whether a held instrument answers a step-up review.
 *
 * Fails closed at every branch: no `stepUp` means the review has no headless answer and is refused; a
 * missing, unreadable, expired, wrong-payee, wrong-amount or wrong-asset instrument is refused with the
 * field named. A valid instrument is the only allow.
 */
export function resolveStepUp(
  stepUp: StepUpRequirement | undefined,
  packet: ReviewPacket | undefined,
  instruments: readonly StepUpInstrument[] | undefined,
  now: number = Date.now(),
): StepUpResolution {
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
  return `to authorise: pass stepUpInstruments: [${JSON.stringify(instrument)}] to guardFetch / paystageClientHook`;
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
