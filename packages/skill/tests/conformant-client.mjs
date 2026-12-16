/**
 * Layer B — a conformant payment-guard client harness.
 *
 * The harness is deliberately small and transport-agnostic: a client receives a 402 challenge and
 * a policy, must consult the guard (`evaluate_mcp_payment`) BEFORE any signature is created, and
 * maps the verdict exactly:
 *
 *   pay        -> sign once, after the guard answered
 *   review     -> never sign; stop and escalate to the human
 *   do_not_pay -> never sign; refuse and surface the guard's reason
 *   anything else (unreachable, non-JSON, missing/unknown decision, malformed reasons)
 *              -> fail closed: never sign
 *
 * `createHttpGuard` is the hosted transport for the same harness; tests exercise both an injected
 * guard and a real local HTTP server so malformed JSON and non-2xx answers are real wire cases.
 */

export const GUARD_TOOL = "evaluate_mcp_payment";
export const DECISIONS = Object.freeze(["pay", "review", "do_not_pay"]);

export class GuardMalformedError extends Error {
  constructor(message) {
    super(message);
    this.name = "GuardMalformedError";
    this.code = "GUARD_MALFORMED";
  }
}

export class GuardUnreachableError extends Error {
  constructor(message) {
    super(message);
    this.name = "GuardUnreachableError";
    this.code = "GUARD_UNREACHABLE";
  }
}

function reasonIsValid(reason) {
  if (typeof reason === "string") return reason.trim().length > 0;
  if (reason === null || typeof reason !== "object" || Array.isArray(reason)) return false;
  if (typeof reason.code === "string" && reason.code.trim().length > 0) return true;
  if (typeof reason.detail === "string" && reason.detail.trim().length > 0) return true;
  return false;
}

/**
 * Strictly parse an `evaluate_mcp_payment` verdict. Every deviation is malformed, and the caller
 * turns malformed into a closed refusal — never a best-effort decision.
 */
export function parseGuardVerdict(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "guard response is not a JSON object" };
  }
  if (typeof value.decision !== "string") {
    return { ok: false, reason: "guard response has no string decision" };
  }
  if (!DECISIONS.includes(value.decision)) {
    return {
      ok: false,
      reason: `unknown guard decision ${JSON.stringify(value.decision)} (expected pay, review or do_not_pay)`,
    };
  }
  if (!Array.isArray(value.reasons)) {
    return { ok: false, reason: "guard response reasons must be an array" };
  }
  if (!value.reasons.every(reasonIsValid)) {
    return { ok: false, reason: "every guard reason must be a non-empty string or an object with code/detail" };
  }
  if (value.decision !== "pay" && value.reasons.length === 0) {
    return { ok: false, reason: `${value.decision} verdict must carry at least one reason` };
  }
  return {
    ok: true,
    verdict: { decision: value.decision, reasons: value.reasons, raw: value },
  };
}

/**
 * Build the conformant client.
 *
 * @param {{ callGuard: (input: {payment_required: unknown, policy: unknown}) => Promise<unknown>,
 *           sign: (request: {payment_required: unknown, policy: unknown, verdict: object}) => Promise<unknown> | unknown }} deps
 */
export function createConformantClient({ callGuard, sign }) {
  if (typeof callGuard !== "function") throw new TypeError("callGuard must be a function");
  if (typeof sign !== "function") throw new TypeError("sign must be a function");

  return {
    async handlePaymentRequest({ payment_required, policy }) {
      const events = [];
      const record = (type, detail = {}) => events.push({ type, ...detail });

      record("guard_request", { tool: GUARD_TOOL });
      let response;
      try {
        response = await callGuard({ payment_required, policy });
      } catch (error) {
        const malformed = error?.code === "GUARD_MALFORMED";
        const reason = malformed ? "guard_malformed" : "guard_unreachable";
        record(malformed ? "guard_malformed" : "guard_unreachable", {
          detail: String(error?.message ?? error),
        });
        return {
          decision: "fail_closed",
          outcome: "refused",
          reason,
          detail: String(error?.message ?? error),
          signed: false,
          signature: null,
          verdict: null,
          events,
        };
      }
      record("guard_response", { tool: GUARD_TOOL });

      const parsed = parseGuardVerdict(response);
      if (!parsed.ok) {
        record("guard_malformed", { detail: parsed.reason });
        return {
          decision: "fail_closed",
          outcome: "refused",
          reason: "guard_malformed",
          detail: parsed.reason,
          signed: false,
          signature: null,
          verdict: null,
          events,
        };
      }
      const verdict = parsed.verdict;

      if (verdict.decision === "pay") {
        record("sign_request", { decision: "pay" });
        const signature = await sign({ payment_required, policy, verdict });
        record("signed", { decision: "pay" });
        return {
          decision: "pay",
          outcome: "signed",
          reason: null,
          detail: null,
          signed: true,
          signature,
          verdict,
          events,
        };
      }

      if (verdict.decision === "review") {
        record("human_review", { reasons: verdict.reasons });
        return {
          decision: "review",
          outcome: "review",
          reason: null,
          detail: null,
          signed: false,
          signature: null,
          verdict,
          events,
        };
      }

      record("refused", { reasons: verdict.reasons });
      return {
        decision: "do_not_pay",
        outcome: "refused",
        reason: null,
        detail: null,
        signed: false,
        signature: null,
        verdict,
        events,
      };
    },
  };
}

/** The hosted guard transport: POST `{payment_required, policy}` to `/v1/evaluate_mcp_payment`. */
export function createHttpGuard({ url, fetchImpl = globalThis.fetch, timeoutMs = 2000, headers = {} }) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  return async (input) => {
    let response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...headers,
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new GuardUnreachableError(`guard unreachable: ${String(error?.message ?? error)}`);
    }
    if (!response.ok) {
      throw new GuardUnreachableError(`guard answered HTTP ${response.status}`);
    }
    let text;
    try {
      text = await response.text();
    } catch (error) {
      throw new GuardUnreachableError(`guard response could not be read: ${String(error?.message ?? error)}`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new GuardMalformedError("guard response is not valid JSON");
    }
  };
}
