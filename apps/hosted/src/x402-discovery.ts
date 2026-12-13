import SELLER_DOCUMENT_JSON from "./generated/x402-sellers.generated.json";
import TOOL_FACTS_JSON from "./generated/x402-tool-facts.generated.json";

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
  // intel402 (#594): three separately priced intelligence routes. Documented here so an indexer
  // finds all of them from one file; each still has to answer a real 402 to be payable.
  `${X402_BASE}/v1/intel402/seller`,
  `${X402_BASE}/v1/intel402/category`,
  `${X402_BASE}/v1/intel402/cost`,
];

/**
 * Resources that are deliberately free, listed beside the paid ones (#1015).
 *
 * `resources` is what an indexer treats as payable, so `/mcp` cannot appear there: it is mounted
 * outside the payment gate and answers a free MCP handshake. Charging it would break every current
 * client (R71), and moving it into the paid list made the document claim a 402 the endpoint never
 * sends. The reason is carried per entry so the "free" is not just an omission.
 */
export const FREE_RESOURCES = [
  {
    resource: `${X402_BASE}/mcp`,
    method: "POST",
    free: true,
    x402Challenge: false,
    reason:
      "Free, with no x402 challenge, because charging /mcp would break every current client that connects without a wallet (R71). It is mounted outside the payment gate and answers a normal MCP handshake.",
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
 * Both numbers in it are facts about `packages/mcp/src/tools.ts`, not prose copied from a page: the
 * count is `TOOL_NAMES.length` and the writer is the tool whose registration says
 * `readOnlyHint: false`. `scripts/gen-x402-tool-facts.mjs` derives them from the same
 * `registerAllTools` call the Worker uses; the discovery test re-derives them and fails on drift.
 */
export function derivedToolSentence(): string {
  const writers = TOOL_FACTS.writerTools;
  const count = TOOL_FACTS.toolCount;
  const writerClause =
    writers.length === 0
      ? "no tool writes"
      : writers.length === 1
        ? `the only tool that writes is ${writers[0]} (readOnlyHint: false)`
        : `the tools that write are ${writers.join(", ")} (each readOnlyHint: false)`;
  return `${X402_BASE}/mcp is Streamable HTTP and exposes ${count} tools; ${writerClause}.`;
}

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
    freeResources: FREE_RESOURCES,
    ...(payTo ? { ownershipProofs: [payTo] } : {}),
    instructions:
      "Each entry in resources answers an x402 v2 challenge in the Payment-Required header. " +
      `${X402_BASE}/mcp is not in resources: it is listed in freeResources, answers no x402 challenge, and is free because charging it would break every current client (R71). ` +
      derivedToolSentence(),
    sellersSchema: SELLERS_SCHEMA,
    ...SELLERS,
  };
}
