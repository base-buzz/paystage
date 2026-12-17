import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { verifyTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ExactEvmScheme } from "@x402/evm";
import { decodePaymentResponseHeader, wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";

import { buildHostedChallenge } from "@/lib/hosted-challenge";
import { HOSTED_NETWORK, HOSTED_USDC, type HostedEndpoint } from "@/lib/hosted-endpoints";
import type { MarketListing } from "@/lib/marketplace";
import { inspectMarketSeller } from "@/lib/marketplace-probe";

/**
 * The buyer half of the marketplace, end to end over a real local x402 handshake (#1172).
 *
 * A seller server answers a real encoded 402 from `buildHostedChallenge`; the listing gate inspects
 * it; a buyer using `@x402/fetch` and a throwaway key reads the listing's payee, signs an EIP-3009
 * authorization **to that seller address**, pays, and gets the resource plus a settlement receipt.
 * 402board is not in the payment path at all: the buyer talks to the seller, and the signed
 * authorization's `to` is the seller's own payee. The test also verifies the EIP-712 signature
 * against the payer address, so the payment evidence is a real signature and not just decoded
 * fields.
 */
const PAYEE = "0x7a3f0c2d9b4e1a6f8c5d2e0b9a4c7f1d3e6b8a20";
const PRICE_MICRO = 2500;
const TX = `0x${"ab".repeat(32)}`;

const payer = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");

const ENDPOINT: HostedEndpoint = {
  slug: "market-demo",
  price_micro_usd: PRICE_MICRO,
  handler: "echo",
  pay_to: PAYEE,
  network: HOSTED_NETWORK,
  created_at: "2026-12-15T00:00:00.000Z",
};

let server: Server | null = null;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
  }
});

async function startSeller(seen: { payload?: PaymentPayload; requests: string[] }): Promise<{ baseUrl: string; resourceUrl: string }> {
  server = createServer((req, res) => {
    void (async () => {
      const base = `http://127.0.0.1:${(server!.address() as { port: number }).port}`;
      const path = new URL(req.url ?? "/", base).pathname;
      seen.requests.push(path);

      if (path === "/openapi.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ openapi: "3.1.0", "x-price": "0.0025", "x-pay-to": PAYEE }));
        return;
      }
      if (path === "/.well-known/x402") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            x402Version: 2,
            resources: [{ accepts: [{ payTo: PAYEE, amount: String(PRICE_MICRO), network: HOSTED_NETWORK, asset: HOSTED_USDC }] }],
          }),
        );
        return;
      }
      if (path === "/llms.txt") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("# Seller notes\nPrice: $0.0025 per call.\n");
        return;
      }
      if (path !== "/paid") {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
        return;
      }

      const signature = req.headers["payment-signature"];
      if (typeof signature !== "string" || signature === "") {
        const challenge = await buildHostedChallenge(ENDPOINT, `${base}/paid`);
        // The client signer needs the USDC EIP-712 domain; the marketplace only reads the encoded challenge.
        const paymentRequired = {
          ...challenge.paymentRequired,
          accepts: challenge.paymentRequired.accepts.map((accept) => ({
            ...accept,
            extra: { ...(accept.extra ?? {}), name: "USDC", version: "2" },
          })),
        };
        res.writeHead(402, {
          "content-type": "application/json",
          "payment-required": encodePaymentRequiredHeader(paymentRequired),
        });
        res.end(JSON.stringify(paymentRequired));
        return;
      }

      const payload = decodePaymentSignatureHeader(signature);
      seen.payload = payload;
      // The seller only answers after the signed authorization names its own payee for its price.
      const authorization = (payload.payload as { authorization?: { to?: string; value?: string } }).authorization;
      if (
        authorization?.to?.toLowerCase() !== PAYEE ||
        authorization.value !== String(PRICE_MICRO) ||
        payload.accepted.payTo.toLowerCase() !== PAYEE
      ) {
        res.writeHead(402, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "payment does not name this seller's payee and price" }));
        return;
      }

      res.writeHead(200, {
        "content-type": "application/json",
        "payment-response": encodePaymentResponseHeader({
          success: true,
          transaction: TX,
          network: HOSTED_NETWORK,
          payer: payer.address,
        }),
      });
      res.end(JSON.stringify({ ok: true, record: { value: 42 } }));
    })().catch((error) => {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(error));
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  return { baseUrl, resourceUrl: `${baseUrl}/paid` };
}

