/**
 * The MCP server card an MCP-native crawler looks for first.
 *
 * Three card URLs plus the schema they point at, one server:
 *
 * - `/.well-known/mcp/server-card.json` is the static card a registry scanner reads without a
 *   session (Smithery's documented fallback). It restates `serverInfo`, `protocolVersion`,
 *   transport and authentication, and names every tool.
 * - `/.well-known/mcp/server-card.schema.json` is the JSON Schema that card's `$schema` names.
 * - `/.well-known/mcp/v<version>.json` serves the card at a URL that names the version it describes.
 *   Its bytes never change for a given version, so it is sent with a one-year immutable cache.
 * - `/.well-known/mcp.json` — the URL every existing listing points at — serves the same current card
 *   at 200. It used to answer a 308 to the versioned URL (#963), which cost every card read an extra
 *   request and left a client that does not follow redirects with no card at all (#1857). The versioned
 *   URL stays as the pinned address; the canonical one no longer redirects.
 *
 * The version is imported from `packages/mcp/package.json` at build time (the Worker has no filesystem),
 * never typed here. A bump of that file changes the versioned path and the body together; the test in
 * `tests/well-known-mcp-version.test.ts` proves a temp copy with a different version moves the pinned
 * path and that the canonical path returns the current card in one read.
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

/**
 * The canonical path's body moves when we release, so it gets an hour, not a year: the versioned URL is
 * the one that may be cached immutably.
 */
export const MCP_UNVERSIONED_CACHE_CONTROL = "public, max-age=3600";

/**
 * `/.well-known/mcp/server-card.json` — the static card a registry scanner reads without a session.
 *
 * **Fetched, quoted, dated (rule 28).** The path and the field set come from SEP-1649, *MCP Server
 * Cards: HTTP Server Discovery via .well-known* (`Draft`, closed), read 2026-12-14 at
 * https://github.com/modelcontextprotocol/modelcontextprotocol/issues/1649 .
 *
 * The endpoint section says:
 *
 *   > Servers using HTTP-based transports SHOULD provide their server card at:
 *   > `/.well-known/mcp/server-card.json`
 *   > This endpoint:
 *   > - MUST be accessible via HTTPS (HTTP MAY be supported for local/development use)
 *   > - MUST return `Content-Type: application/json`
 *   > - MUST include appropriate CORS headers (see below)
 *   > - SHOULD include appropriate caching headers (see below)
 *
 * The field list says: `$schema` (string, required), `version` (string, required),
 * `protocolVersion` (string, required), `serverInfo` (object, required — `name`, optional `title`,
 * `version`), `transport` (object, required — `type`, and `endpoint`, required for HTTP),
 * `capabilities` (object, required), `authentication` (object, optional — `required`, `schemes`),
 * and `tools` / `resources` / `prompts` (optional; a static array follows the matching MCP interface).
 * Its CORS example is `Access-Control-Allow-Origin: *`, `Access-Control-Allow-Methods: GET`,
 * `Access-Control-Allow-Headers: Content-Type`; its cache example is `public, max-age=3600`.
 *
 * SEP-1649 was superseded by SEP-2127 (*Final*), which moves cards to `<streamable-http-url>/server-card`
 * and deliberately omits primitives. The registry the backlog row targets — Smithery, whose documented
 * fallback is this exact path — reads the SEP-1649 shape with tools, so this route serves that shape.
 * The `tools` array is `TOOL_NAMES`, the array `registerAllTools` registers from, never a hand-typed copy.
 */
export const MCP_SERVER_CARD_PATH = "/.well-known/mcp/server-card.json";

/**
 * The schema URL SEP-1649 *names*. It returned **404** when fetched on 2026-12-14, so the card does
 * not point at it; the constant is kept so the spec-vs-published comparison is explicit in code.
 */
export const MCP_SERVER_CARD_SCHEMA = "https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json";

