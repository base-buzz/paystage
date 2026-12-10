"use client";

import { useState } from "react";

/**
 * A shortened on-chain address with a copy button (#961).
 *
 * The board's facilitator rows print an address a reader may want to paste into Basescan. Selecting a
 * shortened hex string by hand is fiddly, so the full address is one click away. The visible text stays
 * shortened because a 42-character address is noise in a table; the title and the copy value carry the
 * whole address.
 */
export function AddressCopy({ address }: { address: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const short = address.length > 18 ? `${address.slice(0, 8)}…${address.slice(-6)}` : address;

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setState("copied");
      setTimeout(() => setState("idle"), 1800);
    } catch {
      /* Clipboard access can be denied (insecure context, older Safari). Say so rather than pretend. */
      setState("failed");
      setTimeout(() => setState("idle"), 2400);
    }
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <code title={address} style={{ fontSize: 12 }}>
        {short}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={state === "copied" ? "Copied" : `Copy address ${address}`}
        style={{
          fontSize: 11,
          padding: "1px 6px",
          borderRadius: 4,
          border: "1px solid currentColor",
          background: "transparent",
          color: "inherit",
          cursor: "pointer",
          opacity: 0.7,
        }}
      >
        {state === "copied" ? "copied" : state === "failed" ? "select it" : "copy"}
      </button>
    </span>
  );
}
