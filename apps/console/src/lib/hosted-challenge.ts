import { HTTPFacilitatorClient, x402ResourceServer, type FacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  decodePaymentSignatureHeader,
  encodePaymentRequiredHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";

import { getCashuKeyset, CASHU_UNIT, CASHU_UNIT_SCALE } from "./private-rail/cashu";
import { buildPrivacyPassChallengeHeader, privacyPassChallengeContext } from "./private-rail/privacy-pass";
import { HOSTED_BY_LABEL, HOSTED_NETWORK, HOSTED_USDC, type HostedEndpoint } from "./hosted-endpoints";

/**
 * The 402 challenge for a hosted endpoint — built with the same `@x402/core` resource server that
 * `apps/hosted/src/x402.ts` uses, not with a hand-written JSON body.
 *
 * `apps/hosted` cannot be imported here: it is a separate Hono/Workers package and the console is a Next app, so the
 * shared thing is the protocol library, not the module. The construction mirrors `buildResourceServer` in
 * `apps/hosted/src/x402.ts`:
 *
 *  - `new x402ResourceServer(facilitatorClient)`, `register(network, new ExactEvmScheme())`;
 *  - `buildPaymentRequirementsFromOptions` with the same `{ scheme, price, network, payTo, extra }` option shape;
 *  - `createPaymentRequiredResponse` + `encodePaymentRequiredHeader` from the protocol's own encoder.
 *
 * **Static supported-kinds, not a network round trip.** `initialize()` normally asks the facilitator which kinds it
 * supports. The hosted challenge path must answer a 402 for a cold isolate without depending on someone else's
 * uptime, so it initialises from the one kind this lane registers. Verify/settle still go to the real facilitator
 * when one is configured, below.
 */

/** The hosted challenge's verifier statement, in the same slot `apps/hosted` uses (`PaymentRequirements.extra`). */
export const HOSTED_VERIFIER_STATEMENT = {
  who: "402board",
  terms: "https://402board.com/operators",
  covers:
    "settlement only: a challenge says who will collect the payment, not that the endpoint's answer is good. For a hosted endpoint 402board is the merchant of record for the settlement.",
} as const;

function staticSupported(network: string) {
  return { kinds: [{ x402Version: 2, scheme: "exact", network }] };
}

let challengeServer: Promise<x402ResourceServer> | null = null;

async function getChallengeServer(): Promise<x402ResourceServer> {
  if (challengeServer) return challengeServer;
  challengeServer = (async () => {
    // The stub is only used by `initialize()`. Verify and settle below use the real facilitator client, and a
    // challenge built by this server never calls back into it.
    const stub = {
      getSupported: async () => staticSupported(HOSTED_NETWORK),
      verify: async () => {
        throw new Error("the challenge builder does not verify payments");
      },
      settle: async () => {
        throw new Error("the challenge builder does not settle payments");
      },
    } as unknown as FacilitatorClient;
    const server = new x402ResourceServer(stub);
    server.register(HOSTED_NETWORK, new ExactEvmScheme());
    await server.initialize();
    return server;
  })().catch((error) => {
    challengeServer = null;
    throw error;
  });
  return challengeServer;
}

export interface HostedPrivateRails {
  "privacy-pass": {
    scheme: "PrivateToken";
    issuer: string;
    token_key: string;
    max_age_seconds: number;
    issuer_directory: string;
    issuance_url: string;
  };
  cashu: {
    format: "cashuA";
    unit: string;
    unit_scale: string;
    keyset_id: string;
    keys_url: string;
    issue_url: string;
  };
}

export interface HostedChallenge {
  paymentRequired: Awaited<ReturnType<x402ResourceServer["createPaymentRequiredResponse"]>>;
  /** Base64-encoded `PAYMENT-REQUIRED` header value. */
  header: string;
  /** `WWW-Authenticate: PrivateToken …` when the seller selected the private rail at mint; null for exact-only. */
  wwwAuthenticate: string | null;
  /** What the extra rails are and where to buy them; null for an exact-only row. */
  privateRails: HostedPrivateRails | null;
}

/**
 * Build the 402 for one registered row. The price is passed as an `AssetAmount` in atomic units derived from
 * `price_micro_usd`, so the number a person typed and the number in the challenge are the same integer.
 */
export async function buildHostedChallenge(endpoint: HostedEndpoint, resourceUrl: string): Promise<HostedChallenge> {
  const server = await getChallengeServer();
  const [requirements] = await server.buildPaymentRequirementsFromOptions(
    [
      {
        scheme: "exact",
        price: { asset: HOSTED_USDC, amount: String(endpoint.price_micro_usd) },
        network: HOSTED_NETWORK,
        payTo: endpoint.pay_to,
        extra: { verifier: HOSTED_VERIFIER_STATEMENT },
      },
    ],
    {},
  );
  if (!requirements) throw new Error("the resource server produced no payment requirements");

  const paymentRequired = await server.createPaymentRequiredResponse(
    [requirements],
    {
      url: resourceUrl,
      description: `${endpoint.slug} — ${endpoint.handler} endpoint ${HOSTED_BY_LABEL}`,
      mimeType: "application/json",
      serviceName: "402board hosted endpoints",
    },
    "payment required",
  );
  const base = new URL(resourceUrl).origin;
  let wwwAuthenticate: string | null = null;
  let privateRails: HostedPrivateRails | null = null;
  if (endpoint.payment_mode === "private") {
    const privacyPass = await buildPrivacyPassChallengeHeader(
      privacyPassChallengeContext(endpoint.slug, endpoint.price_micro_usd),
    );
    const keyset = getCashuKeyset();
    wwwAuthenticate = privacyPass.header;
    privateRails = {
      "privacy-pass": {
        scheme: "PrivateToken",
        issuer: privacyPass.issuerName,
        token_key: privacyPass.tokenKey,
        max_age_seconds: privacyPass.maxAgeSeconds,
        issuer_directory: `${base}/.well-known/private-token-issuer-directory`,
        issuance_url: `${base}/api/private-token/issue?slug=${encodeURIComponent(endpoint.slug)}`,
      },
      cashu: {
        format: "cashuA",
        unit: CASHU_UNIT,
        unit_scale: CASHU_UNIT_SCALE,
        keyset_id: keyset.id,
        keys_url: `${base}/api/private-ecash/keys`,
        issue_url: `${base}/api/private-ecash/issue?slug=${encodeURIComponent(endpoint.slug)}`,
      },
    };
  }
  return {
    paymentRequired,
    header: encodePaymentRequiredHeader(paymentRequired),
    wwwAuthenticate,
    privateRails,
  };
}

/** Where verification and settlement are delegated. `FACILITATOR_URL` is already documented in SECURITY.md. */
export function hostedFacilitatorUrl(): string | null {
  const url = process.env.FACILITATOR_URL?.trim();
  return url ? url : null;
}

let settlementServer: Promise<x402ResourceServer> | null = null;

async function getSettlementServer(url: string): Promise<x402ResourceServer> {
  if (settlementServer) return settlementServer;
  settlementServer = (async () => {
    const client = new HTTPFacilitatorClient({ url } as never);
    const server = new x402ResourceServer(client);
    server.register(HOSTED_NETWORK, new ExactEvmScheme());
    await server.initialize();
    return server;
  })().catch((error) => {
    settlementServer = null;
    throw error;
  });
  return settlementServer;
}

export type HostedVerification =
  | { ok: true; transaction: string; payer: string | null; responseHeader: string }
  | { ok: false; reason: string };

/**
 * Verify and settle a payment for one challenge.
 *
 * This is delegated to the facilitator named by `FACILITATOR_URL`: the resource server checks the signed payload
 * against the advertised requirements, then asks the facilitator to settle. **Settlement happens before the handler
 * answer**, deliberately — we are the merchant of record for a hosted endpoint, so an answer must not be handed out
 * for a payment that was only claimed.
 *
 * When `FACILITATOR_URL` is unset the deployment cannot verify anything. The route says so and serves no answer;
 * it does not treat the presence of a header as payment.
 */
export async function verifyAndSettleHostedPayment(
  paymentSignatureHeader: string,
  requirements: Awaited<ReturnType<typeof buildHostedChallenge>>["paymentRequired"]["accepts"],
): Promise<HostedVerification> {
  const url = hostedFacilitatorUrl();
  if (!url) return { ok: false, reason: "payment verification is not configured on this deployment" };

  let payload;
  try {
    payload = decodePaymentSignatureHeader(paymentSignatureHeader);
  } catch {
    return { ok: false, reason: "the PAYMENT-SIGNATURE header is not a base64 x402 payment payload" };
  }

  let server: x402ResourceServer;
  try {
    server = await getSettlementServer(url);
  } catch {
    return { ok: false, reason: "the configured facilitator could not be reached, so the payment cannot be verified" };
  }

  const matched = server.findMatchingRequirements(requirements, payload);
  if (!matched) return { ok: false, reason: "the payment does not match the advertised requirements" };

  const verified = await server.verifyPayment(payload, matched);
  if (!verified.isValid) {
    return { ok: false, reason: verified.invalidMessage ?? verified.invalidReason ?? "the payment did not verify" };
  }

  const settled = await server.settlePayment(payload, matched);
  if (!settled.success) {
    return { ok: false, reason: settled.errorMessage ?? settled.errorReason ?? "the payment did not settle" };
  }
  return {
    ok: true,
    transaction: settled.transaction,
    payer: settled.payer ?? null,
    responseHeader: encodePaymentResponseHeader(settled),
  };
}
