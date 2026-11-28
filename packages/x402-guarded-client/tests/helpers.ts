/**
 * Shared fixtures for the guarded-client tests.
 *
 * The fake scheme is the thing being watched: it is the last point before a signature exists, so every
 * refusal test asserts `signCalls === 0` rather than merely "the promise rejected".
 */

export const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PAY_TO = "0xc64a71e150cd21ebc4b12695850bed6b067743bc";

export const policy = {
  version: 1,
  max_amount: { value: "0.05", asset: "USDC", decimals: 6 },
  allowed_assets: [{ symbol: "USDC", decimals: 6, address: USDC, network: "eip155:8453" }],
  allowed_networks: ["eip155:8453"],
  allowed_pay_to: [PAY_TO],
  max_timeout_seconds: 300,
  unknown_payee: "deny",
};

export function paymentRequired(amount: string, payTo = PAY_TO) {
  return {
    x402Version: 2,
    error: "payment required",
    resource: {
      url: "https://api.example.com/paid",
      description: "paid resource",
      mimeType: "application/json",
    },
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount,
        asset: USDC,
        payTo,
        maxTimeoutSeconds: 300,
        extra: {},
      },
    ],
  };
}

/** `x402HTTPClient` reads the challenge from the `payment-required` header, base64-encoded JSON. */
export function paymentRequiredHeader(amount: string): string {
  return Buffer.from(JSON.stringify(paymentRequired(amount))).toString("base64");
}

/** A scheme stand-in that records every time a payment payload (i.e. a signature) is produced. */
export function fakeScheme(signCalls: unknown[] = []) {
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
          authorization: { from: "0xpayer", to: requirements.payTo, value: requirements.amount },
        },
      };
    },
  };
}