/**
 * SEP-1649 requires `$schema` to be "URL to the JSON schema definition for the MCP Server Card
 * format" but publishes no resolvable schema document (both the SEP-1649 URI and the
 * `mcp-server-card.schema.json` URI returned 404 on 2026-12-14). Rather than ship a dead pointer, the
 * route publishes the schema it validates against at this path, and `$schema` names it.
 *
 * The document is a plain JSON Schema (draft 2020-12), built once with the card, describing exactly
 * the fields below. `apps/hosted/tests/server-card.test.ts` fetches it from the running instance and
 * checks the card's required fields against it.
 */
export const MCP_SERVER_CARD_SCHEMA_PATH = "/.well-known/mcp/server-card.schema.json";

/** Absolute URL for `$schema`; the card is served from the API host. */
export const MCP_SERVER_CARD_SCHEMA_URL = `https://api.paystage.xyz${MCP_SERVER_CARD_SCHEMA_PATH}`;

/** The JSON Schema the card conforms to, mirroring SEP-1649's required field set. */
export const MCP_SERVER_CARD_SCHEMA_DOC = Object.freeze({
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: MCP_SERVER_CARD_SCHEMA_URL,
  title: "MCP Server Card (SEP-1649)",
  type: "object",
  required: ["$schema", "version", "protocolVersion", "serverInfo", "transport", "capabilities"],
  properties: {
    $schema: { type: "string" },
    version: { type: "string" },
    protocolVersion: { type: "string" },
    serverInfo: {
      type: "object",
      required: ["name", "version"],
      properties: {
        name: { type: "string", minLength: 1 },
        title: { type: "string" },
        version: { type: "string", minLength: 1 },
      },
    },
    description: { type: "string" },
    transport: {
      type: "object",
      required: ["type", "endpoint"],
      properties: {
        type: { type: "string", enum: ["streamable-http", "sse", "stdio"] },
        endpoint: { type: "string" },
      },
    },
    capabilities: { type: "object" },
    authentication: {
      type: "object",
      required: ["required", "schemes"],
      properties: {
        required: { type: "boolean" },
        schemes: { type: "array", items: { type: "string" } },
      },
    },
    documentationUrl: { type: "string" },
    tools: {
      type: "array",
      items: {
        type: "object",
        required: ["name"],
        properties: { name: { type: "string", minLength: 1 } },
      },
    },
  },
});

/** The card-document schema version, not the package version. SEP-1649 example: `"1.0"`. */
export const MCP_SERVER_CARD_VERSION = "1.0";

/**
 * The MCP protocol version this deployment negotiates. Verified against the live `initialize`
 * response on 2026-12-14 (`protocolVersion: "2025-06-18"`); the offline conformance test compares the
 * card with the server's own answer so a protocol bump cannot leave the card stale.
 */
export const MCP_PROTOCOL_VERSION = "2025-06-18";

/** The card changes only when we deploy, so an hour of shared caching is safe and keeps scanners cheap. */
export const MCP_SERVER_CARD_CACHE_CONTROL = "public, max-age=3600";

/** SEP-1649's CORS example, applied to every discovery response on this route. */
const DISCOVERY_CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET",
  "access-control-allow-headers": "Content-Type",
} as const;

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
    /**
     * #1260: the registry-shaped remote entry an MCP-native crawler reads. It names the same endpoint as the
     * streamable-http transport above, so the two fields cannot drift.
     */
    remotes: [{ type: "streamable-http", url: "https://api.paystage.xyz/mcp" }],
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
 * A scanner such as Smithery's fetches this file instead of running `initialize` + `tools/list`
 * against `/mcp`. A card that lists fewer tools than the endpoint serves understates the product, so
 * the list is `TOOL_NAMES` — the very array `registerAllTools` registers from, not a hand-typed copy.
 * `apps/hosted/tests/server-card.test.ts` and `scripts/check-server-card-live.mjs` assert the card's
 * `serverInfo`, `protocolVersion` and tool names against the endpoint's own answers.
 *
 * `authentication.required` is `false` because `/mcp` answers `tools/list` without a session; the
 * x402 payment is on the HTTP API, not on the read-only MCP tool surface. `schemes` is empty because
 * there is no scheme to advertise — an empty list is the fact, not a placeholder.
 */
