"use client";

/**
 * The sign-in modal over the dashboard (operator, 2026-12-12).
 *
 * The root page is the dashboard; a signed-out visitor sees its frame and this dialog, not a bare door. The dialog is `aria-modal`, traps
 * nothing (there is nowhere else to go), closes on Escape so it behaves like a dialog rather than a wall, and carries the one line a person
 * needs: the wallet has to be on the operator allowlist.
 *
 * It does not fetch. The page decides what to render behind it, and signed out there is nothing to fetch — a blurred real chart would still be
 * a chart behind glass.
 */
import { useEffect, useRef, useState } from "react";

export function SignInModal() {
  const [open, setOpen] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="admin-button"
        style={{ position: "fixed", right: 24, bottom: 24, zIndex: 40 }}
      >
        Sign in
      </button>
    );
  }

  return (
    <div
      role="presentation"
      style={{
        position: "fixed", inset: 0, zIndex: 50, display: "grid", placeItems: "center",
        background: "color-mix(in srgb, var(--bg) 72%, transparent)", backdropFilter: "blur(2px)", padding: 24,
      }}
      onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="signin-title"
        tabIndex={-1}
        className="admin-card admin-card-pad"
        style={{ maxWidth: 420, width: "100%" }}
      >
        <h2 id="signin-title" className="admin-title" style={{ marginTop: 0 }}>
          Operator sign-in
        </h2>
        <p className="admin-lead" style={{ marginTop: 0 }}>
          The dashboard shows live operator data. Sign in with the wallet on the allowlist — the session lasts seven days on this host.
        </p>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <a className="admin-button" href="/signin" style={{ textDecoration: "none" }}>
            Connect wallet and sign in
          </a>
          <button type="button" onClick={() => setOpen(false)} className="admin-meta" style={{ background: "none", border: 0, cursor: "pointer" }}>
            Not now — show me the layout
          </button>
        </div>
      </div>
    </div>
  );
}
