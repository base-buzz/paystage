import { describe, it, expect, vi } from "vitest";
import { guardFetch, resolveStepUp, type StepUpInstrument } from "../src/index.js";
import { evaluateBeforeCreation } from "../src/client-hook.js";

const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAY_TO = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const OTHER_PAY_TO = "0x2222222222222222222222222222222222222222";
const ATOMIC = "600000"; // 0.60 USDC

const policy = {
  version: 1,
  max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PAY_TO],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:84532" }],
  allowed_networks: ["eip155:84532"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
  step_up: {
    amount_above: { value: "0.50", asset: "USDC", decimals: 6 },
    answers: ["pre_signed_allowance", "second_key"],
  },
};

const challengeBody = (amount: string, payTo = PAY_TO) => ({
  x402Version: 2,
  resource: { url: "https://api.example.com/paid" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:84532",
      amount,
      asset: USDC,
      payTo,
      maxTimeoutSeconds: 300,
    },
  ],
});

const challenge = (amount: string, payTo = PAY_TO) =>
  new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(challengeBody(amount, payTo))) },
  });

const paidOk = () => new Response("paid", { status: 200 });

const instrument = (overrides: Partial<StepUpInstrument> = {}): StepUpInstrument => ({
  id: "mandate-1",
  answer: "pre_signed_allowance",
  payee: PAY_TO,
  amountAtomic: ATOMIC,
  asset: USDC,
  expiresAt: "2999-01-01T00:00:00.000Z",
  ...overrides,
});

