import { describe, it, expect } from "vitest";
import { x402Client } from "@x402/fetch";
import { guardedFetch, createGuardedFetch } from "../src/index.js";
import { fakeScheme, paymentRequired, paymentRequiredHeader, policy } from "./helpers.js";

const URL_UNDER_TEST = "https://api.example.com/paid";

/**
 * A 402 then a 200. Every request is recorded so a refusal can be checked for the absence of a
 * `PAYMENT-SIGNATURE` header — the test is "no signature went out", not just "it threw".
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
    const header = paymentRequiredHeader(amount);
    return new Response(JSON.stringify(paymentRequired(amount)), {
      status: 402,
      headers: { "content-type": "application/json", "payment-required": header },
    });
  };
  return { impl, requests };
}

function clientWith(signCalls: unknown[]) {
  return new x402Client().setSpendControls(false).register("eip155:8453", fakeScheme(signCalls));
}

describe("guardedFetch — fail-closed outcomes", () => {
  it("allow: the check approves, the payment is signed and the paid request goes out", async () => {
    const signCalls: unknown[] = [];
    const verdicts: string[] = [];
    const { impl, requests } = fakeFetch("2000"); // 0.002 USDC against a 0.05 cap

    const response = await guardedFetch(URL_UNDER_TEST, {
      client: clientWith(signCalls),
      policy,
      fetchImpl: impl,
      onVerdict: (v) => verdicts.push(v.verdict),
    });

    expect(response.status).toBe(200);
    // The gate ran and said `pay`; the signature is downstream of a verdict, not of a default.
    expect(verdicts).toEqual(["pay"]);
    expect(signCalls).toHaveLength(1);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.headers.has("PAYMENT-SIGNATURE")).toBe(true);
  });

  it("refuse: an over-cap payment produces no signature and no paid request", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("1000000"); // 1.00 USDC against a 0.05 cap

    await expect(
      guardedFetch(URL_UNDER_TEST, { client: clientWith(signCalls), policy, fetchImpl: impl }),
    ).rejects.toThrow(/Payment creation aborted/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.has("PAYMENT-SIGNATURE")).toBe(false);
  });

  it("pass: an expired VouchGuard pass produces no signature even when the policy allows the payment", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");
    const expiredPass = {
      id: "pass_expired",
      maxPerCallUsdc: "0.50",
      maxPerDayUsdc: "5.00",
      expiresAt: "2026-01-01T00:00:00.000Z",
      payees: ["0x0000000000000000000000000000000000000001"],
      revokedAt: null,
    };

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy,
        pass: expiredPass,
        now: new Date("2026-12-15T00:00:00.000Z"),
        fetchImpl: impl,
      }),
    ).rejects.toThrow(/pass\.expired/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.has("PAYMENT-SIGNATURE")).toBe(false);
  });

  it("network failure: a check that throws produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy,
        fetchImpl: impl,
        check: async () => {
          throw new Error("ECONNREFUSED 127.0.0.1:443");
        },
      }),
    ).rejects.toThrow(/paystage_check_failed: ECONNREFUSED/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.headers.has("PAYMENT-SIGNATURE")).toBe(false);
  });

  it("timeout: a check that never settles produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy,
        fetchImpl: impl,
        timeoutMs: 25,
        check: () => new Promise(() => {}),
      }),
    ).rejects.toThrow(/paystage_check_timeout/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("malformed response: a check that returns something unreadable produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy,
        fetchImpl: impl,
        check: async () => ({ decision: "maybe" }),
      }),
    ).rejects.toThrow(/paystage_unparseable_decision/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("silent allow: a check that returns nothing without a verdict is refused", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith(signCalls),
        policy,
        fetchImpl: impl,
        check: async () => undefined,
      }),
    ).rejects.toThrow(/paystage_unparseable_decision/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("a client that cannot register the hook is refused before any request", async () => {
    const signCalls: unknown[] = [];
    const { impl, requests } = fakeFetch("2000");
    const ungateable = { createPaymentPayload: async () => ({}) } as never;

    expect(() => createGuardedFetch({ client: ungateable, policy, fetchImpl: impl })).toThrow(
      /cannot register onBeforePaymentCreation/,
    );
    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it("the verdict reports the payee and the rule that fired", async () => {
    const seen: Array<{ verdict: string; reasonCodes: string[] }> = [];
    const { impl } = fakeFetch("1000000");

    await expect(
      guardedFetch(URL_UNDER_TEST, {
        client: clientWith([]),
        policy,
        fetchImpl: impl,
        onVerdict: (v) => seen.push({ verdict: v.verdict, reasonCodes: v.reasonCodes }),
      }),
    ).rejects.toThrow();

    expect(seen).toHaveLength(1);
    expect(seen[0]?.verdict).toBe("do_not_pay");
    expect(seen[0]?.reasonCodes.join(" ")).toMatch(/exceeds max_amount/);
  });

  it("the one-line swap from wrapFetchWithPayment is per-call guard options, not a new client", async () => {
    const signCalls: unknown[] = [];
    const { impl } = fakeFetch("2000");
    const client = clientWith(signCalls);

    const run = createGuardedFetch({ client, policy, fetchImpl: impl });
    const first = await run(URL_UNDER_TEST);
    const second = await run(URL_UNDER_TEST);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // One hook registration, applied to both payments — and each was judged separately.
    expect(signCalls).toHaveLength(2);
  });
});
