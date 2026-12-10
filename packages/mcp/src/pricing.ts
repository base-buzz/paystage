/**
 * The per-tool pricing metadata the MCP manifest carries (#983).
 *
 * An agent reads `tools/list` before it calls anything. Until this module existed, two tools had a
 * paid hosted route of the same name and the manifest said nothing about it; an agent could not see
 * the price before the call. Here every tool is classified, and the record is generated from
 * committed artefacts — never typed:
 *
 *  - **price** comes from `apps/hosted/src/routes/openapi.ts`'s `x-payment-info` on the paid
 *    operation that ends in the tool's name ($0.002 per call, USDC on Base). A tool with no paid
 *    operation is explicitly `free: true`. The local MCP call itself makes no payment; a priced
 *    entry's `scope` names the hosted route the price belongs to, so the manifest cannot be read as
 *    "calling this tool costs money".
 *  - **cap** comes from the committed demo Vouch pass archive through #958's
 *    `scripts/lib/pass-cap.mjs`: the pass renders the signed mandate's `scope.per_payment` ($2.00,
 *    the ceiling for one payment, inclusive) and `scope.window_amount` ($20.00 per 24h). There is no
 *    committed snapshot of the hosted mandate store, so this is a **demo value**, not a live limit;
 *    {@link MCP_PRICING.capProvenance} says exactly that, with the archive's commit date.
 *
 * `packages/mcp/src/pricing.generated.json` is written by `scripts/gen-mcp-pricing.mjs`; the test in
 * `tests/manifest-pricing.test.ts` re-runs the same derivation and fails on any drift.
 */
import GENERATED from "./pricing.generated.json" with { type: "json" };
import type { ToolName } from "./tools.js";

/** A tool with no price and no cap. `free` is the only field, so a price cannot ride along. */
export interface FreeToolPricing {
  free: true;
}

/** A tool whose hosted HTTP route is sold per call; the cap is the demo pass's mandate scope. */
export interface PricedToolPricing {
  free?: never;
  priceUsd: number;
  /** The recorded decimal text, kept so a render never re-formats (or rounds) the figure. */
  priceUsdText: string;
  priceUnit: "per call";
  currency: "USDC";
  chain: "Base";
  capUsd: number;
  capWindow: "24h";
  perPaymentCapUsd: number;
  /** Which surface the price belongs to. Present so the local MCP call is not described as paid. */
  scope: string;
}

export type ToolPricing = FreeToolPricing | PricedToolPricing;

export interface McpPricingDocument {
  schema: string;
  currency: string;
  chain: string;
  priceUnit: string;
  capWindow: string;
  capProvenance: string;
  sources: {
    prices: { file: string; committedOn: string; field: string; note: string };
    cap: {
      file: string;
      committedOn: string;
      serial: string;
      passJsonSha1: string;
      perPaymentUsd: string;
      dailyUsd: string;
      window: string;
      meaning: string;
    };
  };
  tools: Record<string, ToolPricing>;
}

/** The committed, generated record. `pricing.generated.json` is the only source of the figures. */
export const MCP_PRICING = GENERATED as unknown as McpPricingDocument;

/** The one line that stops the cap being read as a live store value. */
export const CAP_PROVENANCE = MCP_PRICING.capProvenance;

/**
 * The line a server client sees once, in `initialize`'s `instructions`, beside every tool's own
 * `_meta` record. It states the provenance and the fact that the local call is free.
 */
export const MCP_PRICING_INSTRUCTIONS =
  "Pricing: a tool marked free costs nothing to call. A priced tool names the hosted HTTP route its " +
  "price belongs to and the price is USDC on Base per call; the local MCP tool call itself makes no payment. " +
  CAP_PROVENANCE;

/** `USDC on Base · $0.002 per call · demo pass cap $20.00 per 24h`, or `free`. */
export function pricingLabel(pricing: ToolPricing): string {
  if (pricing.free === true) return "free";
  return (
    `${pricing.currency} on ${pricing.chain} · $${pricing.priceUsdText} ${pricing.priceUnit}` +
    ` · demo pass cap $${pricing.capUsd.toFixed(2)} per ${pricing.capWindow}`
  );
}

