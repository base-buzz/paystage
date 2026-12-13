import { describe, it, expect } from "vitest";
import { x402Client } from "@x402/fetch";
import { SettlementOverCeilingError } from "@paystage/x402-guard";
import { guardedFetch, type VerdictLike } from "../src/index.js";
import { fakeScheme, paymentRequired, paymentRequiredHeader, policy } from "./helpers.js";

const URL_UNDER_TEST = "https://api.example.com/paid";
const CEILING = "10000";

/**
 * A 402 challenge with a 10,000-atomic ceiling, then a paid 200 whose `PAYMENT-RESPONSE` reports
 * the settled amount.
 *
 * The header travels the real client path: `@x402/fetch`'s `wrapFetchWithPayment` returns the
 * second response untouched, so whatever a fixture puts on it is what `guardedFetch` decodes. That
 * is the drop-if check — if the header could not reach the recorder, this file would say so.
 */
function fakeFetch(receipt: {
  amount?: string;
  success?: boolean;
  omitHeader?: boolean;
  rawHeader?: string;
} = {}) {
  const requests: Request[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request.clone());

    if (request.headers.has("PAYMENT-SIGNATURE")) {
      const headers = new Headers({ "content-type": "application/json" });
      if (receipt.rawHeader !== undefined) {
        headers.set("PAYMENT-RESPONSE", receipt.rawHeader);
      } else if (!receipt.omitHeader) {
        const body: Record<string, unknown> = {
          success: receipt.success ?? true,
          transaction: "0xsettled",
          network: "eip155:8453",
          payer: "0xpayer",
        };
        if (receipt.amount !== undefined) body.amount = receipt.amount;
        headers.set("PAYMENT-RESPONSE", Buffer.from(JSON.stringify(body)).toString("base64"));
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    return new Response(JSON.stringify(paymentRequired(CEILING)), {
      status: 402,
      headers: {
        "content-type": "application/json",
        "payment-required": paymentRequiredHeader(CEILING),
      },
    });
  };
  return { impl, requests };
}

function clientWith(signCalls: unknown[]) {
  return new x402Client().setSpendControls(false).register("eip155:8453", fakeScheme(signCalls));
}

const KNOWN_KEYS = [
  "at",
  "ceilingAtomic",
  "deltaAtomic",
  "payTo",
  "reasonCodes",
  "settledAtomic",
  "verdict",
];

const UNKNOWN_KEYS = [
  "at",
  "ceilingAtomic",
  "deltaAtomic",
  "deltaReason",
  "payTo",
  "reasonCodes",
  "settledAtomic",
  "settledReason",
  "verdict",
];

describe("settled amount — the ceiling is an authorisation, not a charge", () => {
  it("the closure: a PAYMENT-RESPONSE header placed on the final response reaches the recorder", async () => {
    const signCalls: unknown[] = [];
    const verdicts: VerdictLike[] = [];
    const { impl, requests } = fakeFetch({ amount: "1000" });

    const response = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith(signCalls),
      policy, // 0.05 USDC cap = 50,000 atomic, so a 10,000 ceiling is allowed
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    expect(response.status).toBe(200);
    expect(signCalls).toHaveLength(1);
    expect(requests).toHaveLength(2);
    expect(verdicts).toHaveLength(1);
  });

  it("records the ceiling from selectedRequirements, the settled amount from PAYMENT-RESPONSE, and the delta", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({ amount: "1000" });

    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    expect(verdicts).toHaveLength(1);
    const record = verdicts[0]!;
    expect(record.verdict).toBe("pay");
    expect(record.ceilingAtomic).toBe("10000");
    expect(record.settledAtomic).toBe("1000");
    expect(record.deltaAtomic).toBe("9000");
    expect(record.deltaReason).toBeUndefined();
    expect(record.settledReason).toBeUndefined();
  });

  it("missing header: settledAtomic is unknown with a reason, and the delta is null", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({ omitHeader: true });

    const response = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    expect(response.status).toBe(200);
    expect(verdicts).toHaveLength(1);
    const record = verdicts[0]!;
    expect(record.ceilingAtomic).toBe("10000");
    // The two substitutions this test exists to forbid: the signed maximum, and zero.
    expect(record.settledAtomic).toBe("unknown");
    expect(record.settledAtomic).not.toBe(record.ceilingAtomic);
    expect(record.settledAtomic).not.toBe("0");
    expect(record.settledReason).toBe("payment_response_missing");
    expect(record.deltaAtomic).toBeNull();
    expect(record.deltaReason).toBe("settled_unknown");
  });

  it("undecodable header: settledAtomic is unknown, never zero", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({ rawHeader: "!!!not base64!!!" });

    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    const record = verdicts[0]!;
    expect(record.settledAtomic).toBe("unknown");
    expect(record.settledReason).toBe("payment_response_undecodable");
    expect(record.deltaAtomic).toBeNull();
    expect(record.deltaReason).toBe("settled_unknown");
  });

  it("a receipt with no amount is unknown, not zero", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({}); // success true, no amount field

    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    const record = verdicts[0]!;
    expect(record.settledAtomic).toBe("unknown");
    expect(record.settledReason).toBe("settlement_amount_missing");
    expect(record.deltaAtomic).toBeNull();
  });

  it("a failed settlement is unknown, even if a malformed receipt carries an amount", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({ success: false, amount: "1000" });

    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    const record = verdicts[0]!;
    expect(record.settledAtomic).toBe("unknown");
    expect(record.settledReason).toBe("settlement_unsuccessful");
    expect(record.deltaAtomic).toBeNull();
  });

  it("settled over ceiling: a named refusal, not a log line and a shrug", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch({ amount: "20000" }); // seller settled above the 10,000 ceiling

    const error = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(SettlementOverCeilingError);
    expect((error as Error).message).toMatch(/^paystage_settlement_over_ceiling:/);
    expect((error as SettlementOverCeilingError).code).toBe("paystage_settlement_over_ceiling");
    expect((error as SettlementOverCeilingError).ceilingAtomic).toBe("10000");
    expect((error as SettlementOverCeilingError).settledAtomic).toBe("20000");

    // The refusal is recorded with the violation named; it is not returned as a clean `pay`.
    expect(verdicts).toHaveLength(1);
    const record = verdicts[0]!;
    expect(record.verdict).toBe("do_not_pay");
    expect(record.reasonCodes).toContain("paystage_settlement_over_ceiling");
    expect(record.ceilingAtomic).toBe("10000");
    expect(record.settledAtomic).toBe("20000");
    expect(record.deltaAtomic).toBe("-10000");
  });

  it("invents no accounting field: the shape is exactly ceilingAtomic, settledAtomic, deltaAtomic and their reasons", async () => {
    const known: VerdictLike[] = [];
    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: fakeFetch({ amount: "1000" }).impl,
      onVerdict: (v) => known.push(v),
    });
    expect(Object.keys(known[0]!).sort()).toEqual(KNOWN_KEYS);
    expect(known[0]).not.toHaveProperty("underAtomic");
    expect(known[0]).not.toHaveProperty("amountAtomic");
    expect(known[0]).not.toHaveProperty("settlementReason");

    const unknown: VerdictLike[] = [];
    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: fakeFetch({ omitHeader: true }).impl,
      onVerdict: (v) => unknown.push(v),
    });
    expect(Object.keys(unknown[0]!).sort()).toEqual(UNKNOWN_KEYS);
    // Types, not just names: every amount is a string or the literal `unknown`, never a number.
    expect(typeof unknown[0]!.ceilingAtomic).toBe("string");
    expect(unknown[0]!.settledAtomic).toBe("unknown");
    expect(unknown[0]!.deltaAtomic).toBeNull();
  });
});
