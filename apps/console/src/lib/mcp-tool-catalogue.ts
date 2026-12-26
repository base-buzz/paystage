/**
 * R468 (read 2026-12-16): the MCP tool catalogues beside the x402 routes on the 42 `/mcp` hosts.
 *
 * The question was whether the MCP tool list is a second, free catalogue or the x402 catalogue under another
 * naming convention. The answer is the second: 929 of 1,218 tool names (on 40 of the 41 hosts that listed
 * tools) share a segment with a manifest or OpenAPI path, no tool list carried a price, and of 18 sampled calls
 * made once with `{}` and no payment, 7 answered with a 402 challenge, 4 with a free answer and 7 with a
 * validation error (an argument was required — that is neither free nor paywalled).
 *
 * **A tool name alone cannot say what it costs.** The price is on the manifest or the 402 challenge; a
 * description that mentions x402/paid/USDC wording is a hint, not a price. A validation error is not "free".
 *
 * The numbers are quoted from the R468 finding, not re-derived here: the finding's own artefacts are
 * `docs/state/mcp-tool-names-2026-12-16.json`, `docs/state/discovery-resources-probe-2026-12-16.json` and
 * `docs/state/openapi-vs-manifest-probe-2026-12-16.json` in the ops tree. Re-read, do not edit in place.
 */
export const MCP_TOOL_CATALOGUE_READ_ON = "2026-12-16";

export interface McpToolCatalogueSample {
  /** Hosts called once with `{}` and no payment. */
  hosts: number;
  /** `payment_required` / 402 challenge returned. */
  paymentRequired: number;
  /** A free answer returned. */
  free: number;
  /** A validation error / required argument — neither free nor paywalled. */
  validation: number;
}

export interface McpToolCatalogueFacts {
  hosts: number;
  hostsWithToolList: number;
  toolsListed: number;
  hostsWhereNamesMatch: number;
  namesMatched: number;
  /** Hosts whose tool descriptions mention x402 / paid / USDC wording (a hint, not a price). */
  hostsMentioningX402: number;
  /** Hosts that answered no tools this pass (the R466 pass read 37 on `/mcp`). */
  hostsWithNoTools: readonly string[];
  sample: McpToolCatalogueSample;
}

export const MCP_TOOL_CATALOGUE: McpToolCatalogueFacts = {
  hosts: 42,
  hostsWithToolList: 41,
  toolsListed: 1218,
  hostsWhereNamesMatch: 40,
  namesMatched: 929,
  hostsMentioningX402: 32,
  hostsWithNoTools: ["erc8004.heyanon.ai"],
  sample: { hosts: 18, paymentRequired: 7, free: 4, validation: 7 },
};

/** The share of tool names that match a manifest or OpenAPI path, one decimal. */
export function mcpToolCatalogueMatchPct(): string {
  return `${((MCP_TOOL_CATALOGUE.namesMatched / MCP_TOOL_CATALOGUE.toolsListed) * 100).toFixed(1)}%`;
}

/** The sentence the page prints for the sample; the three parts always sum to the hosts called. */
export function mcpToolCatalogueSampleSentence(): string {
  const s = MCP_TOOL_CATALOGUE.sample;
  return `${s.hosts} tools called once with no arguments and no payment: ${s.paymentRequired} returned a payment challenge, ${s.free} a free answer, ${s.validation} a validation error (an argument was required).`;
}

/** The caveats, kept as a list so the page prints all of them and a test can pin each one. */
export const MCP_TOOL_CATALOGUE_CAVEATS: readonly string[] = [
  "One sampled call per host, `{}` arguments, no payment — the sample is small and many tools need arguments; the payment share is a floor.",
  "\"Match\" is a segment heuristic, not a proof that the tool and the route are the same operation.",
  "erc8004.heyanon.ai answered no tools this pass (the 2026-12-16 `/mcp` read saw 37) — a per-host difference between passes.",
  "SSE hosts were included; one of them answered no tools this pass.",
];
