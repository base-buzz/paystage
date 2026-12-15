"use client";

import { useState } from "react";

/** A copy-pasteable code block with a copy button, used for the resource curls. */
export function CopyBlock({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      setState("failed");
      setTimeout(() => setState("idle"), 2400);
    }
  }

  return (
    <div className="dev-code-wrap">
      <div className="dev-code-head">
        <span className="dev-code-label">{label}</span>
        <button
          type="button"
          className="dev-copy"
          onClick={copy}
          aria-label={state === "copied" ? "Copied" : `Copy ${label}`}
        >
          {state === "copied" ? "Copied" : state === "failed" ? "Select text" : "Copy"}
        </button>
      </div>
      <pre className="dev-code">
        <code>{text}</code>
      </pre>
    </div>
  );
}
