/**
 * The MCP server card an MCP-native crawler looks for first.
 *
 * Three URLs, one server:
 *
 * - `/.well-known/mcp/server-card.json` is the static card a registry scanner reads without a
 *   session (Smithery's documented fallback). It restates `serverInfo` and names every tool.
 * - `/.well-known/mcp/v<version>.json` serves the card at a URL that names the version it describes.
 *   Its bytes never change for a given version, so it is sent with a one-year immutable cache.
 * - `/.well-known/mcp.json` — the URL every existing listing points at — permanently redirects (308)
 *   to the current versioned URL, with a one-year cache so old clients cost one request a year.
 *
 * The version is imported from `packages/mcp/package.json` at build time (the Worker has no filesystem),
 * never typed here. A bump of that file changes the versioned path and the body together; the test in
 * `tests/well-known-mcp-version.test.ts` proves a temp copy with a different version produces a
 * different redirect target.
 *
 * We already publish `/.well-known/paystage.json`, which is ours alone: useful to a reader, invisible to a
 * crawler that only knows the convention. This is the standard shape, and it describes the same server, so
 * there is one source of truth below rather than two files to keep in step.
 */
import { Hono } from "hono";
import { TOOL_NAMES } from "@paystage/mcp/tools";
import mcpPackage from "../../../../packages/mcp/package.json";
import { SERVICE_NAME, SERVICE_VERSION } from "../service-info.js";

/** The npm package the card describes; read from the package itself, not restated. */
export const MCP_PACKAGE_NAME = mcpPackage.name;

/** The version of that package, read at build time. */
export const MCP_VERSION = mcpPackage.version;

/** The path old clients and listings already use. */
export const MCP_UNVERSIONED_PATH = "/.well-known/mcp.json";

/** A versioned URL's bytes never change, so it can be cached for a year. */
export const MCP_VERSIONED_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** A redirect target only changes when we release, so the redirect itself can be cached for a year too. */
export const MCP_REDIRECT_CACHE_CONTROL = "public, max-age=31536000";

/** Smithery's scanner reads this path instead of probing `/mcp` when a scan cannot complete. */
export const MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json";

/** The card changes only when we deploy, so an hour of shared caching is safe and keeps scanners cheap. */
export const MCP_SERVER_CARD_CACHE_CONTROL = "public, max-age=3600";

/** The versioned path for a given version. Exported so a bump is provable without editing a literal. */
export function mcpVersionedPath(version: string): string {
  return `/.well-known/mcp/v${version}.json`;
}

/** The current versioned URL. */
export const MCP_VERSIONED_PATH = mcpVersionedPath(MCP_VERSION);

/**
 * The card itself. Every field the old unversioned response carried is preserved; only the version
 * fields change, because they are now derived from the package instead of typed.
 */
export function mcpManifest(version: string) {
  return {
    // SEP-1649 server card: transport, endpoint, and what the server can do.
    $schema: "https://static.modelcontextprotocol.io/schemas/mcp-server-card.schema.json",
    name: "io.github.base-buzz/x402-payment-safety",
    title: "PayStage — x402 payment safety",
    description:
      `x402 payment safety: stop your agent paying a drainer before the wallet signs. ${TOOL_NAMES.length} MCP tools return pay / review / do_not_pay with the rule that fired — policy evaluation, outstanding authorisations, velocity checks, OFAC sanctions screening and signed receipts. Read-only: holds no keys, never signs.`,
    version,
    websiteUrl: "https://paystage.xyz",
    repository: { url: "https://github.com/base-buzz/paystage", source: "github" },
    transports: [
      {
        type: "streamable-http",
        url: "https://api.paystage.xyz/mcp",
        // Paid tools exist alongside free ones; a crawler that only reads this file still needs to know.
        payment: { protocol: "x402", network: "eip155:8453", asset: "USDC" },
      },
      {
        type: "stdio",
        package: { registryType: "npm", identifier: MCP_PACKAGE_NAME, version },
      },
    ],
    capabilities: { tools: { listChanged: false } },
    // The words an agent searches with, in the file a crawler reads.
    keywords: ["x402", "payment safety", "spend limits", "drainer", "guard", "usdc", "base", "eip155:8453"],
    documentation: "https://paystage.xyz/llms.txt",
    limits: "https://github.com/base-buzz/paystage/blob/main/LIMITS.md",
  };
}

/**
 * The static card a registry scanner reads without connecting.
 *
 * Smithery (and anything else that follows the same convention) fetches this file instead of
 * running `initialize` + `tools/list` against `/mcp`. A card that lists fewer tools than the
 * endpoint serves understates the product, so the list is `TOOL_NAMES` — the very array
 * `registerAllTools` registers from, not a hand-typed copy. `apps/hosted/tests/server-card.test.ts`
 * and `scripts/check-server-card-live.mjs` assert the card and `/mcp` agree by name.
 */
export function mcpServerCard() {
  return {
    version: "1.0",
    serverInfo: {
      name: SERVICE_NAME,
      title: "PayStage — x402 payment safety",
      version: SERVICE_VERSION,
    },
    transport: {
      type: "streamable-http",
      url: "https://api.paystage.xyz/mcp",
    },
    capabilities: { tools: { listChanged: false } },
    authentication: { required: false, schemes: [] },
    tools: TOOL_NAMES.map((name) => ({ name })),
  };
}

/**
 * Build the three routes. `version` defaults to the package version; tests pass a bumped copy to prove
 * the redirect target follows the package rather than a typed literal.
 */
export function createWellKnownMcpRoutes(options: { version?: string } = {}): Hono {
  const version = options.version ?? MCP_VERSION;
  const versionedPath = mcpVersionedPath(version);
  const routes = new Hono();

  routes.get(MCP_SERVER_CARD_PATH, (c) =>
    c.json(mcpServerCard(), 200, {
      "cache-control": MCP_SERVER_CARD_CACHE_CONTROL,
      "access-control-allow-origin": "*",
    }),
  );

  routes.get(versionedPath, (c) =>
    c.json(mcpManifest(version), 200, {
      "cache-control": MCP_VERSIONED_CACHE_CONTROL,
      // Discovery files are read cross-origin by agent frameworks.
      "access-control-allow-origin": "*",
    }),
  );

  routes.get(MCP_UNVERSIONED_PATH, (c) =>
    c.body(null, 308, {
      location: versionedPath,
      "cache-control": MCP_REDIRECT_CACHE_CONTROL,
      "access-control-allow-origin": "*",
    }),
  );

  return routes;
}

export const wellKnownMcpRoutes = createWellKnownMcpRoutes();
