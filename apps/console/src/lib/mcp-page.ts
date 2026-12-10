/**
 * The one place `/mcp` gets its facts.
 *
 * `mcp-page.generated.json` is written by `scripts/gen-mcp-page.mjs` from
 * `packages/mcp/package.json` and `TOOL_NAMES` in `packages/mcp/src/tools.ts`.
 * `scripts/check-mcp-page.mjs` re-derives both and fails when the page or this
 * artefact describes a version, transport or tool list the package does not have.
 *
 * No version, package name or tool name is typed in this file or in the page.
 */
import generated from "./mcp-page.generated.json";

export type McpPageData = {
  package: string;
  version: string;
  transport: string;
  installCommand: string;
  bin: string;
  nodeEngine: string | null;
  toolCount: number;
  tools: string[];
};

export const MCP_PAGE: McpPageData = generated;
