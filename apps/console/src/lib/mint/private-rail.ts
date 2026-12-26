/**
 * The private payment rail for a minted endpoint (#1287).
 *
 * One rail is built: `blind-pack`, the x402 prepaid Privacy Pass pack from `@paystage/x402-blind-pack`
 * (RFC 9474 blind RSA, RFC 9576 architecture, RFC 9577 `Authorization: PrivateToken`, RFC 9578 issuance). A buyer
 * makes ONE x402 payment for a pack of tokens; each protected call presents one token, verified locally against
 * the issuer public key with no chain call.
 *
 * The privacy boundary is the package's, stated exactly: a token carries no payer, pack id, receipt id or deposit
 * reference; the redemption log records only the token's SHA-256, timestamp, outcome and reason. Unlinkability holds
 * against the issuer's stored record and the chain only — an issuer that is also the verifier still sees each call's
 * connection and timing, and bearer tokens are not refundable. The seller's paid-call event log is deliberately not
 * written for a token-paid call: it would carry a per-call row with no settlement behind it.
 *
 * Deployment seam: the issuer keypair comes from `BLIND_PACK_ISSUER_KEY` (base64 PKCS#8 DER, or a PEM). With no key
 * the pack route and the PrivateToken path answer 503 and the standard x402 rail keeps working. The default replay
 * store is in-memory per isolate: a token cannot be spent twice inside one isolate, and a multi-instance deployment
 * needs a shared `ReplayStore` keyed by token id — not built in this lane.
 */
import "server-only";

import { createHash, createPrivateKey, createPublicKey } from "node:crypto";

import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import {
  createBlindPackServer,
  type BlindPackServer,
  type PackFacilitator,
} from "@paystage/x402-blind-pack";

import { hostedFacilitatorUrl } from "@/lib/hosted-challenge";
import { HOSTED_NETWORK, HOSTED_USDC, type HostedEndpoint } from "@/lib/hosted-endpoints";

/** One x402 payment buys this many Privacy Pass tokens for one minted endpoint. */
export const BLIND_PACK_TOKENS_PER_PACK = 100;

/** The price of a pack in atomic USDC: N calls' worth of the endpoint's per-call price. */
export function blindPackAmountMicros(priceMicroUsd: number, tokens = BLIND_PACK_TOKENS_PER_PACK): string {
  return String(priceMicroUsd * tokens);
}

/** `POST /api/hosted/<slug>/pack` — the only place a buyer pays for the private rail. */
export function blindPackPath(slug: string): string {
  return `/api/hosted/${slug}/pack`;
}

export function blindPackUrl(origin: string, slug: string): string {
  return new URL(blindPackPath(slug), origin).href;
}

/** Whether a request is attempting the RFC 9577 `Authorization: PrivateToken` path. */
export function hasPrivateTokenAuthorization(request: Request): boolean {
  return /^PrivateToken\b/i.test(request.headers.get("authorization") ?? "");
}

export interface PrivateRailDeps {
  /** Test/local injection: a pre-generated issuer keypair. Production reads `BLIND_PACK_ISSUER_KEY`. */
  keyPair?: CryptoKeyPair;
  /** Test/local injection: a facilitator stand-in. Production uses `FACILITATOR_URL`. */
  facilitator?: PackFacilitator;
  issuerName?: string;
}

let issuerKeyPromise: Promise<CryptoKeyPair | null> | null = null;

/**
 * Load the issuer keypair from `BLIND_PACK_ISSUER_KEY`. Supports base64 PKCS#8 DER (single line) and PEM.
 * The same key is used across endpoints; the RFC 9577 `TokenChallenge` binds each endpoint through its
 * redemption context (the endpoint slug), so a token issued for one minted endpoint does not verify at another.
 */
async function issuerKeyPair(): Promise<CryptoKeyPair | null> {
  if (issuerKeyPromise) return issuerKeyPromise;
  issuerKeyPromise = (async () => {
    const raw = process.env.BLIND_PACK_ISSUER_KEY?.trim();
    if (!raw) return null;
    try {
      const key = raw.includes("BEGIN")
        ? createPrivateKey({ key: raw.replace(/\\n/g, "\n"), format: "pem" })
        : createPrivateKey({ key: Buffer.from(raw, "base64"), format: "der", type: "pkcs8" });
      const pkcs8 = new Uint8Array(key.export({ type: "pkcs8", format: "der" }) as Uint8Array);
      const spki = new Uint8Array(createPublicKey(key).export({ type: "spki", format: "der" }) as Uint8Array);
      const privateKey = await crypto.subtle.importKey(
        "pkcs8",
        pkcs8,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" },
        true,
        ["sign"],
      );
      const publicKey = await crypto.subtle.importKey(
        "spki",
        spki,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-384" },
        true,
        ["verify"],
      );
      return { privateKey, publicKey } as CryptoKeyPair;
    } catch {
      return null;
    }
  })();
  return issuerKeyPromise;
}

/** Test seam: forget the cached env key and endpoint servers. Never called on the request path. */
export function resetPrivateRailCacheForTests(): void {
  issuerKeyPromise = null;
  serverCache.clear();
  facilitatorPromise = null;
}

let facilitatorPromise: Promise<PackFacilitator> | null = null;

/**
 * The purchase rail's verify/settle adapter. Redemption never touches this object: a PrivateToken call is local
 * crypto only. Without `FACILITATOR_URL` the pack offer can still be built, and a purchase fails honestly at verify.
 */
