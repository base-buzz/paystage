import { describe, it, expect } from "vitest";
import { x402Client } from "@x402/fetch";
import { guardedFetch, interpretOutcome } from "../src/index.js";
import { fakeScheme, paymentRequired, paymentRequiredHeader, policy, PAY_TO, USDC } from "./helpers.js";

const URL_UNDER_TEST = "https://api.example.com/paid";
const ATOMIC = "600000"; // 0.60 USDC

const stepUpPolicy = {
  ...policy,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  step_up: {
    amount_above: { value: "0.50", asset: "USDC", decimals: 6 },
    answers: ["pre_signed_allowance"],
  },
};

const instrument = {
  id: "mandate-1",
  answer: "pre_signed_allowance" as const,
  payee: PAY_TO,
  amountAtomic: ATOMIC,
  asset: USDC,
  expiresAt: "2999-01-01T00:00:00.000Z",
};

/**
 * The same 402-then-200 harness the other guarded-client tests use. Every request is recorded, so a
 * refusal is proven by the absence of a `PAYMENT-SIGNATURE` header and by zero scheme calls.
 */
function fakeFetch(amount: string) {
  const requests: Request[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request.clone());
    if (request.headers.has("PAYMENT-SIGNATURE")) {
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify(paymentRequired(amount)), {
      status: 402,
      headers: { "content-type": "application/json", "payment-required": paymentRequiredHeader(amount) },
    });
  };
  return { impl, requests };
}

function clientWith(signCalls: unknown[]) {
  return new x402Client().setSpendControls(false).register("eip155:8453", fakeScheme(signCalls));
}

describe("guardedFetch — step-up reviews (#1032)", () => {
  it("refuses a step-up review with no instrument, and never signs", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch(ATOMIC);

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy: stepUpPolicy,
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/stepup_not_authorised/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.has("PAYMENT-SIGNATURE")).toBe(false);
  });

  it("does not let a blanket onReview: pay rescue a step-up review", async () => {
    const signCalls: unknown[] = [];
    const { impl } = fakeFetch(ATOMIC);

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy: stepUpPolicy,
        onReview: "pay",
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/stepup_not_authorised/);

    expect(signCalls).toHaveLength(0);
  });

  it("proceeds with a valid instrument and records which answer was used", async () => {
    const signCalls: unknown[] = [];
    const verdicts: Array<Record<string, unknown>> = [];
    const { impl } = fakeFetch(ATOMIC);

    const response = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith(signCalls),
      policy: stepUpPolicy,
      stepUpInstruments: [instrument],
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v as unknown as Record<string, unknown>),
    });

    expect(response.status).toBe(200);
    expect(signCalls).toHaveLength(1);
    expect(verdicts.at(-1)?.verdict).toBe("review");
    expect(verdicts.at(-1)?.stepUpAnswer).toEqual({
      answer: "pre_signed_allowance",
      instrumentId: "mandate-1",
    });
    expect(verdicts.at(-1)?.stepUp).toBeDefined();
    expect(verdicts.at(-1)?.packet).toBeDefined();
  });

  it("refuses an expired instrument through the client hook and prints the authorisation line", async () => {
    const signCalls: unknown[] = [];
    const { impl } = fakeFetch(ATOMIC);

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy: stepUpPolicy,
        stepUpInstruments: [{ ...instrument, expiresAt: "2000-01-01T00:00:00.000Z" }],
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/stepup_instrument_expired[\s\S]*to authorise:/);

    expect(signCalls).toHaveLength(0);
  });

  it("refuses a review with no stepUp even with onReview: pay", async () => {
    const signCalls: unknown[] = [];
    const { impl } = fakeFetch("2000");
    const reviewPolicy = { ...policy, allowed_pay_to: [], unknown_payee: "review" };

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy: reviewPolicy,
        onReview: "pay",
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/stepup_absent/);

    expect(signCalls).toHaveLength(0);
  });
});

describe("interpretOutcome — a review is never permission", () => {
  it("refuses an undefined outcome when the last verdict was a review, whatever onReview says", () => {
    expect(interpretOutcome(undefined, "review", undefined, "pay")).toEqual({
      abort: true,
      reason: "paystage_unparseable_decision",
    });
  });

  it("accepts an explicit proceed only when it matches the recorded answer", () => {
    const answer = { answer: "pre_signed_allowance", instrumentId: "mandate-1" };
    expect(interpretOutcome({ proceed: true, stepUpAnswer: answer }, "review", answer, "refuse")).toBeUndefined();
  });

  it("refuses a proceed marker that does not match the check's own verdict", () => {
    expect(
      interpretOutcome(
        { proceed: true, stepUpAnswer: { answer: "second_key", instrumentId: "other" } },
        "review",
        { answer: "pre_signed_allowance", instrumentId: "mandate-1" },
        "pay",
      ),
    ).toEqual({ abort: true, reason: "paystage_unparseable_decision" });
  });
});