describe("a buyer can call a listed resource and the payment goes to the seller's own payee", () => {
  it("lists the seller, pays its payee with x402, and receives the resource and a receipt", async () => {
    const seen: { payload?: PaymentPayload; requests: string[] } = { requests: [] };
    const { resourceUrl } = await startSeller(seen);

    // 1. The seller submission passes the listing gate on the live 402.
    const probe = await inspectMarketSeller(resourceUrl);
    expect(probe.gate.ok).toBe(true);
    expect(probe.listing).not.toBeNull();
    const listing = probe.listing as MarketListing;
    expect(listing.payee).toBe(PAYEE);
    expect(listing.priceAtomic).toBe(String(PRICE_MICRO));
    expect(listing.custody.takesCustody).toBe(false);
    expect(listing.discovery.every((file) => file.published)).toBe(true);

    const paidCallsBeforeBuyer = seen.requests.filter((path) => path === "/paid").length;

    // 2. A buyer calls the resource through the real x402 client; the listing tells it who to pay.
    const paidFetch = wrapFetchWithPaymentFromConfig(fetch, {
      schemes: [{ network: HOSTED_NETWORK, client: new ExactEvmScheme(payer) }],
    });
    const res = await paidFetch(listing.resource);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, record: { value: 42 } });

    // 3. The settlement receipt is present and the signed authorization is addressed to the seller.
    const responseHeader = res.headers.get("payment-response");
    expect(responseHeader).toBeTruthy();
    const receipt = decodePaymentResponseHeader(responseHeader as string);
    expect(receipt.success).toBe(true);
    expect(receipt.transaction).toBe(TX);
    expect(receipt.payer?.toLowerCase()).toBe(payer.address.toLowerCase());

    expect(seen.payload).toBeDefined();
    const signed = seen.payload!.payload as {
      signature?: `0x${string}`;
      authorization?: {
        from?: string;
        to?: string;
        value?: string;
        validAfter?: string;
        validBefore?: string;
        nonce?: `0x${string}`;
      };
    };
    const authorization = signed.authorization;
    expect(authorization?.to?.toLowerCase()).toBe(listing.payee);
    expect(authorization?.value).toBe(listing.priceAtomic);
    expect(authorization?.from?.toLowerCase()).toBe(payer.address.toLowerCase());
    expect(seen.payload!.accepted.payTo.toLowerCase()).toBe(listing.payee);
    expect(seen.payload!.accepted.network).toBe(HOSTED_NETWORK);
    expect(seen.payload!.accepted.asset.toLowerCase()).toBe(HOSTED_USDC.toLowerCase());

    // The authorization is a real EIP-3009 signature: verify the EIP-712 signature recovers the
    // buyer for `from`, names the seller's payee as `to`, and carries the listing's exact price.
    expect(signed.signature).toMatch(/^0x[0-9a-fA-F]{130}$/);
    const chainId = Number(listing.network.split(":")[1]);
    const signatureOk = await verifyTypedData({
      address: payer.address,
      domain: { name: "USDC", version: "2", chainId, verifyingContract: HOSTED_USDC },
      types: {
        TransferWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      primaryType: "TransferWithAuthorization",
      message: {
        from: authorization!.from as `0x${string}`,
        to: authorization!.to as `0x${string}`,
        value: BigInt(authorization!.value!),
        validAfter: BigInt(authorization!.validAfter!),
        validBefore: BigInt(authorization!.validBefore!),
        nonce: authorization!.nonce!,
      },
      signature: signed.signature!,
    });
    expect(signatureOk).toBe(true);

    // The buyer made exactly two calls: the unpaid 402 and the paid retry. The listing probe earlier was one more.
    expect(seen.requests.filter((path) => path === "/paid").length - paidCallsBeforeBuyer).toBe(2);
    expect(seen.requests).toContain("/openapi.json");
    expect(seen.requests).toContain("/.well-known/x402");
  }, 20_000);
});
