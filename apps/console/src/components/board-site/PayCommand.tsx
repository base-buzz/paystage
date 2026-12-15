"use client";

import { useState } from "react";

/**
 * A copyable command block on the 402board seller page (#1311).
 *
 * The command is the interaction — nobody retypes a curl or an @x402/fetch snippet by hand. Clipboard access can
 * be denied (older Safari, an insecure context), so a refusal says "select it" instead of pretending it copied.
 */
export function PayCommand({ command, label }: { command: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setState("copied");
      setTimeout(() => setState("idle"), 900);
    } catch {
      setState("failed");
      setTimeout(() => setState("idle"), 900);
    }
  }

  return (
    <div className="bs-copy">
      <div className="bs-copy-head">
        <span className="bs-copy-label">{label}</span>
        <button
          type="button"
          className="bs-copy-btn"
          onClick={copy}
          aria-label={state === "copied" ? "Copied" : `Copy ${label} to clipboard`}
        >
          {state === "copied" ? "copied" : state === "failed" ? "select it" : "copy"}
        </button>
      </div>
      <pre className="bs-copy-pre">
        <code>{command}</code>
      </pre>
    </div>
  );
}
