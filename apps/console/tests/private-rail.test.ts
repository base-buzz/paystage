import { beforeAll, describe, expect, it, vi } from "vitest";
import { x402Client } from "@x402/fetch";
import {
  MemoryTokenStore,
  PackClient,
  generateBlindPackKeys,
} from "@paystage/x402-blind-pack";

vi.mock("server-only", () => ({}));

import type { HostedEndpoint } from "@/lib/hosted-endpoints";
import { handlePackPurchase, privateRailServer } from "@/lib/mint/private-rail";

/**
 * #1287 — the private rail end to end at the module boundary, with real blind RSA tokens.
 *
 * One x402 payment buys a pack; a token-paid call is served by the middleware; the same token replayed is refused
 * before the handler; the seller's redemption log carries the token hash and outcome but no payer, pack id,
 * transaction or deposit reference. The paid-call event is not in this path at all (see the route test).
 */

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const NETWORK = "eip155:8453";
const PAYER = "0x1111111111111111111111111111111111111111";
const ORIGIN = "https://mint402.xyz";
const SLUG = "mint-private";

const endpoint: HostedEndpoint = {
  slug: SLUG,
  price_micro_usd: 5000,
  handler: "echo",
  pay_to: PAY_TO,
  network: NETWORK,
  private_rail: "blind-pack",
};

function fakeScheme(signCalls: unknown[]) {
  return {
    scheme: "exact",
    async createPaymentPayload(x402Version: number, requirements: Record<string, unknown>) {
      signCalls.push({ x402Version, requirements });
      return {
        x402Version,
        scheme: "exact",
        network: requirements.network,
        payload: {
          signature: "0xsig",
          authorization: { from: PAYER, to: requirements.payTo, value: requirements.amount },
        },
      };
    },
  };
}

function fakeFacilitator() {
  const calls: Array<{ op: "verify" | "settle"; amount: string }> = [];
  const ledger: Array<{ from: string; to: string; amount: string; tx: string }> = [];
  return {
    calls,
    ledger,
    facilitator: {
      async verify(paymentPayload: { payload?: { authorization?: { from?: string } } }, requirements: { amount: string }) {
        calls.push({ op: "verify", amount: requirements.amount });
        const from = paymentPayload?.payload?.authorization?.from;
        return { isValid: typeof from === "string" && from.length > 0, payer: from };
      },
      async settle(
        paymentPayload: { payload?: { authorization?: { from?: string } } },
        requirements: { amount: string; payTo: string; network: string },
      ) {
        calls.push({ op: "settle", amount: requirements.amount });
        const from = paymentPayload?.payload?.authorization?.from ?? "";
        const tx = `0x${"ab".repeat(32)}${String(ledger.length + 1).padStart(2, "0")}`;
        ledger.push({ from, to: requirements.payTo, amount: requirements.amount, tx });
        return {
          success: true,
          transaction: tx,
          network: requirements.network,
          payer: from,
          amount: requirements.amount,
        };
      },
    },
  };
}

describe("minted endpoint private rail (blind-pack)", () => {
  let keys: CryptoKeyPair;
  beforeAll(async () => {
    keys = await generateBlindPackKeys();
  });

  it(
    "serves a token-paid call, refuses the replay, and keeps the redemption log unlinked from the deposit",
    async () => {
      const raft = fakeFacilitator();
      const deps = { keyPair: keys, facilitator: raft.facilitator as never };
      const verifier = await privateRailServer(endpoint, ORIGIN, deps);
      expect(verifier).not.toBeNull();
      if (!verifier) return;

      let handlerCalls = 0;
      let servedTokens = 0;
      const signCalls: unknown[] = [];
      const store = new MemoryTokenStore();

      const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.pathname === `/api/hosted/${SLUG}/pack`) {
          return handlePackPurchase(endpoint, ORIGIN, request, deps);
        }
        // The protected call: the verifier's middleware (one shared replay store) wraps the handler.
        return verifier.middleware(request, async () => {
          handlerCalls += 1;
          servedTokens += 1;
          return new Response(JSON.stringify({ ok: true, slug: SLUG }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        });
      }) as typeof fetch;

      const client = new PackClient({
        baseUrl: ORIGIN,
        packPath: `/api/hosted/${SLUG}/pack`,
        paymentClient: new x402Client()
          .setSpendControls(false)
          .register(NETWORK, fakeScheme(signCalls) as never),
        fetchImpl,
        tokenStore: store,
      });

      const purchased = await client.buyPack();
      expect(purchased.tokens).toBe(100);
      expect(store.list()).toHaveLength(100);
      // One x402 payment for the pack: one signature, one verify, one settle, one transfer.
      expect(signCalls).toHaveLength(1);
      expect(raft.calls.map((c) => c.op)).toEqual(["verify", "settle"]);
      expect(raft.ledger).toHaveLength(1);
      expect(raft.ledger[0]?.from).toBe(PAYER);
      expect(raft.ledger[0]?.amount).toBe("500000");

      const tokens = store.list();
      const firstToken = tokens[0]!;

      const served = await client.spend(`${ORIGIN}/api/hosted/${SLUG}`);
      expect(served.status).toBe(200);
      expect(await served.json()).toEqual({ ok: true, slug: SLUG });
      expect(handlerCalls).toBe(1);
      expect(servedTokens).toBe(1);

      // Replay the same token: 401, handler not reached, no second chain call.
      const replay = await client.spendToken(firstToken, `${ORIGIN}/api/hosted/${SLUG}`);
      expect(replay.status).toBe(401);
      expect(await replay.json()).toMatchObject({ error: "token_already_redeemed" });
      expect(handlerCalls).toBe(1);
      expect(raft.calls).toHaveLength(2);
      expect(raft.ledger).toHaveLength(1);

      const accepted = verifier.redemptionLog.filter((entry) => entry.outcome === "accepted");
      const refused = verifier.redemptionLog.filter((entry) => entry.outcome === "refused");
      expect(accepted).toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]).toMatchObject({ outcome: "refused", reason: "token_already_redeemed" });

      // The redemption log's keys are exactly the promised set, and nothing in it links a token to the deposit.
      for (const entry of verifier.redemptionLog) {
        expect(Object.keys(entry).every((key) => ["at", "tokenId", "outcome", "reason"].includes(key))).toBe(true);
      }
      const logText = JSON.stringify(verifier.redemptionLog);
      const receiptText = JSON.stringify(purchased.receipt);
      const tx = purchased.receipt.payment.transaction!;
      const packId = purchased.receipt.packId;
      const tokenId = accepted[0]?.tokenId!;
      expect(logText).toContain(tokenId);
      expect(logText).not.toContain(PAYER);
      expect(logText).not.toContain(PAYER.toLowerCase());
      expect(logText).not.toContain(tx);
      expect(logText).not.toContain(packId);
      expect(logText).not.toContain(firstToken);
      // The purchase receipt records the deposit (one per pack), and carries no token material.
      expect(receiptText).toContain(PAYER);
      expect(receiptText).toContain(tx);
      expect(receiptText).not.toContain(tokenId);
      expect(receiptText).not.toContain(firstToken);
    },
    180_000,
  );
});
