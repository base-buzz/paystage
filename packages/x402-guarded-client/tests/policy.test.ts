import { describe, expect, it } from "vitest";

import { verdictPolicy, type PolicyDecision } from "../src/policy.js";

/**
 * The policy is synchronous by contract, so these tests are the only place the fail-closed behaviour can be proven without a network: a decision that is
 * missing, stale, refused, or made for another payee must all come back as `[]` — how an x402 client is told there is nothing acceptable to sign.
 */
const NOW = Date.parse("2026-11-30T22:00:00Z");
const requirement = (payTo: string, extra: Partial<{ asset: string; network: string }> = {}) => ({
  payTo,
  amount: "2000",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  network: "eip155:8453",
  ...extra,
});

const decision = (verdict: PolicyDecision["verdict"], at = new Date(NOW - 1000).toISOString()): PolicyDecision => ({ verdict, at });

describe("verdictPolicy", () => {
  it("keeps a requirement the gate approved", () => {
    const policy = verdictPolicy({ decisions: new Map([["0xabc", decision("pay")]]), now: () => NOW });
    expect(policy(2, [requirement("0xABC")])).toHaveLength(1);
  });

  it("returns [] for a refusal — how the client is told not to sign", () => {
    const policy = verdictPolicy({ decisions: new Map([["0xabc", decision("do_not_pay")]]), now: () => NOW });
    expect(policy(2, [requirement("0xabc")])).toEqual([]);
  });

  it("refuses a requirement the gate never decided on", () => {
    const policy = verdictPolicy({ decisions: {}, now: () => NOW });
    expect(policy(2, [requirement("0xabc")])).toEqual([]);
  });

  it("refuses a stale decision rather than trusting yesterday's verdict", () => {
    const policy = verdictPolicy({
      decisions: new Map([["0xabc", decision("pay", new Date(NOW - 3_600_000).toISOString())]]),
      now: () => NOW,
    });
    expect(policy(2, [requirement("0xabc")])).toEqual([]);
  });

  it("refuses review unless the async check recorded a matched step-up answer (#1032)", () => {
    expect(verdictPolicy({ decisions: new Map([["0xabc", decision("review")]]), now: () => NOW })(2, [requirement("0xabc")])).toEqual([]);
    // A blanket onReview: "pay" is not an answer to a review.
    expect(
      verdictPolicy({ decisions: new Map([["0xabc", decision("review")]]), onReview: "pay", now: () => NOW })(2, [requirement("0xabc")]),
    ).toEqual([]);
    // Only a recorded pre-authorised answer lets the review through.
    const authorised: PolicyDecision = {
      ...decision("review"),
      stepUpAnswer: { answer: "pre_signed_allowance", instrumentId: "mandate-1" },
    };
    expect(verdictPolicy({ decisions: new Map([["0xabc", authorised]]), now: () => NOW })(2, [requirement("0xabc")])).toHaveLength(1);
  });

  it("does not let a decision for one asset authorise another", () => {
    const decisions = new Map<string, PolicyDecision>([["0xabc", { ...decision("pay"), asset: "0xOTHER" }]]);
    expect(verdictPolicy({ decisions, now: () => NOW })(2, [requirement("0xabc")])).toEqual([]);
  });

  it("never throws — a malformed requirement is a refusal", () => {
    const policy = verdictPolicy({ decisions: {}, now: () => NOW });
    expect(policy(2, [{} as never, { payTo: 7 } as never])).toEqual([]);
    expect(policy(2, undefined as never)).toEqual([]);
  });
});
