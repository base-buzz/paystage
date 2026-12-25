import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
  TOKEN_TYPES,
  Token,
  publicVerif,
} from "@cloudflare/privacypass-ts";
import { x402Client } from "@x402/fetch";
import {
  FileTokenStore,
  MemoryTokenStore,
  PackClient,
  PackPolicyRefusalError,
  PackPurchaseError,
  blindSignBlindedMessage,
  createBlindPackServer,
  generateBlindPackKeys,
  type BlindPackServerOptions,
} from "../src/index.js";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";
const NETWORK = "eip155:8453";
const PAYER_A = "0x1111111111111111111111111111111111111111";
const PAYER_B = "0x2222222222222222222222222222222222222222";
const BASE_URL = "https://api.example.test";

const price = {
  amount: "10000", // 0.01 USDC for one pack
  asset: USDC,
  network: NETWORK,
  payTo: PAY_TO,
  scheme: "exact",
  maxTimeoutSeconds: 300,
};

const allowPolicy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: NETWORK }],
  allowed_networks: [NETWORK],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

const lowCapPolicy = {
  ...allowPolicy,
  max_amount: { value: "0.005", asset: "USDC", decimals: 6 },
};

function fakeScheme(signCalls: unknown[], from: string) {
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
          authorization: { from, to: requirements.payTo, value: requirements.amount },
        },
      };
    },
  };
}

function paymentClient(signCalls: unknown[], from: string) {
  return new x402Client().setSpendControls(false).register(NETWORK, fakeScheme(signCalls, from));
}

