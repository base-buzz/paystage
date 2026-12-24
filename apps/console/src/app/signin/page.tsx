"use client";

/**
 * The admin dashboard's own sign-in page.
 *
 * `admin.paystage.xyz` is a dedicated host: it serves the dashboard and this door, and nothing else from `paystage.xyz` (middleware 404s
 * every other path). The console's `/console` page is part of the public app, so pointing the admin host's refusal at it was a connection
 * between the two hosts that should not exist (2026-12-10, operator: "dedicated admin dashboard only, no connection to paystage other
 * than the apex").
 *
 * Four doors, one session (#1806): connect a wallet and sign the server's nonce (SIWE), or continue with Google, Apple or GitHub
 * (siwg / siwapple / siwgh). Every path writes the same `paystage_siwe_session` cookie sealed by the same key.
 *
 * #1738: the wallet button is one path on every device. `signInWithWallet` uses an injected wallet when there is one and
 * Reown AppKit's One-Click Auth when there is not, which is the only wallet iPhone Chrome can offer.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithWallet } from "@/lib/siwe/client";
import { messageForConsoleOauthError } from "@/lib/signin-messages";

const STATEMENT = "Sign in to the operator dashboard.";

const MUTED = "#b8bfd0";

const OAUTH_BUTTONS = [
  { provider: "google", label: "Sign in with Google" },
  { provider: "apple", label: "Sign in with Apple" },
  { provider: "github", label: "Sign in with GitHub" },
] as const;

function ProviderIcon({ provider }: { provider: (typeof OAUTH_BUTTONS)[number]["provider"] }) {
  if (provider === "google") {
    return (
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
        <path fill="#4285F4" d="M21.6 12.23c0-.71-.06-1.4-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.5h3.24c1.89-1.74 2.98-4.3 2.98-7.35z" />
        <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.42l-3.24-2.5c-.9.6-2.05.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.58A10 10 0 0 0 12 22z" />
        <path fill="#FBBC05" d="M6.41 13.92A6 6 0 0 1 6.1 12c0-.67.11-1.32.31-1.92V7.5H3.06A10 10 0 0 0 2 12c0 1.61.39 3.14 1.06 4.5l3.35-2.58z" />
        <path fill="#EA4335" d="M12 5.96c1.47 0 2.79.5 3.83 1.5l2.87-2.87C16.95 2.95 14.7 2 12 2A10 10 0 0 0 3.06 7.5l3.35 2.58C7.2 7.72 9.4 5.96 12 5.96z" />
      </svg>
    );
  }
  if (provider === "apple") {
    return (
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
        <path
          fill="currentColor"
          d="M16.7 12.9c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.7.8-3.4.8-.7 0-1.8-.8-3-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 6.9 1.2 9.2.8 1.1 1.7 2.3 2.9 2.3 1.2 0 1.6-.8 3.1-.8s1.8.8 3 .8 2-1.1 2.8-2.2c.9-1.3 1.3-2.5 1.3-2.6-.1 0-2.7-1-2.7-3.7zM14.4 5.8c.6-.8 1.1-1.9 1-3-.9 0-2 .6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2-.5 2.7-1.3z"
        />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
      <path
        fill="currentColor"
        d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.89-.01-1.75-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.89 1.57 2.34 1.12 2.91.86.09-.66.35-1.12.63-1.37-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.72 0 0 .84-.27 2.75 1.05A9.4 9.4 0 0 1 12 6.84c.85 0 1.7.12 2.5.34 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.46.1 2.72.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.28 10.28 0 0 0 22 12.26C22 6.58 17.52 2 12 2z"
      />
    </svg>
  );
}

export default function SignInPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // OAuth refusals come back as `/signin?error=<code>&provider=<name>`, fixed codes from lib/oauth.ts.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("error");
    if (!code) return;
    const provider = params.get("provider");
    const prefix = provider ? `${provider.charAt(0).toUpperCase()}${provider.slice(1)} sign-in failed. ` : "";
    setError(`${prefix}${messageForConsoleOauthError(code)}`);
  }, []);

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
    <main style={{ maxWidth: 520, margin: "clamp(24px, 6vh, 12vh) auto", padding: 24, fontFamily: "system-ui, sans-serif", color: "var(--text, #e6e8ee)", textWrap: "pretty" }}>
      <h1 style={{ fontSize: 20, marginBottom: 8, color: "var(--text, #e6e8ee)" }}>Operator sign-in</h1>
      <p style={{ color: MUTED, marginBottom: 12, lineHeight: 1.5 }}>
        This host serves the operator dashboard only. Sign in with a wallet on the operator allowlist, or continue with Google,
        Apple or GitHub.
      </p>
      <p style={{ color: MUTED, marginBottom: 20, lineHeight: 1.5, fontSize: 14 }}>
        On a phone without a wallet extension (iPhone Chrome has none), the wallet button opens your wallet app through
        WalletConnect and asks for the signature there.
      </p>
      <section aria-label="Social sign-in" style={{ marginBottom: 20 }}>
        <p style={{ margin: "0 0 12px", fontSize: 12, fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: MUTED }}>
          Continue with
        </p>
        <div style={{ display: "grid", gap: 10 }}>
          {OAUTH_BUTTONS.map(({ provider, label }) => (
            <a
              key={provider}
              href={`/api/auth/oauth/${provider}`}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                boxSizing: "border-box",
                padding: "10px 16px",
                fontSize: 15,
                lineHeight: 1.2,
                textAlign: "center",
                textDecoration: "none",
                color: "var(--text, #e6e8ee)",
                background: "var(--panel, #12141a)",
                border: "1px solid var(--border, #232733)",
                borderRadius: 6,
              }}
            >
              <ProviderIcon provider={provider} />
              {label}
            </a>
          ))}
        </div>
      </section>
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20 }}>
        <span style={{ height: 1, flex: 1, background: "var(--border, #232733)" }} />
        <span style={{ fontSize: 12, lineHeight: 1, color: MUTED }}>or</span>
        <span style={{ height: 1, flex: 1, background: "var(--border, #232733)" }} />
      </div>
      <button
        onClick={signIn}
        disabled={busy}
        style={{
          width: "100%",
          padding: "10px 16px",
          fontSize: 15,
          cursor: busy ? "progress" : "pointer",
          color: "#07080b",
          background: "var(--text, #e6e8ee)",
          border: "1px solid var(--border, #232733)",
          borderRadius: 6,
        }}
      >
        {busy ? "Waiting for the wallet…" : "Connect wallet and sign in"}
      </button>
      {error && (
        <p role="alert" style={{ marginTop: 16, color: "#ff8a8a", whiteSpace: "pre-wrap" }}>
          {error}
        </p>
      )}
    </main>
  );
}
