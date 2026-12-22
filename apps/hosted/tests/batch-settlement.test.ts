/**
 * #1283 — accept x402 batch-settlement on the hosted endpoints.
 *
 * One ERC-3009 deposit opens a channel; the first call is served on that deposit and the second
 * presents a higher cumulative EIP-712 voucher against the same channel with no second deposit
 * and no facilitator settle call. A voucher whose cumulative amount is lower than the last
 * accepted base is refused with a 402. These tests use the package's real client scheme and the
 * real server scheme, with a stub facilitator for the one deposit verify/settle and a private
 * in-memory channel store so the assertion "two calls, one channel" is on real state.
 */
import { describe, expect, it, vi } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { InMemoryChannelStorage } from "@x402/evm/batch-settlement/server";
import {
  BatchSettlementEvmScheme as BatchClientScheme,
  signVoucher,
} from "@x402/evm/batch-settlement/client";
import { createApp } from "../src/app.js";
import { BATCH_SETTLEMENT_ADDRESS } from "@x402/evm";

const NETWORK = "eip155:84532";
const CHAIN_ID = 84532;
const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const PAY_TO = "0x000000000000000000000000000000000000dEaD";
const PAYER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const payer = privateKeyToAccount(PAYER_KEY);
const DEPOSIT_TX = `0x${"cd".repeat(32)}` as `0x${string}`;

const env = {
  PAYSTAGE_PAYTO: PAY_TO,
  PAYSTAGE_PRICE: "$0.002",
  PAYSTAGE_NETWORK: NETWORK,
  FREE_TIER_ENABLED: "false",
  PAID_QUOTA_ENABLED: "false",
};

// A body the evaluator refuses locally (`do_not_pay`) so no reputation/risk fetch runs.
const BODY = {
  payment_required: {
    x402Version: 2,
    accepts: [
      {
        scheme: "exact",
        network: NETWORK,
        amount: "2000",
        payTo: "0x1111111111111111111111111111111111111111",
        maxTimeoutSeconds: 60,
        asset: USDC,
      },
    ],
  },
  policy: {
    version: 1,
    max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
    allowed_pay_to: [PAY_TO],
    allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
    allowed_networks: [NETWORK],
    max_timeout_seconds: 300,
    unknown_payee: "deny",
  },
};

function fakeFacilitator() {
  const verify = vi.fn(async (payload: any, requirements: any) => {
    if (requirements.scheme === "exact") return { isValid: true, payer: payer.address };
    if (payload?.payload?.type === "deposit") {
      const deposit = payload.payload.deposit.amount as string;
      return {
        isValid: true,
        payer: payload.payload.channelConfig.payer,
        extra: {
          balance: deposit,
          totalClaimed: "0",
          withdrawRequestedAt: 0,
          refundNonce: 0,
        },
      };
    }
    return { isValid: false, invalidReason: "unexpected_batch_verify" };
  });
  const settle = vi.fn(async (payload: any, requirements: any) => {
    if (requirements.scheme === "exact") {
      return { success: true, transaction: DEPOSIT_TX, network: NETWORK, payer: payer.address };
    }
    if (payload?.payload?.type === "deposit") {
      return {
        success: true,
        transaction: DEPOSIT_TX,
        network: NETWORK,
        payer: payload.payload.channelConfig.payer,
        extra: {
          channelState: {
            channelId: payload.payload.voucher.channelId,
            balance: payload.payload.deposit.amount,
            totalClaimed: "0",
            withdrawRequestedAt: 0,
            refundNonce: "0",
          },
        },
      };
    }
    throw new Error("voucher calls must not settle through the facilitator");
  });
  return {
    verify,
    settle,
    client: {
      getSupported: vi.fn().mockResolvedValue({
        kinds: [
          { x402Version: 2, scheme: "exact", network: NETWORK },
          {
            x402Version: 2,
            scheme: "batch-settlement",
            network: NETWORK,
            extra: { receiverAuthorizer: PAY_TO },
          },
        ],
        extensions: [],
        signers: {},
      }),
      verify,
      settle,
    },
  };
}

function decode(header: string | null): any {
  return JSON.parse(Buffer.from(header as string, "base64").toString("utf8"));
}

