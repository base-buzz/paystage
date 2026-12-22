/**
 * Stub for mppx's optional `@modelcontextprotocol/sdk/types.js` dynamic import.
 *
 * `mppx/x402/hono` pulls in the mppx server module, which contains a dynamic import of the
 * optional MCP SDK peer for its MCP transport. This Worker only serves HTTP, so the branch is
 * never taken; the alias in wrangler.toml keeps the Workers bundler from failing to resolve an
 * uninstalled optional peer. The shape matches the `McpError` mppx constructs if it ever is.
 */
export class McpError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "McpError";
    this.code = code;
    this.data = data;
  }
}