export function mcpServerCard() {
  return {
    $schema: MCP_SERVER_CARD_SCHEMA_URL,
    version: MCP_SERVER_CARD_VERSION,
    protocolVersion: MCP_PROTOCOL_VERSION,
    serverInfo: {
      name: SERVICE_NAME,
      title: "PayStage — x402 payment safety",
      version: SERVICE_VERSION,
    },
    description:
      `x402 payment safety: stop your agent paying a drainer before the wallet signs. ${TOOL_NAMES.length} MCP tools return pay / review / do_not_pay with the rule that fired — policy evaluation, outstanding authorisations, velocity checks, OFAC sanctions screening and signed receipts. Read-only: holds no keys, never signs.`,
    // SEP-1649: `endpoint` is the transport path on the host serving the card (api.paystage.xyz).
    transport: {
      type: "streamable-http",
      endpoint: "/mcp",
    },
    // Mirrors the live `initialize` capabilities (all three listChanged flags are true) so the card
    // does not describe a smaller surface than the session would negotiate.
    capabilities: {
      tools: { listChanged: true },
      resources: { listChanged: true },
      prompts: { listChanged: true },
    },
    authentication: { required: false, schemes: [] },
    documentationUrl: "https://paystage.xyz/llms.txt",
    tools: TOOL_NAMES.map((name) => ({ name })),
  };
}

/**
 * The card is built once when the Worker module loads, then served from memory — the route is a
 * static JSON read, not a per-request fan-out to the MCP server or the filesystem. The only way it
 * changes is a new deploy, which is why an hour of shared caching is safe.
 */
export const MCP_SERVER_CARD = Object.freeze(mcpServerCard());

/**
 * Build the routes. `version` defaults to the package version; tests pass a bumped copy to prove the
 * versioned path follows the package rather than a typed literal.
 */
export function createWellKnownMcpRoutes(options: { version?: string } = {}): Hono {
  const version = options.version ?? MCP_VERSION;
  const versionedPath = mcpVersionedPath(version);
  const routes = new Hono();

  routes.get(MCP_SERVER_CARD_PATH, (c) =>
    c.json(MCP_SERVER_CARD, 200, {
      "cache-control": MCP_SERVER_CARD_CACHE_CONTROL,
      ...DISCOVERY_CORS,
    }),
  );

  routes.get(MCP_SERVER_CARD_SCHEMA_PATH, (c) =>
    c.json(MCP_SERVER_CARD_SCHEMA_DOC, 200, {
      "cache-control": MCP_SERVER_CARD_CACHE_CONTROL,
      ...DISCOVERY_CORS,
    }),
  );

  routes.get(versionedPath, (c) =>
    c.json(mcpManifest(version), 200, {
      "cache-control": MCP_VERSIONED_CACHE_CONTROL,
      // Discovery files are read cross-origin by agent frameworks.
      ...DISCOVERY_CORS,
    }),
  );

  /**
   * The canonical path answers the card itself. A redirect here was one extra request on every card
   * read (#1857: 251 api card reads meant 251 redirects), and a client that does not follow a 308 got
   * nothing. The body is the current version's card, exactly the one the pinned URL serves.
   */
  routes.get(MCP_UNVERSIONED_PATH, (c) =>
    c.json(mcpManifest(version), 200, {
      "cache-control": MCP_UNVERSIONED_CACHE_CONTROL,
      ...DISCOVERY_CORS,
    }),
  );

  return routes;
}

export const wellKnownMcpRoutes = createWellKnownMcpRoutes();
