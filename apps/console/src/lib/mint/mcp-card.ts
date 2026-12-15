/**
 * The machine-readable cards for mint402 (#1260).
 *
 * Two cards, one shape:
 *
 * - `mint402.xyz/.well-known/mcp.json` describes the funnel itself. Before #1260 the host inherited
 *   PayStage's static card, so an MCP crawler reading the funnel was told it had found
 *   `io.github.base-buzz/x402-payment-safety` and `remotes: null`.
 * - A minted endpoint serves its own card at `<endpoint-url>/.well-known/mcp.json`, naming its own
 *   hosted URL in `remotes: [{ type: "streamable-http", url }]`. The card is derived from the live
 *   hosted-endpoints row at request time — no publish step and no second store to keep in sync.
 *
 * `remotes` is the field the MCP registry carries for a hosted endpoint (R373: 96 of 100 servers);
 * our cards previously had only `transports`, so a crawler reading `remotes` saw null. Both fields
 * are kept: registries read `remotes`, the SEP-1649 card readers read `transports`.
 */

/** The funnel's canonical origin; card URLs use it rather than the request host so tests are host-independent. */
export const MINT402_ORIGIN = "https://mint402.xyz";

/** The unversioned card path every existing crawler tries. */
export const MCP_CARD_PATH = "/.well-known/mcp.json";

/** SEP-1649's static card path; served on the funnel host too. */
export const MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json";

/** The schema URL PayStage's own card already names. */
export const MCP_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/mcp-server-card.schema.json";

/** Card format version, not a package version (the funnel has no npm package, by design). */
export const MINT402_CARD_VERSION = "1.0.0";

/** The registry-style name for the funnel's own card. It must not name the parent property. */
export const MINT402_CARD_NAME = "xyz.mint402/mint";

/** Name a minted endpoint's own card, one namespace per hosted slug. */
export function mintedEndpointCardName(slug: string): string {
  return `xyz.mint402/${slug}`;
}

/** `<endpoint-url>/.well-known/mcp.json` — the path a minted endpoint's own card is served at. */
export function mintedEndpointCardUrl(endpointUrl: string): string {
  return `${endpointUrl.replace(/\/+$/, "")}${MCP_CARD_PATH}`;
}

/**
 * Pull the hosted slug out of a card path (`/api/hosted/<slug>/.well-known/mcp.json` or the
 * SEP-1649 `server-card.json` spelling). The middleware rewrites these to the per-slug route.
 */
export function hostedCardSlugFromPath(pathname: string): string | null {
  const match = /^\/api\/hosted\/([a-z0-9-]{1,64})\/(?:\.well-known\/mcp\.json|\.well-known\/mcp\/server-card\.json)$/.exec(
    pathname,
  );
  return match?.[1] ?? null;
}

/** The funnel host's card: mint402, its own name, and a remote pointing at its mint API. */
export function mint402McpCard(origin: string = MINT402_ORIGIN) {
  const base = origin.replace(/\/+$/, "");
  const remoteUrl = `${base}/api/mint`;
  return {
    $schema: MCP_CARD_SCHEMA,
    name: MINT402_CARD_NAME,
    title: "mint402 — turn one URL into a paying x402 endpoint",
    description:
      "mint402 turns one public URL into a hosted x402 endpoint: inspect the source, price it against comparable x402 sellers, and mint a 402 with a paper receipt. Each minted endpoint serves its own MCP server card at <endpoint>/.well-known/mcp.json.",
    version: MINT402_CARD_VERSION,
    websiteUrl: base,
    remotes: [{ type: "streamable-http", url: remoteUrl }],
    transports: [{ type: "streamable-http", url: remoteUrl }],
    capabilities: { tools: { listChanged: false } },
    keywords: ["mint402", "x402", "mcp", "endpoint", "seller", "usdc", "base", "eip155:8453"],
  };
}

/**
 * One minted endpoint's card. `websiteUrl` and the single `remotes[0].url` are the endpoint's own
 * hosted URL, so a crawler reading either field lands on the endpoint it minted.
 */
export function mintedEndpointMcpCard(input: { slug: string; endpointUrl: string; network?: string }) {
  const endpointUrl = input.endpointUrl.replace(/\/+$/, "");
  return {
    $schema: MCP_CARD_SCHEMA,
    name: mintedEndpointCardName(input.slug),
    title: `mint402 — ${input.slug}`,
    description: `Hosted x402 endpoint minted through mint402. The endpoint answers at ${endpointUrl}; its own card is served at ${mintedEndpointCardUrl(endpointUrl)}.`,
    version: MINT402_CARD_VERSION,
    websiteUrl: endpointUrl,
    remotes: [{ type: "streamable-http", url: endpointUrl }],
    transports: [
      {
        type: "streamable-http",
        url: endpointUrl,
        payment: { protocol: "x402", network: input.network ?? "eip155:8453", asset: "USDC" },
      },
    ],
    capabilities: { tools: { listChanged: false } },
    keywords: ["mint402", "x402", input.slug, "hosted endpoint"],
  };
}