async function defaultFacilitator(): Promise<PackFacilitator> {
  if (facilitatorPromise) return facilitatorPromise;
  const build = (async (): Promise<PackFacilitator> => {
    const url = hostedFacilitatorUrl();
    if (!url) {
      return {
        async verify() {
          return { isValid: false, invalidReason: "payment verification is not configured on this deployment" };
        },
        async settle() {
          return {
            success: false,
            errorReason: "payment settlement is not configured on this deployment",
            transaction: "",
            network: HOSTED_NETWORK,
          };
        },
      };
    }
    const client = new HTTPFacilitatorClient({ url } as never);
    const server = new x402ResourceServer(client);
    server.register(HOSTED_NETWORK, new ExactEvmScheme());
    await server.initialize();
    return {
      async verify(paymentPayload, requirements) {
        const matched = server.findMatchingRequirements([requirements], paymentPayload);
        if (!matched) return { isValid: false, invalidReason: "the payment does not match the pack requirements" };
        return server.verifyPayment(paymentPayload, matched);
      },
      async settle(paymentPayload, requirements) {
        const matched = server.findMatchingRequirements([requirements], paymentPayload);
        if (!matched) {
          return {
            success: false,
            errorReason: "the payment does not match the pack requirements",
            transaction: "",
            network: requirements.network,
          };
        }
        return server.settlePayment(paymentPayload, matched);
      },
    };
  })();
  facilitatorPromise = build.catch((error) => {
    facilitatorPromise = null;
    throw error;
  });
  return facilitatorPromise;
}

const serverCache = new Map<string, Promise<BlindPackServer | null>>();

function serverKey(endpoint: HostedEndpoint, origin: string, issuerName: string): string {
  return [origin, endpoint.slug, endpoint.price_micro_usd, endpoint.pay_to, issuerName].join("|");
}

/**
 * The issuer/verifier for one minted endpoint. Injected deps are never cached (tests); production servers are cached
 * per origin + slug + price + payTo so the in-memory replay store survives between calls in one isolate.
 */
export async function privateRailServer(
  endpoint: HostedEndpoint,
  origin: string,
  deps: PrivateRailDeps = {},
): Promise<BlindPackServer | null> {
  const keyPair = deps.keyPair ?? (await issuerKeyPair());
  if (!keyPair) return null;
  const issuerName = deps.issuerName || process.env.BLIND_PACK_ISSUER_NAME?.trim() || new URL(origin).host;
  const injected = deps.keyPair !== undefined || deps.facilitator !== undefined;
  const key = serverKey(endpoint, origin, issuerName);
  if (!injected) {
    const cached = serverCache.get(key);
    if (cached) return cached;
  }
  const build = (async (): Promise<BlindPackServer | null> => {
    try {
      return await createBlindPackServer({
        issuerName,
        price: {
          amount: blindPackAmountMicros(endpoint.price_micro_usd),
          asset: HOSTED_USDC,
          network: endpoint.network,
          payTo: endpoint.pay_to,
          scheme: "exact",
          maxTimeoutSeconds: 300,
        },
        tokensPerPack: BLIND_PACK_TOKENS_PER_PACK,
        keyPair,
        // A token for endpoint A does not verify at endpoint B: the slug's SHA-256 is the RFC 9577 redemption
        // context (the wire format requires an empty context or 32 bytes).
        redemptionContext: new Uint8Array(createHash("sha256").update(endpoint.slug).digest()),
        facilitator: deps.facilitator ?? (await defaultFacilitator()),
        resourceUrl: blindPackUrl(origin, endpoint.slug),
        description: `prepaid pack of ${BLIND_PACK_TOKENS_PER_PACK} Privacy Pass tokens for ${endpoint.slug}`,
        packPath: blindPackPath(endpoint.slug),
      });
    } catch {
      return null;
    }
  })();
  if (!injected) serverCache.set(key, build);
  return build;
}

function railUnavailable(origin: string, slug: string, status = 503): Response {
  return new Response(
    JSON.stringify({
      error: "private_rail_not_configured",
      detail:
        "this deployment has no blind-pack issuer key (BLIND_PACK_ISSUER_KEY), so the private rail cannot issue or verify tokens; the standard x402 rail is unaffected",
      endpoint: slug,
      pack: blindPackUrl(origin, slug),
    }),
    { status, headers: { "content-type": "application/json", "cache-control": "no-store" } },
  );
}

/**
 * `POST /api/hosted/<slug>/pack` — one x402 payment for a pack. Without PAYMENT-SIGNATURE the pack server answers
 * 402 with the standard `PAYMENT-REQUIRED` header and the `paystage-blind-pack` extension carrying the offer.
 */
export async function handlePackPurchase(
  endpoint: HostedEndpoint,
  origin: string,
  request: Request,
  deps: PrivateRailDeps = {},
): Promise<Response> {
  const server = await privateRailServer(endpoint, origin, deps);
  if (!server) return railUnavailable(origin, endpoint.slug);
  return server.handlePurchase(request);
}

/** The redemption-log entry shape we promise callers: token hash + outcome + reason only. */
export const REDEMPTION_LOG_KEYS = ["at", "tokenId", "outcome", "reason"] as const;

export function isRailUnavailableError(error: unknown): boolean {
  return error instanceof Error && error.message === "private_rail_not_configured";
}
