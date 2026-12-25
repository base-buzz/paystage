import { describe, it, expect } from "vitest";
import { x402Client } from "@x402/fetch";
import { formatSettlementLine } from "@paystage/x402-guard";
import { guardedFetch, type VerdictLike } from "../src/index.js";
import { fakeScheme, paymentRequired, paymentRequiredHeader, policy } from "./helpers.js";

const URL_UNDER_TEST = "https://api.example.com/paid";
const CEILING = "10000";
const SETTLED = "1000";

/**
 * A 10,000-atomic ceiling settled at 1,000 — the `upto` case this row exists for. The first
 * response is the real challenge; the paid retry is the final response whose `PAYMENT-RESPONSE`
 * carries the settled amount.
 */
function fakeFetch(settledAmount: string | null | undefined) {
  const requests: Request[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    requests.push(request.clone());

    if (request.headers.has("PAYMENT-SIGNATURE")) {
      const headers = new Headers({ "content-type": "application/json" });
      if (settledAmount !== null && settledAmount !== undefined) {
        headers.set(
          "PAYMENT-RESPONSE",
          Buffer.from(
            JSON.stringify({
              success: true,
              transaction: "0xsettled",
              network: "eip155:8453",
              payer: "0xpayer",
              amount: settledAmount,
            }),
          ).toString("base64"),
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    return new Response(JSON.stringify(paymentRequired(CEILING)), {
      status: 402,
      headers: { "content-type": "application/json", "payment-required": paymentRequiredHeader(CEILING) },
    });
  };
  return { impl, requests };
}

function clientWith(signCalls: unknown[]) {
  return new x402Client().setSpendControls(false).register("eip155:8453", fakeScheme(signCalls));
}

describe("settled amount — the ceiling is an authorisation, not a charge", () => {
  it("reports ceiling, settled and delta decoded from PAYMENT-RESPONSE", async () => {
    const signCalls: unknown[] = [];
    const verdicts: VerdictLike[] = [];
    const { impl, requests } = fakeFetch(SETTLED);

    const response = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith(signCalls),
      policy, // 0.05 USDC cap = 50,000 atomic, so a 10,000 ceiling is allowed
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    expect(response.status).toBe(200);
    expect(signCalls).toHaveLength(1);
    expect(requests).toHaveLength(2);

    // One record, after the final response — not an early one with `settled: null`.
    expect(verdicts).toHaveLength(1);
    const record = verdicts[0]!;
    expect(record.verdict).toBe("pay");
    expect(record.ceilingAtomic).toBe("10000");
    expect(record.settledAtomic).toBe("1000");
    expect(record.deltaAtomic).toBe("9000");

    // The paying client's one line carries both numbers and the relation.
    expect(formatSettlementLine(record)).toBe(
      "ceiling 10,000 atomic, settled 1,000 atomic — respected, 9,000 under",
    );
  });

  it("reports settledAtomic: null when the header is absent — never the ceiling or 0", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch(null);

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
    expect(record.settledAtomic).toBeNull();
    expect(record.settledAtomic).not.toBe(record.ceilingAtomic);
    expect(record.settledAtomic).not.toBe("0");
    expect(record.deltaAtomic).toBeNull();
    expect(formatSettlementLine(record)).toBe("ceiling 10,000 atomic, settled: unknown");
  });

  it("fails if the ceiling is ever reported as the charge", async () => {
    const verdicts: VerdictLike[] = [];
    const { impl } = fakeFetch(SETTLED);

    await guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v),
    });

    const record = verdicts[0]!;
    // The header said 1,000. A record claiming 10,000 would be reporting the authorisation as
    // the charge, which is the exact bug this guard is for.
    expect(record.ceilingAtomic).toBe("10000");
    expect(record.settledAtomic).toBe("1000");
    expect(record.settledAtomic).not.toBe(record.ceilingAtomic);
    expect(record.settledAtomic).not.toBe("10000");
    expect(formatSettlementLine(record)).toContain("settled 1,000 atomic");
    expect(formatSettlementLine(record)).not.toContain("settled 10,000 atomic");
  });

  it("a non-payment call records unknown ceiling and settled amounts instead of inventing one", async () => {
    const verdicts: VerdictLike[] = [];
    const guarded = guardedFetch(URL_UNDER_TEST, {
      client: clientWith([]),
      policy,
      fetchImpl: async () => new Response("free", { status: 200 }),
      onVerdict: (v) => verdicts.push(v),
    });

    expect((await guarded).status).toBe(200);
    // A free call announces no payment-required verdict from the hook, so no fake charge exists.
    expect(verdicts).toEqual([]);
  });
});
