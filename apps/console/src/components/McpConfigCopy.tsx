"use client";

import { useState } from "react";

/**
 * The one copy-paste artefact on the try-it page.
 *
 * A command a reader has to select by hand is a command most readers do not run. The JSON is the configuration an MCP
 * client actually accepts, with the copy button as the whole interaction.
 */
const CONFIG = `{
  "mcpServers": {
    "paystage": {
      "command": "npx",
      "args": ["-y", "-p", "@paystage/mcp", "paystage-mcp"]
    }
  }
}`;

export function McpConfigCopy() {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(CONFIG);
      setState("copied");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      // Clipboard access is denied in some browsers and insecure contexts. Selecting the text is the honest fallback.
      setState("failed");
      setTimeout(() => setState("idle"), 2400);
    }
  }

  return (
    <div className="mcp-config">
      <pre className="mcp-config-code">
        <code>{CONFIG}</code>
      </pre>
      <button type="button" className="mcp-config-copy" onClick={copy} aria-label="Copy MCP config">
        {state === "copied" ? "copied" : state === "failed" ? "select and copy" : "copy config"}
      </button>
    </div>
  );
}
