import { describe, expect, it } from "vitest";
import { decodePaymentRequiredHeader } from "@x402/core/http";
import { x402Client } from "@x402/core/client";
import { ExactEvmScheme } from "@x402/evm";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { buildHostedChallenge, HOSTED_USDC_EIP712 } from "@/lib/hosted-challenge";
import { HOSTED_NETWORK, HOSTED_USDC, type HostedEndpoint } from "@/lib/hosted-endpoints";

/**
 * The challenge is the product for a hosted endpoint: if its price, network or payee disagree with the registered row,
 * a buyer pays the wrong amount to the wrong address. These assertions read the encoded `PAYMENT-REQUIRED` header with
 * the protocol's own decoder, so they test what a client actually receives rather than an intermediate object.
 */

const PAY_TO = "0x1111111111111111111111111111111111111111";

function row(overrides: Partial<HostedEndpoint> = {}): HostedEndpoint {
  return {
    slug: "demo-echo",
    price_micro_usd: 10_000,
    handler: "echo",
    pay_to: PAY_TO,
    network: HOSTED_NETWORK,
    created_at: "2026-12-02T00:00:00.000Z",
    ...overrides,
  };
}

describe("hosted 402 challenge", () => {
  it("carries the row's price, network and payTo in the PAYMENT-REQUIRED header", async () => {
    const endpoint = row({ price_micro_usd: 250_000 });
    const resourceUrl = "https://paystage.xyz/api/hosted/demo-echo";
    const { header, paymentRequired } = await buildHostedChallenge(endpoint, resourceUrl);

    const decoded = decodePaymentRequiredHeader(header);
    expect(decoded.x402Version).toBe(2);
    expect(decoded.resource.url).toBe(resourceUrl);

    const accepts = decoded.accepts ?? [];
    expect(accepts).toHaveLength(1);
    const accept = accepts[0]!;
    expect(accept.scheme).toBe("exact");
    expect(accept.network).toBe(HOSTED_NETWORK);
    expect(accept.payTo.toLowerCase()).toBe(PAY_TO.toLowerCase());
    expect(accept.asset.toLowerCase()).toBe(HOSTED_USDC.toLowerCase());
    // $0.25 in USDC's six decimals, derived from the row rather than a constant.
    expect(accept.amount).toBe("250000");
    expect(paymentRequired.accepts[0]?.amount).toBe("250000");

    // The answer's shape stays inside the 2,304-byte cap the hosted routes keep (#494): a challenge a proxy drops is
    // not a challenge.
    expect(header.length).toBeLessThan(2304);
  });

  it("is built from the row, not from a shared default", async () => {
    const a = await buildHostedChallenge(row({ slug: "a", price_micro_usd: 1 }), "https://paystage.xyz/api/hosted/a");
    const b = await buildHostedChallenge(
      row({ slug: "b", price_micro_usd: 10_000_000, pay_to: "0x2222222222222222222222222222222222222222" }),
      "https://paystage.xyz/api/hosted/b",
    );

    const acceptA = decodePaymentRequiredHeader(a.header).accepts[0]!;
    const acceptB = decodePaymentRequiredHeader(b.header).accepts[0]!;
    expect(acceptA.amount).toBe("1");
    expect(acceptB.amount).toBe("10000000");
    expect(acceptA.payTo.toLowerCase()).not.toBe(acceptB.payTo.toLowerCase());
  });

  it("names 402board as the verifier and says what the challenge does not cover", async () => {
    const { paymentRequired } = await buildHostedChallenge(row(), "https://paystage.xyz/api/hosted/demo-echo");
    const extra = paymentRequired.accepts[0]?.extra as { verifier?: { who?: string; covers?: string } } | undefined;
    expect(extra?.verifier?.who).toBe("402board");
    expect(extra?.verifier?.covers).toContain("merchant of record");
  });

  /**
   * #2048: without the token's EIP-712 domain in `extra` a client cannot sign the payment at all, so this asserts
   * the domain is on the wire AND that a real protocol client turns the challenge into a signed payload. The
   * second half is the one that would have caught the original bug: a shape assertion can agree with the
   * challenge while the client still refuses to sign it.
   */
  it("carries the USDC EIP-712 domain and can be signed by a real x402 client", async () => {
    const { header } = await buildHostedChallenge(row(), "https://paystage.xyz/api/hosted/demo-echo");
    const accept = decodePaymentRequiredHeader(header).accepts[0]!;
    expect(accept.extra).toMatchObject({ name: HOSTED_USDC_EIP712.name, version: HOSTED_USDC_EIP712.version });
    expect(HOSTED_USDC_EIP712).toEqual({ name: "USD Coin", version: "2" });

    // A throwaway key generated at test time: nothing secret is committed and no known test key is reused.
    // The address is derived from the generated key in-process and asserted in the payload below.
    const wallet = privateKeyToAccount(generatePrivateKey());
    expect(wallet.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    const client = x402Client.fromConfig({
      schemes: [{ network: HOSTED_NETWORK, client: new ExactEvmScheme(wallet) }],
    });
    const payload = await client.createPaymentPayload(decodePaymentRequiredHeader(header));
    expect(payload.x402Version).toBe(2);
    expect(typeof payload.payload.signature).toBe("string");
    const authorization = payload.payload.authorization as { from: string; to: string };
    expect(authorization.from.toLowerCase()).toBe(wallet.address.toLowerCase());
    expect(authorization.to.toLowerCase()).toBe(accept.payTo.toLowerCase());
  });
});
