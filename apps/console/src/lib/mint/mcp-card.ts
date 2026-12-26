/**
 * The mint402 MCP server cards (#1260).
 *
 * Two cards, two identities, one rule: a host names itself and no other property. `mint402.xyz` served the parent
 * PayStage card because its `/.well-known/mcp.json` was the static file every console host inherited; this module
 * builds the funnel host's own card and a minted endpoint's own card from the same shape, so a crawler that reads
 * `remotes` gets a URL for the thing it asked about.
 *
 * The registry-shaped field is `remotes` ([{ type, url }]); `transports` is kept beside it because the older card
 * format and our own discovery check read that name. Both point at the same machine surface, so the two spellings
 * cannot disagree.
 */
import { HOSTED_BY_LABEL, type HostedEndpoint } from "../hosted-endpoints";
import { MINT_HOST } from "./config";
import {
  MINT402_CONTRACT_PATH,
  MINT402_CONTRACT_VERSION,
  mintedEndpointMcpCardPath,
} from "./contract";

export const MCP_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/mcp-server-card.schema.json";

/** The parent PayStage server the other console hosts serve; kept here so a test can name it. */
export const PARENT_MCP_CARD_NAME = "io.github.base-buzz/x402-payment-safety";
export const PARENT_MCP_REMOTE_URL = "https://api.paystage.xyz/mcp";

/**
 * `mint402.xyz`'s own identity. The machine surface is the mint contract — the document that carries the schema ids
 * and every minted endpoint with its uptime — so that is the URL the card points a crawler at.
 */
export const MINT402_MCP_CARD_NAME = "io.github.base-buzz/mint402";
export const MINT402_MCP_REMOTE_URL = `https://${MINT_HOST}${MINT402_CONTRACT_PATH}`;

export interface McpRemote {
  type: "streamable-http";
  url: string;
}

function remote(url: string): McpRemote {
  return { type: "streamable-http", url };
}

/** The card `mint402.xyz/.well-known/mcp.json` serves. It names mint402, not the parent. */
export function buildMint402McpCard() {
  const remoteUrl = MINT402_MCP_REMOTE_URL;
  return {
    $schema: MCP_CARD_SCHEMA,
    name: MINT402_MCP_CARD_NAME,
    title: "mint402 — turn one URL into a paying x402 endpoint",
    description:
      "mint402 mints a priced x402 endpoint from a URL you already publish. The mint contract lists the schema ids and every minted endpoint with its own uptime; each endpoint answers at /api/hosted/<slug>.",
    version: String(MINT402_CONTRACT_VERSION),
    websiteUrl: `https://${MINT_HOST}`,
    repository: { url: "https://github.com/base-buzz/paystage", source: "github" },
    transports: [remote(remoteUrl)],
    remotes: [remote(remoteUrl)],
    capabilities: {},
    keywords: ["x402", "mint402", "paid data", "hosted endpoints", "usdc", "base", "eip155:8453"],
    documentation: `https://${MINT_HOST}/llms.txt`,
    discovery: `https://${MINT_HOST}/.well-known/mint402.json`,
    contract: remoteUrl,
  };
}

/**
 * A minted endpoint's card. The endpoint has no host of its own: its hosted URL is `/api/hosted/<slug>` on the
 * origin that answered, and that URL — not `api.paystage.xyz/mcp` — is what `remotes[0].url` names.
 */
export function buildMintedEndpointMcpCard(endpoint: HostedEndpoint, origin: string) {
  const url = new URL(`/api/hosted/${endpoint.slug}`, origin).href;
  const discovery = new URL(`/api/hosted/${endpoint.slug}/contract`, origin).href;
  const mcpCard = new URL(mintedEndpointMcpCardPath(endpoint.slug), origin).href;
  return {
    $schema: MCP_CARD_SCHEMA,
    name: endpoint.slug,
    title: `mint402 endpoint — ${endpoint.slug}`,
    description: `The minted x402 endpoint ${endpoint.slug} answers at ${url}. Its per-endpoint discovery document lists the schema ids, price, payee and uptime. ${HOSTED_BY_LABEL}.`,
    version: String(MINT402_CONTRACT_VERSION),
    websiteUrl: url,
    transports: [remote(url)],
    remotes: [remote(url)],
    capabilities: {},
    keywords: ["x402", "mint402", endpoint.slug, "hosted endpoint", "usdc", "base", "eip155:8453"],
    discovery,
    mcp_card: mcpCard,
    hosted_by: HOSTED_BY_LABEL,
  };
}
