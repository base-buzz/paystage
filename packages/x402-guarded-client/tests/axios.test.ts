import { describe, it, expect } from "vitest";
import axios from "axios";
import { x402Client } from "@x402/axios";
import { guardedAxios } from "../src/index.js";
import { fakeScheme, paymentRequiredHeader, policy } from "./helpers.js";

const URL_UNDER_TEST = "https://api.example.com/paid";

function hasSignature(headers: unknown): boolean {
  const h = headers as { get?: (name: string) => unknown; [key: string]: unknown } | undefined;
  return Boolean(
    h?.get?.("PAYMENT-SIGNATURE") ??
      h?.["PAYMENT-SIGNATURE"] ??
      h?.["payment-signature"] ??
      h?.["Payment-Signature"],
  );
}

/**
 * An axios adapter that answers 402 until the request carries a payment signature, then 200.
 * It records each request so "no signature" is asserted on the wire, not only on the rejection.
 */
function fakeAdapter(amount: string) {
  const requests: unknown[] = [];
  const adapter = async (config: { headers?: unknown; url?: string }) => {
    requests.push(config.headers);
    if (hasSignature(config.headers)) {
      return { data: { ok: true }, status: 200, statusText: "OK", headers: {}, config };
    }
    const error = Object.assign(new Error("Request failed with status code 402"), {
      isAxiosError: true,
      config,
      response: {
        data: { error: "payment required" },
        status: 402,
        statusText: "Payment Required",
        headers: { "payment-required": paymentRequiredHeader(amount) },
        config,
        request: {},
      },
    });
    throw error;
  };
  return { adapter, requests };
}

function clientWith(signCalls: unknown[]) {
  return new x402Client().setSpendControls(false).register("eip155:8453", fakeScheme(signCalls));
}

describe("guardedAxios — fail-closed outcomes", () => {
  it("allow: the check approves, the payment is signed and the paid request goes out", async () => {
    const signCalls: unknown[] = [];
    const verdicts: string[] = [];
    const { adapter, requests } = fakeAdapter("2000");
    const api = guardedAxios(axios.create({ adapter }), {
      client: clientWith(signCalls),
      policy,
      onVerdict: (v) => verdicts.push(v.verdict),
    });

    const response = await api.get(URL_UNDER_TEST);

    expect(response.status).toBe(200);
    expect(verdicts).toEqual(["pay"]);
    expect(signCalls).toHaveLength(1);
    expect(requests).toHaveLength(2);
    expect(hasSignature(requests[1])).toBe(true);
  });

  it("refuse: an over-cap payment produces no signature and no paid request", async () => {
    const signCalls: unknown[] = [];
    const { adapter, requests } = fakeAdapter("1000000");
    const api = guardedAxios(axios.create({ adapter }), { client: clientWith(signCalls), policy });

    await expect(api.get(URL_UNDER_TEST)).rejects.toThrow(/Payment creation aborted/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
    expect(hasSignature(requests[0])).toBe(false);
  });

  it("network failure: a check that throws produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { adapter, requests } = fakeAdapter("2000");
    const api = guardedAxios(axios.create({ adapter }), {
      client: clientWith(signCalls),
      policy,
      check: async () => {
        throw new Error("getaddrinfo ENOTFOUND api.paystage.example");
      },
    });

    await expect(api.get(URL_UNDER_TEST)).rejects.toThrow(/paystage_check_failed/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("malformed response: a check that returns something unreadable produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { adapter, requests } = fakeAdapter("2000");
    const api = guardedAxios(axios.create({ adapter }), {
      client: clientWith(signCalls),
      policy,
      check: async () => "ok",
    });

    await expect(api.get(URL_UNDER_TEST)).rejects.toThrow(/paystage_unparseable_decision/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("timeout: a check that never settles produces no signature", async () => {
    const signCalls: unknown[] = [];
    const { adapter, requests } = fakeAdapter("2000");
    const api = guardedAxios(axios.create({ adapter }), {
      client: clientWith(signCalls),
      policy,
      timeoutMs: 25,
      check: () => new Promise(() => {}),
    });

    await expect(api.get(URL_UNDER_TEST)).rejects.toThrow(/paystage_check_timeout/);

    expect(signCalls).toHaveLength(0);
    expect(requests).toHaveLength(1);
  });

  it("a client that cannot register the hook is refused before the adapter runs", async () => {
    const { adapter, requests } = fakeAdapter("2000");
    expect(() =>
      guardedAxios(axios.create({ adapter }), { client: {} as never, policy }),
    ).toThrow(/cannot register onBeforePaymentCreation/);
    expect(requests).toHaveLength(0);
  });
});
