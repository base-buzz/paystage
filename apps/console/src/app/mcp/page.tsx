import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import { MCP_PAGE } from "@/lib/mcp-page";

/**
 * `/mcp` — the human page for the MCP server (#959).
 *
 * There are two things called `/mcp` and they are not the same thing: this page on
 * the apex describes the package, and `api.paystage.xyz/mcp` is the JSON-RPC transport
 * endpoint. The confusion is the reason this page exists, so it says so on the page.
 *
 * Every fact below is rendered from `@/lib/mcp-page`, which is generated from
 * `packages/mcp/package.json` and the server's own `TOOL_NAMES`. A bump that does not
 * regenerate is red in `scripts/check-mcp-page.mjs`; the page itself never types a
 * version or a tool name.
 */
export function generateMetadata(): Metadata {
  return {
    title: "The PayStage MCP server",
    description: `${MCP_PAGE.package} ${MCP_PAGE.version} over ${MCP_PAGE.transport} — ${MCP_PAGE.tools.length} tools for x402 payment safety, agent spend policy and a payment firewall.`,
  };
}

export default function McpPage() {
  return (
    <main className="lp-wrap lp-prose">
      <h1>The PayStage MCP server</h1>
      <p className="lp-lead">
        {MCP_PAGE.package} <strong>{MCP_PAGE.version}</strong> over <code>{MCP_PAGE.transport}</code> —{" "}
        {MCP_PAGE.tools.length} tools that check a payment before an agent signs it, and limit what an agent can spend.
      </p>

      <h2>Install</h2>
      <p>
        Requires Node <code>{MCP_PAGE.nodeEngine}</code>, as the published package declares. The config runs the{" "}
        <code>{MCP_PAGE.bin}</code> binary:
      </p>
      <pre>
        <code>{MCP_PAGE.installCommand}</code>
      </pre>

      <h2>The {MCP_PAGE.tools.length} tools</h2>
      <p>Each one answers with the rule that decided, so a refusal is auditable.</p>
      <ul>
        {MCP_PAGE.tools.map((tool) => (
          <li key={tool}>
            <code>{tool}</code>
          </li>
        ))}
      </ul>

      <h2>This page is not the endpoint</h2>
      <p>
        This is the page that describes the package: <code>paystage.xyz/mcp</code>. The MCP transport endpoint is a
        different host — <code>api.paystage.xyz/mcp</code> — where an MCP client speaks JSON-RPC. Both are called{" "}
        <code>/mcp</code>; only the second one is a server to connect to.
      </p>
      <p>
        The machine-readable surfaces are <Link href="/llms.txt">/llms.txt</Link> and{" "}
        <Link href="/.well-known/paystage.json">/.well-known/paystage.json</Link>.
      </p>

      <p className="lp-prose-back">
        <Link href="/">← back to PayStage</Link> · <Link href="/pricing">pricing</Link> ·{" "}
        <Link href="/support">support</Link>
      </p>
    </main>
  );
}