describe("step-up reviews reach the client verdict", () => {
  it("carries stepUp (trigger, threshold, answers) and packet (amount, payee) into GuardVerdict", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy,
      wrap: wrap as never,
      onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
    });

    const res = await guarded("https://api.example.com/paid");
    const verdict = seen.at(-1)!;

    expect(verdict.verdict).toBe("review");
    expect(verdict.stepUp).toMatchObject({
      trigger: "step_up.amount",
      threshold: "0.50 USDC",
      answers: ["pre_signed_allowance", "second_key"],
    });
    expect(verdict.packet).toMatchObject({
      amount: { atomic: ATOMIC, symbol: "USDC" },
      payee: { address: PAY_TO, network: "eip155:84532" },
    });

    // No instrument held, so the outcome is a refusal with a named reason — not a silent pay.
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_not_authorised");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("prints the packet and the line that would authorise it on refusal", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, { policy, wrap: wrap as never });

    const res = await guarded("https://api.example.com/paid");
    const last = (guarded as unknown as { lastResult: { current: { refusal?: string } } }).lastResult.current;

    expect(res.status).toBe(402);
    expect(last.refusal).toContain("PayStage refused a step-up review: stepup_not_authorised");
    expect(last.refusal).toContain(`packet: amount 0.6 USDC (${ATOMIC} atomic) to payee ${PAY_TO}`);
    expect(last.refusal).toContain("to authorise: pass stepUpInstruments:");
    expect(last.refusal).toContain(`"payee":"${PAY_TO}"`);
    expect(last.refusal).toContain(`"amountAtomic":"${ATOMIC}"`);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("proceeds with a valid instrument for the named answer and records which answer was used", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy,
      wrap: wrap as never,
      stepUpInstruments: [instrument()],
      onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>),
    });

    const res = await guarded("https://api.example.com/paid");
    expect(res.status).toBe(200);
    expect(wrap).toHaveBeenCalledOnce();
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(res.headers.get("x-paystage-step-up-answer")).toBe("pre_signed_allowance:mandate-1");
    expect(seen.at(-1)?.stepUpAnswer).toEqual({ answer: "pre_signed_allowance", instrumentId: "mandate-1" });
  });

  it("refuses an expired instrument and names the expiry", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy,
      wrap: wrap as never,
      stepUpInstruments: [instrument({ expiresAt: "2000-01-01T00:00:00.000Z" })],
    });

    const res = await guarded("https://api.example.com/paid");
    const last = (guarded as unknown as { lastResult: { current: { refusal?: string } } }).lastResult.current;
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_instrument_expired");
    expect(last.refusal).toContain("stepup_instrument_expired");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses an instrument scoped to a different payee and names both addresses", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy,
      wrap: wrap as never,
      stepUpInstruments: [instrument({ payee: OTHER_PAY_TO })],
    });

    const res = await guarded("https://api.example.com/paid");
    const last = (guarded as unknown as { lastResult: { current: { refusal?: string } } }).lastResult.current;
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_instrument_payee_mismatch");
    expect(last.refusal).toContain("stepup_instrument_payee_mismatch");
    expect(last.refusal).toContain(OTHER_PAY_TO);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses an instrument scoped to a different amount and names both amounts", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy,
      wrap: wrap as never,
      stepUpInstruments: [instrument({ amountAtomic: "500000" })],
    });

    const res = await guarded("https://api.example.com/paid");
    const last = (guarded as unknown as { lastResult: { current: { refusal?: string } } }).lastResult.current;
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_instrument_amount_mismatch");
    expect(last.refusal).toContain("stepup_instrument_amount_mismatch");
    expect(last.refusal).toContain("500000");
    expect(last.refusal).toContain(ATOMIC);
    expect(wrap).not.toHaveBeenCalled();
  });

  it("refuses an instrument whose answer the step_up did not offer", async () => {
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC) as never, {
      policy: { ...policy, step_up: { ...policy.step_up, answers: ["pre_signed_allowance"] } },
      wrap: wrap as never,
      stepUpInstruments: [instrument({ answer: "second_key" })],
    });

    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_instrument_answer_not_offered");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("never proceeds on a review with no stepUp, even with a blanket onReview: pay", async () => {
    const reviewPolicy = { ...policy, allowed_pay_to: [OTHER_PAY_TO], unknown_payee: "review" };
    const wrap = vi.fn(() => async () => paidOk());
    const guarded = guardFetch(async () => challenge(ATOMIC, PAY_TO) as never, {
      policy: reviewPolicy,
      wrap: wrap as never,
      onReview: "pay",
      stepUpInstruments: [instrument()],
    });

    const res = await guarded("https://api.example.com/paid");
    expect(res.headers.get("x-paystage-verdict")).toBe("review");
    expect(res.headers.get("x-paystage-reason-codes")).toContain("stepup_absent");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("the client hook returns an explicit proceed marker for a valid instrument", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [challengeBody(ATOMIC).accepts[0]] },
        selectedRequirements: challengeBody(ATOMIC).accepts[0],
      },
      { policy, stepUpInstruments: [instrument()], onVerdict: (v) => seen.push(v as unknown as Record<string, unknown>) },
    );

    expect(out).toEqual({ proceed: true, stepUpAnswer: { answer: "pre_signed_allowance", instrumentId: "mandate-1" } });
    expect(seen.at(-1)?.stepUpAnswer).toEqual({ answer: "pre_signed_allowance", instrumentId: "mandate-1" });
  });

  it("the client hook aborts a review with no instrument and names the reason", async () => {
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [challengeBody(ATOMIC).accepts[0]] },
        selectedRequirements: challengeBody(ATOMIC).accepts[0],
      },
      { policy },
    );

    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) {
      expect(out.reason).toContain("stepup_not_authorised");
      expect(out.reason).toContain("to authorise:");
    }
  });
});

describe("resolveStepUp direct contract", () => {
  it("treats an absent stepUp as refused, not as permission", async () => {
    expect(await resolveStepUp(undefined, undefined, [instrument()])).toMatchObject({ ok: false, code: "stepup_absent" });
  });

  it("treats an absent instrument list as refusal, never as a default allowance", async () => {
    const stepUp = {
      schema: "paystage.step-up.v1" as const,
      trigger: "step_up.amount" as const,
      threshold: "0.50 USDC",
      answers: ["pre_signed_allowance" as const],
      fallback: "human" as const,
    };
    const packet = {
      schema: "paystage.review-packet.v1" as const,
      amount: { value: "0.60", symbol: "USDC", atomic: ATOMIC, share: { of: null, denominator: "unknown", ratio: "unknown" } },
      payee: { address: PAY_TO, network: "eip155:84532", asset: USDC, symbol: "USDC" },
      rule: "step_up.amount: over threshold",
      checked: [],
      not_checked: [],
      decision: { question: "Pay 0.60 USDC?", options: ["pay", "refuse"] as [string, string] },
    };
    expect(await resolveStepUp(stepUp, packet, undefined)).toMatchObject({ ok: false, code: "stepup_not_authorised" });
  });
});
