import SELLER_DOCUMENT_JSON from "./generated/x402-sellers.generated.json";
import SELLER_MANIFEST_JSON from "./seller-manifest.json";
import { TOOL_NAMES, registerAllTools } from "@paystage/mcp/tools";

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
 * resolver, and the three intel402 routes. `/mcp` is deliberately absent because it is free
 * and never answers a 402 (#1015); `/v1/nz/entity` is absent because its publication gate is
 * closed (`docs/nz-entity-unpublished.md`). `apps/hosted/tests/discovery-parity.test.ts`
 * compares this list to the paid operations in the OpenAPI document and to the routes the app
 * serves, so an advertised route that is not payable, or a paid route that is not advertised,
 * turns the build red.
 */
export const X402_RESOURCES = [
  `${X402_BASE}/v1/evaluate_mcp_payment`,
  `${X402_BASE}/v1/paid/evaluate_mcp_payment`,
  `${X402_BASE}/v1/evaluate_outstanding_auths`,
  `${X402_BASE}/v1/gleif/entity`,
  // intel402 (#594): three separately priced intelligence routes. Documented here so an indexer
  // finds all of them from one file; each still has to answer a real 402 to be payable.
  `${X402_BASE}/v1/intel402/seller`,
  `${X402_BASE}/v1/intel402/category`,
  `${X402_BASE}/v1/intel402/cost`,
];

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

/**
 * Resources that are free and never answer a 402 (#1015).
 *
 * `/mcp` belongs here, not in `resources`: a client connects and negotiates tools before it can
 * pay anything, so charging it would break every current client (R71). The `why` line is the
 * record of that decision, and `apps/hosted/tests/x402-discovery.test.ts` builds the local app
 * and proves every entry answers 200 with no `payment-required` header.
 */
export const FREE_RESOURCES = [
  {
    url: `${X402_BASE}/mcp`,
    why: "free, Streamable HTTP MCP, no x402 challenge — charging it would break every current client (R71)",
  },
] as const;

/**
 * The tool sentence in `instructions`, derived from the surface clients actually get.
 *
 * The old copy said "nine read-only tools" while `/mcp` registered ten, one of which writes a
 * testnet transaction. The count comes from `TOOL_NAMES`; which tools write comes from the
 * `annotations` each registration passes to `registerTool`, captured off the real registration
 * rather than kept in a second list that could drift.
 */
type ToolAnnotation = { readOnlyHint?: boolean };
let registeredToolAnnotations: Map<string, ToolAnnotation> | null = null;

function toolAnnotationsFromRegistration(): Map<string, ToolAnnotation> {
  if (registeredToolAnnotations !== null) return registeredToolAnnotations;
  const captured = new Map<string, ToolAnnotation>();
  const recordingServer = {
    registerTool(name: string, config: { annotations?: ToolAnnotation }) {
      captured.set(name, config.annotations ?? {});
    },
  };
  registerAllTools(recordingServer as never, {
    // Never called: building the discovery document only reads the registered metadata.
    resolvePolicy: async () => {
      throw new Error("buildX402Discovery only reads tool metadata and never calls a tool");
    },
    version: "0.0.0",
  } as never);
  registeredToolAnnotations = captured;
  return captured;
}

const NUMBER_WORDS = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
  "nineteen", "twenty",
] as const;

function numberWord(value: number): string {
  return NUMBER_WORDS[value] ?? String(value);
}

function mcpToolSentence(): string {
  const annotations = toolAnnotationsFromRegistration();
  const names = TOOL_NAMES as readonly string[];
  const missing = names.filter((name) => !annotations.has(name));
  const extra = [...annotations.keys()].filter((name) => !names.includes(name));
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `MCP discovery cannot describe the registered surface: missing [${missing.join(", ")}], extra [${extra.join(", ")}]`,
    );
  }
  const unannotated = names.filter((name) => typeof annotations.get(name)?.readOnlyHint !== "boolean");
  if (unannotated.length > 0) {
    throw new Error(`MCP discovery cannot describe tools without a readOnlyHint: ${unannotated.join(", ")}`);
  }
  const readOnly = names.filter((name) => annotations.get(name)?.readOnlyHint === true);
  const writers = names.filter((name) => annotations.get(name)?.readOnlyHint === false);
  const mix =
    writers.length === 0
      ? `${numberWord(readOnly.length)} read-only tools, none writing`
      : `${numberWord(readOnly.length)} read-only and ${numberWord(writers.length)} that ${
          writers.length === 1 ? "writes" : "write"
        } (${writers.join(", ")})`;
  return `${X402_BASE}/mcp is Streamable HTTP and exposes ${numberWord(names.length)} tools: ${mix}.`;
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
    links: X402_DISCOVERY_LINKS,
    ...(payTo ? { ownershipProofs: [payTo] } : {}),
    instructions:
      "Read the 402 challenge first: it is the only universal discovery surface. " +
      "Each entry in `resources` answers an x402 v2 challenge in the Payment-Required header; " +
      "each entry in `freeResources` answers 200 with no `payment-required` header. " +
      `${mcpToolSentence()} ` +
      "The other discovery surfaces are listed under links (read order: 402 challenge -> /.well-known/x402 -> /openapi.json -> /llms.txt -> /sitemap.xml).",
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
