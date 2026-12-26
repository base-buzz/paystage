import { describe, expect, it } from "vitest";
import {
  LIVE_402_CLASSES,
  classifyLive402,
  isPaidSeller,
  type Live402Evidence,
} from "@/lib/live-402-class";

/**
 * #2052 (adopting ops #1706 / #1713): a 402 is a challenge only when it carries payment terms.
 *
 * The fixture that matters most is the Vercel `DEPLOYMENT_DISABLED` one: it is a 402 with a
 * plain-text body and no accepts, and the board must call it `deployment_disabled` - not an x402
 * seller, and not a paywall. The two hosts it was measured on are named in the module.
 */

const DISABLED_BODY = "Payment required\n\nDEPLOYMENT_DISABLED\n\nsyd1::abc123";

const vercelDisabled: Live402Evidence = {
  status: 402,
  headers: {
    "x-vercel-error": "DEPLOYMENT_DISABLED",
    "content-type": "text/plain; charset=utf-8",
    "content-length": "78",
  },
  body: DISABLED_BODY,
  accepts: [],
};

const x402Challenge: Live402Evidence = {
  status: 402,
  headers: { "payment-required": "eyJ4NDAyVmVyc2lvbiI6Mn0=" },
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      amount: "10000",
      payTo: "0xea8B7221507d1A0549e1ab96000a54401A7fDaC1",
    },
  ],
};

describe("classifyLive402", () => {
  it("labels a Vercel DEPLOYMENT_DISABLED 402 as deployment_disabled, not an x402 seller", () => {
    const verdict = classifyLive402(vercelDisabled);
    expect(verdict.state).toBe(LIVE_402_CLASSES.DEPLOYMENT_DISABLED);
    expect(verdict.x402).toBe(false);
    expect(isPaidSeller(verdict)).toBe(false);
    expect(verdict.deploymentDisabled).toBe(true);
    expect(verdict.hasAccepts).toBe(false);
    expect(verdict.paymentRequiredHeader).toBe(false);
    expect(verdict.payee).toBeNull();
    expect(verdict.reason).toContain("not an x402 seller");
  });

  it("reads the disabled marker from the body when the header is absent", () => {
    const verdict = classifyLive402({ status: 402, headers: {}, body: DISABLED_BODY });
    expect(verdict.state).toBe(LIVE_402_CLASSES.DEPLOYMENT_DISABLED);
    expect(verdict.deploymentDisabled).toBe(true);
  });

  it("labels a 402 with a PAYMENT-REQUIRED header and a payee as x402_402", () => {
    const verdict = classifyLive402(x402Challenge);
    expect(verdict.state).toBe(LIVE_402_CLASSES.X402_402);
    expect(verdict.x402).toBe(true);
    expect(isPaidSeller(verdict)).toBe(true);
    expect(verdict.payee).toBe("0xea8B7221507d1A0549e1ab96000a54401A7fDaC1");
  });

  it("reads accepts from a JSON body when no header is sent", () => {
    const verdict = classifyLive402({
      status: 402,
      headers: {},
      body: JSON.stringify({ x402Version: 1, accepts: [{ payTo: "0xabc", maxAmountRequired: "5000" }] }),
    });
    expect(verdict.state).toBe(LIVE_402_CLASSES.X402_402);
    expect(verdict.hasAccepts).toBe(true);
    expect(verdict.payee).toBe("0xabc");
  });

  it("labels a 402 with no terms and no Vercel marker as non_x402_402", () => {
    const verdict = classifyLive402({ status: 402, headers: { "content-type": "text/html" }, body: "<h1>quota</h1>" });
    expect(verdict.state).toBe(LIVE_402_CLASSES.NON_X402_402);
    expect(verdict.deploymentDisabled).toBe(false);
    expect(verdict.x402).toBe(false);
  });

  it("does not call a non-402 a challenge even when it carries accepts", () => {
    const verdict = classifyLive402({ ...x402Challenge, status: 200 });
    expect(verdict.state).toBe(LIVE_402_CLASSES.NOT_402);
    expect(isPaidSeller(verdict)).toBe(false);
  });

  it("prefers the terms over the disabled marker: a 402 that can be paid is a seller", () => {
    const verdict = classifyLive402({ ...x402Challenge, headers: { ...(x402Challenge.headers as Record<string, string>), "x-vercel-error": "DEPLOYMENT_DISABLED" } });
    expect(verdict.state).toBe(LIVE_402_CLASSES.X402_402);
  });
});