/** A facilitator stand-in: records every verify/settle call and the settled transfer ledger. */
function fakeFacilitator() {
  const calls: Array<{ op: "verify" | "settle"; amount: string }> = [];
  const ledger: Array<{
    type: "transfer";
    from: string;
    to: string;
    amount: string;
    asset: string;
    network: string;
    tx: string;
  }> = [];
  return {
    calls,
    ledger,
    facilitator: {
      async verify(paymentPayload: any, requirements: any) {
        calls.push({ op: "verify", amount: requirements.amount });
        const from = paymentPayload?.payload?.authorization?.from;
        return { isValid: typeof from === "string" && from.length > 0, payer: from };
      },
      async settle(paymentPayload: any, requirements: any) {
        calls.push({ op: "settle", amount: requirements.amount });
        const from = paymentPayload?.payload?.authorization?.from;
        const tx = `0x${"ab".repeat(32)}${String(ledger.length + 1).padStart(2, "0")}`;
        ledger.push({
          type: "transfer",
          from,
          to: requirements.payTo,
          amount: requirements.amount,
          asset: requirements.asset,
          network: requirements.network,
          tx,
        });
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

async function makeApi(options: Omit<BlindPackServerOptions, "facilitator"> & { facilitator?: BlindPackServerOptions["facilitator"] }) {
  const raft = fakeFacilitator();
  const server = await createBlindPackServer({ ...options, facilitator: options.facilitator ?? raft.facilitator });
  const incoming: Array<{ url: string; authorization: string | null }> = [];
  const handlerCalls: Array<{ url: string }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/pack") return server.handlePurchase(request);
    incoming.push({ url: request.url, authorization: request.headers.get("authorization") });
    return server.middleware(request, async () => {
      handlerCalls.push({ url: request.url });
      return new Response(JSON.stringify({ ok: true, path: url.pathname }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
  }) as typeof fetch;
  return { server, fetchImpl, incoming, handlerCalls, ...raft };
}

function decodeToken(token: string) {
  return Token.deserialize(TOKEN_TYPES.BLIND_RSA, new Uint8Array(Buffer.from(token, "base64url")));
}

function sha256(bytes: Uint8Array): Buffer {
  return createHash("sha256").update(Buffer.from(bytes)).digest();
}

describe("x402 prepaid blind-token pack", () => {
  let keys: CryptoKeyPair;
  beforeAll(async () => {
    keys = await generateBlindPackKeys();
  });

  it(
    "buys 500 tokens with one x402 payment, redeems ten calls with no chain call, refuses a replay, and keeps the issuer log unlinked",
    async () => {
      const api = await makeApi({
        issuerName: "pack.example.test",
        price,
        tokensPerPack: 500,
        policy: allowPolicy,
        keyPair: keys,
      });
      const signCalls: unknown[] = [];
      const client = new PackClient({
        baseUrl: BASE_URL,
        paymentClient: paymentClient(signCalls, PAYER_A),
        fetchImpl: api.fetchImpl,
        policy: allowPolicy,
      });

      const started = Date.now();
      const purchased = await client.buyPack();
      const buyMs = Date.now() - started;

      // One x402 payment for all 500 tokens: one signature, one verify, one settle, one transfer.
      expect(signCalls).toHaveLength(1);
      expect(api.calls.map((c) => c.op)).toEqual(["verify", "settle"]);
      expect(api.ledger).toHaveLength(1);
      expect(api.ledger[0]?.from).toBe(PAYER_A);
      expect(api.ledger[0]?.amount).toBe("10000");
      expect(purchased.tokens).toBe(500);
      expect(purchased.stored).toBe(500);
      expect(purchased.remaining).toBe(500);
      expect(purchased.receipt.tokens).toBe(500);
      expect(purchased.receipt.policy).toEqual({ verdict: "pay", reasonCodes: [] });
      expect(purchased.receipt.payment.transaction).toBe(api.ledger[0]?.tx);
      expect(await client.remaining()).toBe(500);
      expect(api.server.receipts).toHaveLength(1);
      expect(api.server.stats).toMatchObject({ issuedPacks: 1, issuedTokens: 500 });

      // Ten calls, ten distinct tokens, no chain call after the purchase.
      for (let i = 0; i < 10; i += 1) {
        const response = await client.spend(`${BASE_URL}/data/${i}`);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true, path: `/data/${i}` });
      }
      expect(api.handlerCalls).toHaveLength(10);
      expect(await client.remaining()).toBe(490);
      expect(api.calls).toHaveLength(2);
      expect(api.ledger).toHaveLength(1);

      const authHeaders = api.incoming.map((entry) => entry.authorization);
      expect(authHeaders).toHaveLength(10);
      expect(new Set(authHeaders).size).toBe(10);
      for (const header of authHeaders) expect(header).toMatch(/^PrivateToken token=/);
      const accepted = api.server.redemptionLog.filter((entry) => entry.outcome === "accepted");
      expect(accepted).toHaveLength(10);
      expect(api.server.redemptionLog.filter((entry) => entry.outcome === "refused")).toHaveLength(0);

      // Replay the first token: refused, handler not called, still no chain call.
      const firstAuthorization = authHeaders[0]!;
      const replay = await api.server.middleware(
        new Request(`${BASE_URL}/data/replay`, { headers: { authorization: firstAuthorization } }),
        () => {
          throw new Error("the protected handler must not run for a replayed token");
        },
      );
      expect(replay.status).toBe(401);
      expect(await replay.json()).toMatchObject({ error: "token_already_redeemed" });
      expect(api.handlerCalls).toHaveLength(10);
      expect(api.calls).toHaveLength(2);
      expect(api.ledger).toHaveLength(1);

      const refused = api.server.redemptionLog.filter((entry) => entry.outcome === "refused");
      expect(refused).toHaveLength(1);
      expect(refused[0]).toMatchObject({
        outcome: "refused",
        reason: "token_already_redeemed",
        tokenId: accepted[0]?.tokenId,
      });

      // Privacy check on the issuer's own logs: tokens are not linked to the deposit.
      const receipt = purchased.receipt;
      const tx = receipt.payment.transaction!;
      const packId = receipt.packId;
      const tokenId = accepted[0]!.tokenId!;
      const tokenSecret = firstAuthorization.replace(/^PrivateToken token="?|"?$/g, "");

      const receiptText = JSON.stringify(api.server.receipts);
      expect(receiptText).toContain(PAYER_A);
      expect(receiptText).toContain(tx);
      expect(receiptText).not.toContain(tokenId);
      expect(receiptText).not.toContain(tokenSecret);
      expect(receiptText).not.toContain("PrivateToken");

      const logText = JSON.stringify(api.server.redemptionLog);
      for (const entry of api.server.redemptionLog) {
        expect(Object.keys(entry).every((key) => ["at", "tokenId", "outcome", "reason"].includes(key))).toBe(true);
      }
      expect(logText).toContain(tokenId);
      expect(logText).not.toContain(PAYER_A);
      expect(logText).not.toContain(PAYER_A.toLowerCase());
      expect(logText).not.toContain(tx);
      expect(logText).not.toContain(packId);
      expect(logText).not.toContain(tokenSecret);

      const chainText = JSON.stringify(api.ledger);
      expect(chainText).not.toContain(tokenId);
      expect(chainText).not.toContain(tokenSecret);
      expect(chainText).not.toContain(packId);
      expect(chainText).not.toContain("tokenRequests");
      for (const row of api.ledger) {
        expect(Object.keys(row).sort()).toEqual(["amount", "asset", "from", "network", "to", "tx", "type"]);
      }
      expect(api.server.redemptionLog.some((entry) => entry.tokenId === tokenId)).toBe(true);

      // Keep the timing visible in the test log: the pack is 500 blind signatures, not 500 calls.
      expect(buyMs).toBeLessThan(120_000);
    },
    240_000,
  );

  it("uses one shared challenge across buyers and puts no buyer marker in a token", async () => {
    const api = await makeApi({
      issuerName: "pack.example.test",
      price,
      tokensPerPack: 2,
      policy: allowPolicy,
      keyPair: keys,
    });

    const clientA = new PackClient({
      baseUrl: BASE_URL,
      paymentClient: paymentClient([], PAYER_A),
      fetchImpl: api.fetchImpl,
      policy: allowPolicy,
      tokenStore: new MemoryTokenStore(),
    });
    const clientB = new PackClient({
      baseUrl: BASE_URL,
      paymentClient: paymentClient([], PAYER_B),
      fetchImpl: api.fetchImpl,
      policy: allowPolicy,
      tokenStore: new MemoryTokenStore(),
    });
    const a = await clientA.buyPack();
    const b = await clientB.buyPack();
    expect(api.server.receipts.map((receipt) => receipt.payment.payer)).toEqual([PAYER_A, PAYER_B]);
    expect(api.ledger).toHaveLength(2);
    expect(api.calls).toHaveLength(4);

    const expectedDigest = sha256(api.server.challenge.serialize());
    const tokensA = (clientA.tokenStore as MemoryTokenStore).list();
    const tokensB = (clientB.tokenStore as MemoryTokenStore).list();
    expect(tokensA).toHaveLength(2);
    expect(tokensB).toHaveLength(2);
    for (const encoded of [...tokensA, ...tokensB]) {
      const token = decodeToken(encoded);
      expect(Buffer.from(token.authInput.challengeDigest).equals(expectedDigest)).toBe(true);
      // The RFC 9578 auth input has type, nonce, challenge digest and key id — no payer/pack field.
      expect(Object.keys(token.authInput).sort()).toEqual([
        "challengeDigest",
        "nonce",
        "tokenKeyId",
        "tokenType",
      ]);
      expect(encoded).not.toContain(PAYER_A.slice(2).toLowerCase());
      expect(encoded).not.toContain(PAYER_B.slice(2).toLowerCase());
      expect(encoded).not.toContain(a.receipt.packId);
      expect(encoded).not.toContain(b.receipt.packId);
    }

    // Redeem one token from each buyer; the redemption log names neither buyer nor deposit.
    expect((await clientA.spend(`${BASE_URL}/data`)).status).toBe(200);
    expect((await clientB.spend(`${BASE_URL}/data`)).status).toBe(200);
    const logText = JSON.stringify(api.server.redemptionLog);
    expect(api.server.redemptionLog).toHaveLength(2);
    expect(logText).not.toContain(PAYER_A);
    expect(logText).not.toContain(PAYER_B);
    expect(logText).not.toContain(a.receipt.payment.transaction!);
    expect(logText).not.toContain(b.receipt.payment.transaction!);
    expect(logText).not.toContain(a.receipt.packId);
    expect(logText).not.toContain(b.receipt.packId);
    expect(api.calls).toHaveLength(4);

    // Missing and malformed headers are refused with the RFC 9577 challenge, never reaching the handler.
    const missing = await api.server.middleware(new Request(`${BASE_URL}/data`), () => {
      throw new Error("handler must not run without a token");
    });
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toMatch(/^PrivateToken /);
    expect(await missing.json()).toMatchObject({ error: "token_required" });

    const malformed = await api.server.middleware(
      new Request(`${BASE_URL}/data`, { headers: { authorization: "PrivateToken token=AAAA" } }),
      () => {
        throw new Error("handler must not run for a malformed token");
      },
    );
    expect(malformed.status).toBe(401);
    expect(await malformed.json()).toMatchObject({ error: "invalid_token" });
  }, 30_000);

  it("applies the policy cap at purchase, on the client before signing and on the seller before settling", async () => {
    const api = await makeApi({
      issuerName: "pack.example.test",
      price,
      tokensPerPack: 2,
      policy: allowPolicy,
      keyPair: keys,
    });

    // Client guard: the pack costs 0.01 USDC against a 0.005 cap, so nothing is signed or stored.
    const clientSigns: unknown[] = [];
    const cappedClient = new PackClient({
      baseUrl: BASE_URL,
      paymentClient: paymentClient(clientSigns, PAYER_A),
      fetchImpl: api.fetchImpl,
      policy: lowCapPolicy,
    });
    await expect(cappedClient.buyPack()).rejects.toBeInstanceOf(PackPolicyRefusalError);
    await expect(cappedClient.buyPack()).rejects.toMatchObject({
      verdict: "do_not_pay",
      reasonCodes: expect.arrayContaining([expect.stringMatching(/exceeds max_amount/)]),
    });
    expect(clientSigns).toHaveLength(0);
    expect(api.calls).toHaveLength(0);
    expect(api.ledger).toHaveLength(0);
    expect(api.server.receipts).toHaveLength(0);
    expect(await cappedClient.remaining()).toBe(0);

    // Seller-side guard: the same 0.01 USDC pack against a seller policy cap of 0.005 refuses
    // even when the buyer did not run a client-side check.
    const cappedApi = await makeApi({
      issuerName: "pack.example.test",
      price,
      tokensPerPack: 2,
      policy: lowCapPolicy,
      keyPair: keys,
    });
    const unguardedSigns: unknown[] = [];
    const unguardedClient = new PackClient({
      baseUrl: BASE_URL,
      paymentClient: paymentClient(unguardedSigns, PAYER_A),
      fetchImpl: cappedApi.fetchImpl,
    });
    await expect(unguardedClient.buyPack()).rejects.toMatchObject({
      name: "PackPurchaseError",
      status: 403,
      code: "policy_refused",
    });
    const error = await unguardedClient.buyPack().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PackPurchaseError);
    expect((error as PackPurchaseError).body).toMatchObject({ error: "policy_refused", verdict: "do_not_pay" });
    expect(unguardedSigns).toHaveLength(2); // two attempts each signed locally; the seller settled none
    expect(cappedApi.calls).toHaveLength(0);
    expect(cappedApi.ledger).toHaveLength(0);
    expect(cappedApi.server.receipts).toHaveLength(0);
    expect(cappedApi.server.stats).toMatchObject({ issuedPacks: 0, issuedTokens: 0, policyRefusals: 2 });
    expect(await unguardedClient.remaining()).toBe(0);
  }, 30_000);

  it("the OpenSSL raw RSA signature equals the library's RFC 9474 blindSign byte for byte", async () => {
    const mode = publicVerif.BlindRSAMode.PSSZero;
    const publicKeyBytes = await publicVerif.getPublicKeyBytes(keys.publicKey);
    const origin = new publicVerif.Origin(mode);
    const challenge = origin.createTokenChallenge("pack.example.test", new Uint8Array(0));
    const client = new publicVerif.Client(mode);
    const request = await client.createTokenRequest(challenge, publicKeyBytes);
    const libraryIssuer = new publicVerif.Issuer(mode, "pack.example.test", keys.privateKey, keys.publicKey);

    const libraryResponse = await libraryIssuer.issue(request);
    const nativeSig = await blindSignBlindedMessage(keys.privateKey, request.blindedMsg);
    expect(Buffer.from(nativeSig).equals(Buffer.from(libraryResponse.blindSig))).toBe(true);

    const token = await client.finalize(new publicVerif.TokenResponse(nativeSig));
    expect(await libraryIssuer.verify(token)).toBe(true);
  });

  it("stores and reloads tokens through FileTokenStore without losing one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "paystage-blind-pack-"));
    try {
      const file = join(dir, "tokens.json");
      const store = new FileTokenStore(file);
      store.add(["token-a", "token-b", "token-c"]);
      expect(store.size()).toBe(3);
      expect(store.take()).toBe("token-a");
      expect(store.take()).toBe("token-b");
      const reopened = new FileTokenStore(file);
      expect(reopened.size()).toBe(1);
      expect(reopened.take()).toBe("token-c");
      expect(reopened.take()).toBeUndefined();
      expect(reopened.size()).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
