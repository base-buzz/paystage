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
 *
 * #1738: the button is one path on every device. `signInWithWallet` uses an injected wallet when there is one and
 * Reown AppKit's One-Click Auth when there is not, which is the only wallet iPhone Chrome can offer.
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
    <main style={{ maxWidth: 520, margin: "12vh auto", padding: 24, fontFamily: "system-ui, sans-serif", color: "var(--text, #e6e8ee)" }}>
      <h1 style={{ fontSize: 20, marginBottom: 8, color: "var(--text, #e6e8ee)" }}>Operator sign-in</h1>
      <p style={{ color: "var(--muted, #8b90a0)", marginBottom: 12, lineHeight: 1.5 }}>
        This host serves the operator dashboard only. Connect the wallet on the operator allowlist and sign the message.
      </p>
      <p style={{ color: "var(--muted, #8b90a0)", marginBottom: 20, lineHeight: 1.5, fontSize: 14 }}>
        On a phone without a wallet extension (iPhone Chrome has none), the same button opens your wallet app through
        WalletConnect and asks for the signature there.
      </p>
      <button
        onClick={signIn}
        disabled={busy}
        style={{
          padding: "10px 16px",
          fontSize: 15,
          cursor: busy ? "progress" : "pointer",
          marginLeft: 0,
          color: "#07080b",
          background: "var(--text, #e6e8ee)",
          border: "1px solid var(--border, #232733)",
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