/** The `_meta` payload for one registered tool. Throws when a tool has no classification. */
export function pricingMetaFor(name: string): Record<string, unknown> {
  const pricing = MCP_PRICING.tools[name];
  if (pricing === undefined) {
    throw new Error(`MCP tool "${name}" has no pricing classification — regenerate pricing.generated.json`);
  }
  return pricing.free === true
    ? { free: true }
    : { ...pricing, capProvenance: MCP_PRICING.capProvenance };
}

/**
 * Problems with a pricing record, empty when it is publishable. Exported so the manifest test can
 * feed it a broken copy and prove each rule reddens, and so registration can refuse to publish an
 * incomplete record at all.
 */
export function validatePricingDocument(document: McpPricingDocument, toolNames: readonly string[]): string[] {
  const problems: string[] = [];
  if (document?.schema !== "paystage-mcp-tool-pricing/v1") problems.push("schema is not paystage-mcp-tool-pricing/v1");
  if (document?.currency !== "USDC") problems.push("currency is not USDC");
  if (document?.priceUnit !== "per call") problems.push("priceUnit is not per call");
  if (document?.capWindow !== "24h") problems.push("capWindow is not 24h");
  if (!/demo value, not a live store record/.test(document?.capProvenance ?? "")) {
    problems.push("capProvenance does not say the cap is a demo value, not a live store record");
  }
  if (!/\d{4}-\d{2}-\d{2}/.test(document?.sources?.cap?.committedOn ?? "")) {
    problems.push("the cap has no source date");
  }
  if (!/\d{4}-\d{2}-\d{2}/.test(document?.sources?.prices?.committedOn ?? "")) {
    problems.push("the price has no source date");
  }

  const declared = Object.keys(document?.tools ?? {});
  for (const name of toolNames) {
    const pricing = document?.tools?.[name] as ToolPricing | undefined;
    if (pricing === undefined) {
      problems.push(`${name} has neither a price nor free: true`);
      continue;
    }
    if (pricing.free === true) {
      const extra = Object.keys(pricing).filter((key) => key !== "free");
      if (extra.length > 0) problems.push(`${name} is free but also publishes ${extra.join(", ")}`);
      continue;
    }
    if (!Number.isFinite(pricing.priceUsd) || pricing.priceUsd <= 0) problems.push(`${name} is priced but has no priceUsd`);
    if (typeof pricing.priceUsdText !== "string" || !/^\d+(?:\.\d+)?$/.test(pricing.priceUsdText)) {
      problems.push(`${name} has no recorded price text`);
    }
    if (pricing.priceUnit !== "per call") problems.push(`${name} has a price without its unit`);
    if (pricing.currency !== "USDC" || pricing.chain !== "Base") problems.push(`${name} has a price without USDC on Base`);
    if (!Number.isFinite(pricing.capUsd) || pricing.capUsd <= 0) problems.push(`${name} is priced but has no capUsd`);
    if (pricing.capWindow !== "24h") problems.push(`${name} is priced but has no cap window`);
    if (!Number.isFinite(pricing.perPaymentCapUsd) || pricing.perPaymentCapUsd <= 0) {
      problems.push(`${name} has no per-payment ceiling`);
    }
    if (!/x402/.test(pricing.scope ?? "")) problems.push(`${name} does not name the paid route it belongs to`);
  }
  for (const name of declared) {
    if (!toolNames.includes(name)) problems.push(`${name} is classified but is not a registered tool`);
  }
  return problems;
}

/** Registration guard: an incomplete record must fail before the manifest is served, not in a test. */
export function assertPricingComplete(toolNames: readonly string[]): void {
  const problems = validatePricingDocument(MCP_PRICING, toolNames);
  if (problems.length > 0) {
    throw new Error(`MCP pricing manifest is not publishable:\n  ${problems.join("\n  ")}`);
  }
}