function encodePayment(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

async function challengeBatchAccept(app: ReturnType<typeof createApp>) {
  const res = await app.request("/v1/evaluate_mcp_payment", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(BODY),
  });
  expect(res.status).toBe(402);
  const required = decode(res.headers.get("payment-required"));
  const accept = required.accepts.find((a: any) => a.scheme === "batch-settlement");
  expect(accept, "402 must advertise batch-settlement").toBeTruthy();
  return { required, accept };
}

async function paidCall(app: ReturnType<typeof createApp>, payload: unknown) {
  return app.request("/v1/evaluate_mcp_payment", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "payment-signature": encodePayment(payload),
    },
    body: JSON.stringify(BODY),
  });
}

describe("hosted batch-settlement (#1283)", () => {
  it("402 names the channel contract and the deposit amount alongside exact", async () => {
    const { client } = fakeFacilitator();
    const app = createApp(env, { facilitatorClient: client });
    const { required, accept } = await challengeBatchAccept(app);

    expect(required.accepts.map((a: any) => a.scheme)).toEqual(["exact", "batch-settlement"]);
    expect(accept.extra.channel).toBe(BATCH_SETTLEMENT_ADDRESS);
    expect(accept.extra.minDeposit).toBe("20000");
    expect(accept.extra.receiverAuthorizer.toLowerCase()).toBe(PAY_TO.toLowerCase());
    expect(accept.extra.withdrawDelay).toBeGreaterThan(0);
    // Both options carry the verifier statement (the test in http.test.ts also enforces this).
    expect(accept.extra.verifier.who).toBe("PayStage");
  });

  it("opens one channel from a deposit and serves two calls against it", async () => {
    const { client, verify, settle } = fakeFacilitator();
    const storage = new InMemoryChannelStorage();
    const app = createApp(env, { facilitatorClient: client, channelStorage: storage });

    const { accept } = await challengeBatchAccept(app);
    const batchClient = new BatchClientScheme(payer);

    // Call 1: signs the deposit (ERC-3009 + first cumulative voucher) for the announced minimum.
    const firstCreated = await batchClient.createPaymentPayload(2, accept);
    expect(firstCreated.payload.type).toBe("deposit");
    const firstPayload = { x402Version: 2, accepted: accept, payload: firstCreated.payload };
    const first = await paidCall(app, firstPayload);
    expect(first.status).toBe(200);

    const firstSettle = decode(first.headers.get("payment-response"));
    expect(firstSettle.success).toBe(true);
    expect(firstSettle.transaction).toBe(DEPOSIT_TX);
    const channelId = firstSettle.extra.channelState.channelId as string;
    expect(channelId).toMatch(/^0x[0-9a-f]{64}$/i);
    expect(firstSettle.extra.settlement).toBe("voucher");
    expect(firstSettle.extra.settlement_statement).toContain("not a per-call transaction");
    expect(firstSettle.extra.channelId?.toLowerCase()).toBe(channelId.toLowerCase());

    // Client learns the channel state from the settlement response, as x402HTTPClient does.
    await batchClient.schemeHooks!.onPaymentResponse!({
      paymentPayload: firstPayload as never,
      requirements: accept,
      settleResponse: firstSettle,
    });

    // Call 2: no deposit; a cumulative voucher for the second call.
    const secondCreated = await batchClient.createPaymentPayload(2, accept);
    expect(secondCreated.payload.type).toBe("voucher");
    expect((secondCreated.payload as any).voucher.maxClaimableAmount).toBe("4000");
    const secondPayload = { x402Version: 2, accepted: accept, payload: secondCreated.payload };
    const second = await paidCall(app, secondPayload);
    expect(second.status).toBe(200);

    const secondSettle = decode(second.headers.get("payment-response"));
    expect(secondSettle.success).toBe(true);
    // A voucher call is settled off-chain: no per-call transaction.
    expect(secondSettle.transaction).toBe("");
    expect(secondSettle.extra.settlement).toBe("voucher");
    expect(secondSettle.extra.channelId?.toLowerCase()).toBe(channelId.toLowerCase());
    expect(secondSettle.extra.settlement_statement).toContain(channelId.toLowerCase());
    expect(secondSettle.extra.settlement_statement).toContain("not a per-call transaction");
    expect(secondSettle.extra.channelState.chargedCumulativeAmount).toBe("4000");

    // One channel, one deposit, one facilitator verify/settle; the second call was local-only.
    const channels = await storage.list();
    expect(channels).toHaveLength(1);
    expect(channels[0]!.channelId.toLowerCase()).toBe(channelId.toLowerCase());
    expect(channels[0]!.chargedCumulativeAmount).toBe("4000");
    expect(verify).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("refuses a voucher with a lower cumulative amount than the last accepted one with a 402", async () => {
    const { client, settle } = fakeFacilitator();
    const storage = new InMemoryChannelStorage();
    const app = createApp(env, { facilitatorClient: client, channelStorage: storage });
    const { accept } = await challengeBatchAccept(app);
    const batchClient = new BatchClientScheme(payer);

    // Two accepted calls: cumulative base is 4000.
    const firstCreated = await batchClient.createPaymentPayload(2, accept);
    const firstPayload = { x402Version: 2, accepted: accept, payload: firstCreated.payload };
    const first = await paidCall(app, firstPayload);
    expect(first.status).toBe(200);
    const firstSettle = decode(first.headers.get("payment-response"));
    await batchClient.schemeHooks!.onPaymentResponse!({
      paymentPayload: firstPayload as never,
      requirements: accept,
      settleResponse: firstSettle,
    });
    const secondCreated = await batchClient.createPaymentPayload(2, accept);
    expect(secondCreated.payload.type).toBe("voucher");
    const second = await paidCall(app, {
      x402Version: 2,
      accepted: accept,
      payload: secondCreated.payload,
    });
    expect(second.status).toBe(200);
    const secondPayloadAny = secondCreated.payload as any;
    const channelId = secondPayloadAny.voucher.channelId;
    const channelConfig = secondPayloadAny.channelConfig;
    expect((await storage.get(channelId))?.chargedCumulativeAmount).toBe("4000");
    const settlesBefore = settle.mock.calls.length;

    // A stale voucher: cumulative 3000 is lower than the last accepted 4000.
    const staleVoucher = await signVoucher(payer, channelId, "3000", NETWORK);
    const stale = await paidCall(app, {
      x402Version: 2,
      accepted: accept,
      payload: { type: "voucher", channelConfig, voucher: staleVoucher },
    });
    expect(stale.status).toBe(402);
    const refusal = decode(stale.headers.get("payment-required"));
    expect(refusal.error).toMatch(/cumulative|invalid_batch_settlement/i);
    // No state moved and no facilitator call happened for the stale voucher.
    expect((await storage.get(channelId))?.chargedCumulativeAmount).toBe("4000");
    expect(settle.mock.calls.length).toBe(settlesBefore);
  });

  it("the verdict and receipt name the channel and say the settlement is a voucher", async () => {
    const app = createApp(env, { protect: false });
    const channel = BATCH_SETTLEMENT_ADDRESS;
    const res = await app.request("/v1/evaluate_mcp_payment", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        payment_required: {
          x402Version: 2,
          accepts: [
            {
              scheme: "batch-settlement",
              network: NETWORK,
              amount: "2000",
              payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
              maxTimeoutSeconds: 60,
              asset: USDC,
              extra: { channel, minDeposit: "20000", receiverAuthorizer: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", withdrawDelay: 900 },
            },
          ],
        },
        policy: {
          version: 1,
          max_amount: { value: "1.00", asset: "USDC", decimals: 6 },
          allowed_pay_to: ["0x209693Bc6afc0C5328bA36FaF03C514EF312287C"],
          allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
          allowed_networks: [NETWORK],
          max_timeout_seconds: 300,
          require_human_above: { value: "0.001", asset: "USDC", decimals: 6 },
          unknown_payee: "review",
        },
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.summary).toContain(channel);
    expect(body.summary).toContain("voucher");
    expect(body.summary).toContain("not a per-call transaction");
    expect(body.receipt.payment).toMatchObject({
      scheme: "batch-settlement",
      channel,
      settlement: "voucher",
      minimum_deposit: "20000",
    });
  });
});
