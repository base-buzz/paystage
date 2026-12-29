import SELLER_DOCUMENT_JSON from "./generated/x402-sellers.generated.json";
import TOOL_FACTS_JSON from "./generated/x402-tool-facts.generated.json";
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

/**
 * The payable resources, one per price-table operation that is public (#1149).
 *
 * This is the same list as the `POST`/`GET` operations in `/openapi.json` that carry
 * `x-payment-info`: the paid evaluation paths and their always-challenging alias, the GLEIF
 * resolver, and the four intel402 routes. `/mcp` is deliberately absent because it is free
 * and never answers a 402 (#1015) — it is listed in `FREE_RESOURCES` instead, with the reason;
 * `/v1/nz/entity` is absent because its publication gate is closed
 * (`docs/nz-entity-unpublished.md`). `apps/hosted/tests/discovery-parity.test.ts` compares this
 * list to the paid operations in the OpenAPI document and to the routes the app serves, so an
 * advertised route that is not payable, or a paid route that is not advertised, turns the build
 * red. `apps/hosted/tests/x402-discovery.test.ts` builds the app and demands a real 402 from
 * every entry here and a real 200 from every entry in `FREE_RESOURCES`.
 */
export const X402_RESOURCES = [
  `${X402_BASE}/v1/evaluate_mcp_payment`,
  `${X402_BASE}/v1/paid/evaluate_mcp_payment`,
  `${X402_BASE}/v1/evaluate_outstanding_auths`,
  `${X402_BASE}/v1/gleif/entity`,
  // intel402 (#594, #1277): separately priced intelligence routes. Documented here so an indexer
  // Cross-county property underwriting (#2056). Advertised here; the route answers 503 before
  // payment when a deployment has no property serving store loaded.
  `${X402_BASE}/v1/property/underwrite`,
  // intel402 (#594): three separately priced intelligence routes. Documented here so an indexer
  // finds all of them from one file; each still has to answer a real 402 to be payable.
  `${X402_BASE}/v1/intel402/seller`,
  `${X402_BASE}/v1/intel402/category`,
  `${X402_BASE}/v1/intel402/cost`,
  `${X402_BASE}/v1/intel402/wallet`,
];

/**
 * Resources that are deliberately free, listed beside the paid ones (#1015).
 *
 * `resources` is what an indexer treats as payable, so `/mcp` cannot appear there: it is mounted
 * outside the payment gate and answers a free MCP handshake. Charging it would break every current
 * client (R71), and listing it as paid made the document claim a 402 the endpoint never sends.
 * The reason travels with the entry so the "free" is stated and not merely an omission.
 */
export const FREE_RESOURCES = [
  {
    resource: `${X402_BASE}/mcp`,
    method: "POST",
    free: true,
    x402Challenge: false,
    reason:
      "free, with no x402 challenge, because charging /mcp would break every current client that connects without a wallet (R71); it is mounted outside the payment gate and answers a normal MCP handshake",
  },
] as const;

const TOOL_FACTS = TOOL_FACTS_JSON as unknown as {
  schema: string;
  toolCount: number;
  writerTools: string[];
};

/**
 * The tool sentence, derived from the registrations (#1015).
 *
 * Both facts in it come from `packages/mcp/src/tools.ts`, not from prose copied off a page: the
 * count is `TOOL_NAMES.length` and the writer tools are the registrations whose `annotations` say
 * `readOnlyHint: false`. `scripts/gen-x402-tool-facts.mjs` derives them from those same
 * registrations; `apps/hosted/tests/x402-discovery.test.ts` re-derives them from
 * `@paystage/mcp/tools` and fails on drift.
 */
export function derivedToolSentence(): string {
  const writers = TOOL_FACTS.writerTools;
  const count = TOOL_FACTS.toolCount;
  const readers = count - writers.length;
  const writerClause =
    writers.length === 0
      ? "no tool writes (all are registered readOnlyHint: true)"
      : writers.length === 1
        ? `the only tool that writes is ${writers[0]} (readOnlyHint: false) and the other ${readers} are read-only`
        : `the tools that write are ${writers.join(", ")} (each readOnlyHint: false) and the other ${readers} are read-only`;
  return `${X402_BASE}/mcp is Streamable HTTP and exposes ${count} tools; ${writerClause}.`;
}

/**
 * Links from this document to the other three discovery surfaces on the same host (#1149).
 *
 * The 402 challenge is the only universal discovery surface (R344); these files are optional
 * metadata, and the links are here so an agent that reads this one file can find the contract,
 * the prose map and the sitemap without guessing paths.
 */
export const X402_DISCOVERY_LINKS = {
  llms: `${X402_BASE}/llms.txt`,
  sitemap: `${X402_BASE}/sitemap.xml`,
  openapi: `${X402_BASE}/openapi.json`,
} as const;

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
  const mcpFree = FREE_RESOURCES.find((entry) => entry.resource === `${X402_BASE}/mcp`);
  if (!mcpFree) {
    throw new Error("FREE_RESOURCES must name /mcp: the instructions state why it is free (#1015)");
  }
  return {
    version: 1,
    resources: X402_RESOURCES,
    freeResources: FREE_RESOURCES,
    links: X402_DISCOVERY_LINKS,
    ...(payTo ? { ownershipProofs: [payTo] } : {}),
    instructions:
      "Read the 402 challenge first: it is the only universal discovery surface. " +
      "Each entry in resources answers an x402 v2 challenge in the Payment-Required header. " +
      `${X402_BASE}/mcp is not in resources: it is listed in freeResources and is ${mcpFree.reason}. ` +
      derivedToolSentence() +
      " The other discovery surfaces are listed under links (read order: 402 challenge -> /.well-known/x402 -> /openapi.json -> /llms.txt -> /sitemap.xml).",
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
