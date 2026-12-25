import type { Metadata } from "next";
import Link from "next/link";

import "../landing.css";
import manifest from "@/lib/mcp-manifest.generated.json";

/**
 * `/mcp-manifest` — the current MCP manifest, on the site, with every figure derived.
 *
 * It used to live at `/mcp`, which collided with the MCP endpoint convention: `paystage.xyz/mcp` answered 200 HTML,
 * so a discovery client that found the endpoint there got a page instead of JSON-RPC (#1857). The middleware now
 * sends `/mcp` on the PayStage hosts to `https://api.paystage.xyz/mcp`, and this page keeps its own address.
 *
 * The page is a rendering of `src/lib/mcp-manifest.generated.json`, which
 * `apps/console/scripts/emit-mcp-manifest.mjs` derives from `packages/mcp` (package name and
 * version, `TOOL_NAMES` / `CURATED_TOOL_NAMES`, and the canonical install config). Nothing on it
 * is typed: a release moves the package and the page moves with it, or CI stays red.
 *
 * `scripts/check-mcp-manifest-parity.mjs` then compares this manifest with the tarball npm
 * actually publishes, and fails with which side is behind when they disagree. It exists because the
 * site has twice published a tool count that was not the number the server registered.
 */
export const metadata: Metadata = {
  title: "The PayStage MCP server — the current manifest",
  description:
    "The MCP server PayStage publishes today: version, tool count, tool names and install command, derived from the package and checked against the tarball npm publishes.",
  alternates: { canonical: "https://paystage.xyz/mcp-manifest" },
};

export default function McpPage() {
  const { install } = manifest;
  const readOnlyCount = manifest.curatedTools.length;

  return (
    <main className="lp-wrap lp-prose">
      <p className="lp-eyebrow">MCP · SERVER · MANIFEST</p>
      <h1>The server, as it is published</h1>
      <p className="lp-lead">
        PayStage ships one MCP server, over stdio and as a hosted endpoint. This page shows the
        manifest the package actually declares — generated from <code>packages/mcp</code>, never
        typed — so a reader can see what they are installing before they install it.
      </p>

      <h2>The manifest</h2>
      <p>
        Every row below is read from the package at build time. The tool count is the length of the
        server&apos;s own <code>TOOL_NAMES</code> export; the version is{" "}
        <code>packages/mcp/package.json</code>. A separate CI check compares these figures with the
        tarball published to npm, and fails naming whichever side is behind.
      </p>
      <table>
        <tbody>
          <tr>
            <th>package</th>
            <td>
              <code data-mcp-package={manifest.name}>{manifest.name}</code>
            </td>
          </tr>
          <tr>
            <th>version</th>
            <td>
              <code data-mcp-version={manifest.version}>{manifest.version}</code>
            </td>
          </tr>
          <tr>
            <th>tools</th>
            <td>
              <strong data-mcp-tool-count={manifest.tools.length}>{manifest.tools.length}</strong> registered,{" "}
              <span data-mcp-curated-count={readOnlyCount}>{readOnlyCount}</span> also on the read-only curated
              surface
            </td>
          </tr>
          <tr>
            <th>stdio transport</th>
            <td>
              <code data-mcp-transport={install.transport}>{install.transport}</code> — the config below runs{" "}
              <code>{install.bin}</code>
            </td>
          </tr>
          <tr>
            <th>hosted endpoint</th>
            <td>
              <code data-mcp-hosted-url={manifest.hosted.url}>{manifest.hosted.url}</code>
            </td>
          </tr>
          <tr>
            <th>curated endpoint</th>
            <td>
              <code data-mcp-curated-url={manifest.hosted.curatedUrl}>{manifest.hosted.curatedUrl}</code> — the read-only payment
              tools only
            </td>
          </tr>
        </tbody>
      </table>

      <h2>The tools</h2>
      <p>
        The server registers these names. A name here that the server does not register, or a
        registered name missing from here, is the failure this page exists to make visible.
      </p>
      <table>
        <thead>
          <tr>
            <th>tool</th>
            <th>surface</th>
          </tr>
        </thead>
        <tbody>
          {manifest.tools.map((tool) => (
            <tr key={tool}>
              <td>
                <code data-mcp-tool={tool}>{tool}</code>
              </td>
              <td>{manifest.curatedTools.includes(tool) ? "full server + read-only curated surface" : "full server"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Install</h2>
      <p>
        One line, pinned to the version above. Bins published by <code>{install.package}</code>:{" "}
        {install.bins.map((bin, index) => (
          <span key={bin}>
            <code>{bin}</code>
            {index === install.bins.length - 1 ? "" : ", "}
          </span>
        ))}
        . The config runs <code>{install.bin}</code>.
      </p>
      <pre>
        <code data-mcp-install={install.npx}>{install.npx}</code>
      </pre>
      <p>The same thing as a client config:</p>
      <pre>
        <code data-mcp-client-config={JSON.stringify(install.clientConfig, null, 2)}>{JSON.stringify(install.clientConfig, null, 2)}</code>
      </pre>

      <h2>How the figures stay true</h2>
      <p>
        The page renders a generated manifest; the generator reads the registry out of{" "}
        <code>packages/mcp</code>; and <code>scripts/check-mcp-manifest-parity.mjs</code> reads the
        published tarball from npm and compares the version, the tool count and the tool names with
        this page. If the repo is ahead of npm, or npm is ahead of the repo, the check fails and says
        which one. If the registry cannot be reached it exits <code>2</code> (&ldquo;cannot
        check&rdquo;) rather than passing, because an offline run is not a match.
      </p>

      <p>
        <Link href="/llms.txt">llms.txt</Link> ·{" "}
        <a href="https://www.npmjs.com/package/@paystage/mcp">npm</a> ·{" "}
        <a href="https://github.com/base-buzz/paystage/tree/main/packages/mcp">source</a> ·{" "}
        <a href="/.well-known/mcp.json">server card</a>
      </p>
    </main>
  );
}
