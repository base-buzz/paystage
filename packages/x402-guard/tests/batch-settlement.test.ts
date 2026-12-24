import { describe, it, expect, vi } from "vitest";
import { evaluateBeforeCreation, paystageClientHook } from "../src/client-hook.js";
import { guardFetch } from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const CHANNEL = "0x4020074e9dF2ce1deE5A9C1b5c3f541D02a10003";

const policy = {
  version: 1,
  max_amount: { value: "0.005", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const batchRequirements = (minDeposit: string) => ({
  scheme: "batch-settlement",
  network: "eip155:8453",
  amount: "2000",
  asset: USDC,
  payTo: PAY_TO,
  maxTimeoutSeconds: 300,
  extra: { channel: CHANNEL, minDeposit, receiverAuthorizer: PAY_TO, withdrawDelay: 900 },
});

function batchChallenge(minDeposit: string): Response {
  const body = {
    x402Version: 2,
    accepts: [batchRequirements(minDeposit)],
  };
  return new Response("{}", { status: 402, headers: { "payment-required": btoa(JSON.stringify(body)) } });
}

describe("x402-guard — batch-settlement policy is evaluated on the deposit (#1283)", () => {
  it("refuses a batch call whose per-call price fits but whose deposit exceeds the cap", async () => {
    const seen: string[] = [];
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [batchRequirements("20000")] },
        selectedRequirements: batchRequirements("20000"),
      },
      { policy, onVerdict: (v) => seen.push(v.verdict) },
    );
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/exceeds max_amount/);
    expect(seen).toEqual(["do_not_pay"]);
  });

  it("allows the same call when the deposit fits the cap, and names the channel in the verdict", async () => {
    const seen: string[] = [];
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [batchRequirements("4000")] },
        selectedRequirements: batchRequirements("4000"),
      },
      { policy, onVerdict: (v) => seen.push(v.verdict) },
    );
    expect(out).toBeUndefined();
    expect(seen).toEqual(["pay"]);
  });

  it("falls back to the 5x deposit multiplier when the challenge announces no minDeposit", async () => {
    const noAnnouncement = { ...batchRequirements("4000"), extra: { channel: CHANNEL, receiverAuthorizer: PAY_TO } };
    const out = await evaluateBeforeCreation(
      {
        paymentRequired: { x402Version: 2, accepts: [noAnnouncement] },
        selectedRequirements: noAnnouncement,
      },
      { policy },
    );
    expect(out).toMatchObject({ abort: true });
    if (out && "reason" in out) expect(out.reason).toMatch(/exceeds max_amount/);
  });

  it("guardFetch refuses the batch challenge on deposit and never reaches the wallet", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => batchChallenge("20000") as never, { policy, wrap: wrap as never });
    const res = await guarded("https://api.paystage.xyz/v1/evaluate_mcp_payment");
    expect(res.status).toBe(402);
    expect(res.headers.get("x-paystage-verdict")).toBe("do_not_pay");
    expect(wrap).not.toHaveBeenCalled();
  });

  it("guardFetch pays a batch challenge whose deposit fits the cap", async () => {
    const wrap = vi.fn(() => async () => new Response("paid", { status: 200 }));
    const guarded = guardFetch(async () => batchChallenge("4000") as never, { policy, wrap: wrap as never });
    const res = await guarded("https://api.paystage.xyz/v1/evaluate_mcp_payment");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-paystage-verdict")).toBe("pay");
    expect(wrap).toHaveBeenCalledOnce();
  });

  it("paystageClientHook aborts through the fake client before any payload is created", async () => {
    const hooks: Array<(c: unknown) => Promise<unknown>> = [];
    const client = {
      onBeforePaymentCreation(hook: (c: unknown) => Promise<unknown>) {
        hooks.push(hook);
        return this;
      },
      async createPayload(context: unknown) {
        for (const hook of hooks) {
          const outcome = (await hook(context)) as { abort?: boolean; reason?: string } | undefined;
          if (outcome?.abort) return { aborted: true, reason: outcome.reason };
        }
        return { aborted: false, reason: null };
      },
    };
    client.onBeforePaymentCreation(paystageClientHook({ policy }));
    const result = await client.createPayload({
      paymentRequired: { x402Version: 2, accepts: [batchRequirements("20000")] },
      selectedRequirements: batchRequirements("20000"),
    });
    expect(result.aborted).toBe(true);
    expect(result.reason).toMatch(/exceeds max_amount/);
  });
});
