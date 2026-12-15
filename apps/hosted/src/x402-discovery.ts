import SELLER_DOCUMENT_JSON from "./generated/x402-sellers.generated.json";
import SELLER_MANIFEST_JSON from "./seller-manifest.json";

/**
 * One builder for the `/.well-known/x402` document, called by both hosts (#957).
 *
 * The apex used to answer with a hand-written three-resource copy while the API host answered with the
 * full compatibility document. Two copies of a discovery file are two claims about what is payable, and
 * the apex was the stale one. This module is the single place the document is assembled: the API route
 * and the console route both call it, so a resource, instruction or seller added here answers on both
 * hosts or on neither.
 *
 * The seller list itself is `generated/x402-sellers.generated.json`, derived by
 * `scripts/gen-x402-sellers.mjs` from committed artefacts and checked by
 * `scripts/check-x402-sellers.mjs`. Nothing in this file is typed from memory.
 */

export const X402_BASE = "https://api.paystage.xyz";

export const X402_RESOURCES = [
  `${X402_BASE}/v1/evaluate_mcp_payment`,
  `${X402_BASE}/v1/evaluate_outstanding_auths`,
  `${X402_BASE}/mcp`,
  // intel402 (#594): three separately priced intelligence routes. Documented here so an indexer
  // finds all of them from one file; each still has to answer a real 402 to be payable.
  `${X402_BASE}/v1/intel402/seller`,
  `${X402_BASE}/v1/intel402/category`,
  `${X402_BASE}/v1/intel402/cost`,
];

const { schema: SELLERS_SCHEMA, ...SELLERS } = SELLER_DOCUMENT_JSON as unknown as {
  schema: string;
  generatedAt: string;
  cap: { usd: number };
  count: number;
  sellers: Array<{
    name: string;
    host: string;
    priceUsd: number;
    chain: string;
    asset: string;
    payTo?: string | null;
    capUsd: number;
  }>;
  [key: string]: unknown;
};

/**
 * The document both hosts serve.
 *
 * `payTo` is optional because the apex Worker does not receive the API host's binding; the seller rows
 * already carry each seller's own `payTo`, so the apex document is complete without the top-level
 * ownership proof. When the API host has `PAYSTAGE_PAY_TO`, it adds `ownershipProofs`; every other key
 * is identical on both hosts by construction.
 */
export function buildX402Discovery({ payTo = null }: { payTo?: string | null } = {}) {
  return {
    version: 1,
    resources: X402_RESOURCES,
    ...(payTo ? { ownershipProofs: [payTo] } : {}),
    instructions:
      "Each resource answers an x402 v2 challenge in the Payment-Required header. " +
      `${X402_BASE}/mcp is Streamable HTTP and exposes nine read-only tools.`,
    sellersSchema: SELLERS_SCHEMA,
    ...SELLERS,
    /**
     * #1325: each route's category is the seller's own declaration, recorded with
     * `attested_by: seller` and the declaration date (`source: seller-declared`). The 402
     * challenge carries no category and no third-party attester exists, so this is a claim,
     * never a verification. `@paystage/preflight` resolves the same manifest for the guard.
     */
    seller_manifest: {
      ...SELLER_MANIFEST_JSON,
      source: "seller-declared",
      note: "Every category listed here is the seller's own declaration, not a verification.",
    },
  };
}
