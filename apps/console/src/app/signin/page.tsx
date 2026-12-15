"use client";

/**
 * The admin dashboard's own sign-in page.
 *
 * `admin.paystage.xyz` is a dedicated host: it serves the dashboard and this door, and nothing else from `paystage.xyz` (middleware 404s
 * every other path). The console's `/console` page is part of the public app, so pointing the admin host's refusal at it was a connection
 * between the two hosts that should not exist (2026-12-10, operator: "dedicated admin dashboard only, no connection to paystage other
 * than the apex").
 *
 * One button: connect the wallet, sign the server's nonce, and the cookie is set on `.paystage.xyz` so both hosts share the session.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithWallet } from "@/lib/siwe/client";

const STATEMENT = "Sign in to the operator dashboard.";

export default function SignInPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    setBusy(true);
    setError(null);
    try {
      await signInWithWallet(STATEMENT);
      router.replace("/sift/prospects");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 520, margin: "12vh auto", padding: 24, fontFamily: "system-ui, sans-serif", color: "var(--text)" }}>
      <h1 style={{ fontSize: 20, marginBottom: 8, color: "var(--text)" }}>Operator sign-in</h1>
      <p style={{ color: "var(--muted)", marginBottom: 20, lineHeight: 1.5 }}>
        This host serves the operator dashboard only. Connect the wallet on the operator allowlist and sign the message.
      </p>
      <button
        onClick={signIn}
        disabled={busy}
        style={{
          padding: "10px 16px",
          fontSize: 15,
          cursor: busy ? "progress" : "pointer",
          color: "var(--text)",
          background: "var(--panel-2)",
          border: "1px solid var(--border)",
          borderRadius: 6,
        }}
      >
        {busy ? "Waiting for the wallet…" : "Connect wallet and sign in"}
      </button>
      {error && (
        <p role="alert" style={{ marginTop: 16, color: "#a00", whiteSpace: "pre-wrap" }}>
          {error}
        </p>
      )}
    </main>
  );
}
