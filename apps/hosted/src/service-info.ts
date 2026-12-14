/**
 * The name and version the hosted MCP endpoint reports in `initialize`.
 *
 * One constant pair, because `/.well-known/mcp/server-card.json` restates the same `serverInfo`
 * from outside the session: a card that names a different version than `/mcp` answers with is a
 * discovery file that contradicts the server it advertises. The live check compares the two.
 */
export const SERVICE_NAME = "paystage";

/** Bumped when the hosted surface changes; the stdio package versions separately. */
export const SERVICE_VERSION = "2026.11.14";
