import { afterEach, describe, expect, it, vi } from "vitest";
import { guardFetch } from "../src/index.js";
import { evaluateBeforeCreation, paystageClientHook } from "../src/client-hook.js";
import {
  createPayoutProofFetch,
  PROVEN_ADDRESS,
  RESOURCE_URL,
  SELLER_DOMAIN,
  SWAPPED_PAY_TO,
} from "./fixtures/payout-proof.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_pay_to: [PROVEN_ADDRESS.toLowerCase(), SWAPPED_PAY_TO.toLowerCase()],
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

function challengeResponse(payTo: string, resourceUrl = RESOURCE_URL): Response {
  const body = {
    x402Version: 2,
    resource: { url: resourceUrl },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "2000",
        asset: USDC,
        payTo,
        maxTimeoutSeconds: 300,
      },
    ],
  };
  return new Response("{}", {
    status: 402,
    headers: { "payment-required": btoa(JSON.stringify(body)) },
  });
}

function clientContext(payTo: string, resourceUrl?: string) {
  return {
    paymentRequired: {
      x402Version: 2,
      ...(resourceUrl ? { resource: { url: resourceUrl } } : {}),
      accepts: [
        {
          scheme: "exact",
          network: "eip155:8453",
          amount: "2000",
          asset: USDC,
          payTo,
          maxTimeoutSeconds: 300,
        },
      ],
    },
    selectedRequirements: {
      scheme: "exact",
      network: "eip155:8453",
      amount: "2000",
      asset: USDC,
      payTo,
      maxTimeoutSeconds: 300,
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("optional free-mode trust check (#1340)", () => {
  it("guardFetch refuses a 402 when the seller's signed _x402-payto DNS proof does not cover payTo", async () => {
    const fixture = createPayoutProofFetch();
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const seen: Array<{ verdict: string; reasonCodes: string[]; payTo?: string }> = [];
    const results: Array<{ dns_outcome?: string; verdict?: string }> = [];

    const guarded = guardFetch(async () => challengeResponse(SWAPPED_PAY_TO) as never, {
      policy,
      wrap: wrap as never,
      trustCheck: {
        fetch: fixture.fetch,
        onResult: (result) => results.push(result as { dns_outcome?: string; verdict?: string }),
      },
      onVerdict: (v) => seen.push(v),
    });

    const res = await guarded(RESOURCE_URL);

    expect(res.status).toBe(402); // the original challenge, not a manufactured error
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toBe("payout_proof_mismatch");
    expect(wrap).not.toHaveBeenCalled();
    expect(seen).toEqual([
      expect.objectContaining({ verdict: "do_not_pay", reasonCodes: ["payout_proof_mismatch"], payTo: SWAPPED_PAY_TO }),
    ]);
    // The fixture's signed proof really was read via DNS, and the refusal is the proof mismatch.
    expect(fixture.calls.some((url) => url.startsWith("https://cloudflare-dns.com/dns-query"))).toBe(true);
    expect(results.some((result) => result.dns_outcome === "mismatch")).toBe(true);
  });

  it("guardFetch pays with the existing verdict unchanged when the option is off, and makes no extra network call", async () => {
    const fixture = createPayoutProofFetch();
    const globalFetch = vi.fn(() => {
      throw new Error("default path must not make a network call");
    });
    vi.stubGlobal("fetch", globalFetch);
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const fetchImpl = vi.fn(async () => challengeResponse(SWAPPED_PAY_TO));

    const guarded = guardFetch(fetchImpl as never, { policy, wrap: wrap as never });
    const res = await guarded(RESOURCE_URL);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(fixture.calls).toEqual([]);
  });

  it("guardFetch allows a payTo the seller's signed DNS proof covers", async () => {
    const fixture = createPayoutProofFetch();
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));

    const guarded = guardFetch(async () => challengeResponse(PROVEN_ADDRESS) as never, {
      policy,
      wrap: wrap as never,
      trustCheck: { fetch: fixture.fetch },
    });
    const res = await guarded(RESOURCE_URL);

    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
    expect(fixture.calls.some((url) => url.startsWith("https://cloudflare-dns.com/dns-query"))).toBe(true);
    expect(fixture.calls.some((url) => url.includes(`/seller/${SELLER_DOMAIN}.json`))).toBe(true);
  });

  it("guardFetch pins the check to the requested URL, not a challenge resource URL naming another host", async () => {
    const fixture = createPayoutProofFetch();
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));

    const guarded = guardFetch(
      async () => challengeResponse(SWAPPED_PAY_TO, "https://other.example/paid") as never,
      { policy, wrap: wrap as never, trustCheck: { fetch: fixture.fetch } },
    );
    const res = await guarded(RESOURCE_URL);

    // The mismatch was found against seller.example (the requested host), not other.example.
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(res.headers.get("x-paystage-reason-codes")).toBe("payout_proof_mismatch");
    expect(fixture.calls.some((url) => url.includes("seller.example"))).toBe(true);
    expect(fixture.calls.some((url) => url.includes("other.example"))).toBe(false);
  });

  it("paystageClientHook refuses a 402 whose payTo is not covered by the seller's signed proof, naming the mismatch", async () => {
    const fixture = createPayoutProofFetch();
    const seen: Array<{ verdict: string; reasonCodes: string[]; payTo?: string }> = [];
    const out = await evaluateBeforeCreation(clientContext(SWAPPED_PAY_TO, RESOURCE_URL), {
      policy,
      trustCheck: { fetch: fixture.fetch },
      onVerdict: (v) => seen.push(v),
    });

    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) {
      expect(out.reason).toMatch(/^paystage_payout_proof_mismatch:/);
      expect(out.reason).toMatch(/isn't in the payout proof this seller published/i);
    }
    // The policy verdict is reported first, then the trust refusal that turns it into do_not_pay.
    expect(seen[0]).toMatchObject({ verdict: "pay", payTo: SWAPPED_PAY_TO });
    expect(seen.at(-1)).toEqual(
      expect.objectContaining({
        verdict: "do_not_pay",
        reasonCodes: ["payout_proof_mismatch"],
        payTo: SWAPPED_PAY_TO,
      }),
    );
  });

  it("paystageClientHook leaves the existing verdict unchanged and makes no network call when the option is off", async () => {
    const fixture = createPayoutProofFetch();
    const globalFetch = vi.fn(() => {
      throw new Error("default path must not make a network call");
    });
    vi.stubGlobal("fetch", globalFetch);

    const out = await evaluateBeforeCreation(clientContext(SWAPPED_PAY_TO, RESOURCE_URL), { policy });
    expect(out).toBeUndefined();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(fixture.calls).toEqual([]);
  });

  it("paystageClientHook allows a payTo the signed proof covers", async () => {
    const fixture = createPayoutProofFetch();
    const out = await evaluateBeforeCreation(clientContext(PROVEN_ADDRESS, RESOURCE_URL), {
      policy,
      trustCheck: { fetch: fixture.fetch },
    });
    expect(out).toBeUndefined();
    expect(fixture.calls.some((url) => url.startsWith("https://cloudflare-dns.com/dns-query"))).toBe(true);
  });

  it("does not run the network trust check when the local policy already refuses", async () => {
    const fixture = createPayoutProofFetch();
    const overCap = { ...clientContext(SWAPPED_PAY_TO, RESOURCE_URL) };
    overCap.paymentRequired.accepts[0].amount = "1000000";
    overCap.selectedRequirements.amount = "1000000";

    const out = await evaluateBeforeCreation(overCap, {
      policy,
      trustCheck: { fetch: fixture.fetch },
    });
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/exceeds max_amount/);
    expect(fixture.calls).toEqual([]);
  });

  it("fails closed when enabled without an absolute resource URL", async () => {
    const fixture = createPayoutProofFetch();
    const out = await evaluateBeforeCreation(clientContext(SWAPPED_PAY_TO), {
      policy,
      trustCheck: { fetch: fixture.fetch },
    });
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/trust_check_unavailable/);
    expect(fixture.calls).toEqual([]);
  });

  it("forces free mode even if a caller passes paid-mode fields through a cast", async () => {
    const fixture = createPayoutProofFetch();
    const out = await evaluateBeforeCreation(clientContext(SWAPPED_PAY_TO, RESOURCE_URL), {
      policy,
      trustCheck: { fetch: fixture.fetch, mode: "paid", apiKey: "platform-key", client: {} } as never,
    });
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/isn't in the payout proof/i);
    expect(fixture.calls.some((url) => url.startsWith("https://cloudflare-dns.com/dns-query"))).toBe(true);
  });

  it("hooks the trust check into paystageClientHook with a shared cache", async () => {
    const fixture = createPayoutProofFetch();
    const hook = paystageClientHook({ policy, trustCheck: { fetch: fixture.fetch } });
    const first = await hook(clientContext(SWAPPED_PAY_TO, RESOURCE_URL));
    const callsAfterFirst = fixture.calls.length;
    const second = await hook(clientContext(SWAPPED_PAY_TO, RESOURCE_URL));

    expect(first).toMatchObject({ abort: true });
    expect(second).toMatchObject({ abort: true });
    // Same origin/payTo hits x402-trust-guard's cache on the second call.
    expect(callsAfterFirst).toBeGreaterThan(0);
    expect(fixture.calls.length).toBe(callsAfterFirst);
  });
});
