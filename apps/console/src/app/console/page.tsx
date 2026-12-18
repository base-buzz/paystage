import type { Metadata } from "next";

import "../landing.css";
import { McpConfigCopy } from "@/components/McpConfigCopy";
import { TryItConsole } from "@/components/TryItConsole";

/**
 * `/console` — the try-it surface, and only that.
 *
 * It used to stack eleven components from four jobs: a demo, the public trust panels, our own flight deck and the
 * wallet/device state. The page had its own `<header>` under the site header, which is why it read as a separate
 * application. The trust content moved to `/status`, the flight deck to the admin host, and the wallet panels to
 * `/wallet`; what remains is one scenario, one verdict, one copy-paste MCP config, and one call to action.
 */

export const metadata: Metadata = {
  title: "Console",
  description:
    "Run one payment check: an unknown payee against a policy, with the verdict and the rule that fired. No wallet, no key, nothing signed.",
};

export default function Page() {
  return (
    <main id="main" className="lp console-page">
      <div className="lp-wrap console-wrap">
        <p className="lp-eyebrow">Public console · one check</p>
        <h1 className="lp-h1 console-h1">Run one payment check. See the verdict.</h1>
        <p className="lp-lede console-lede">
          One payment an agent could plausibly be asked to sign, evaluated against a policy before anything is signed.
          The answer is <strong>pay</strong>, <strong>review</strong> or <strong>do_not_pay</strong>, with the rule
          that fired.
        </p>

        <TryItConsole />

        <section id="mcp-config" data-fold="below" aria-labelledby="mcp-heading" className="console-mcp">
          <h2 id="mcp-heading" className="console-mcp-title">
            Use it from your agent
          </h2>
          <p className="console-mcp-lede">
            Add the PayStage MCP server to any MCP client. It is read-only, holds no keys and cannot sign. The
            config below is the whole install.
          </p>
          <McpConfigCopy />
          <p className="console-try-note">
            Prefer a package? <code>npx -y -p @paystage/mcp paystage-mcp</code> runs the same server over stdio.
          </p>
        </section>

        <nav className="console-links" aria-label="More from PayStage">
          <a href="/status">Status and incidents</a>
          <a href="/try">Full try-it page</a>
          <a href="/verify">Verify a pass</a>
          <a href="/wallet">Wallet settings</a>
        </nav>
      </div>
    </main>
  );
}
