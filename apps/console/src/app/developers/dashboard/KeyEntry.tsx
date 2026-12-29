"use client";

import { useState } from "react";

/**
 * The key door on the dashboard (#1633).
 *
 * A key-holder pastes `psk_…` and the page reloads with it. The key is a credential, so it is
 * sent in a POST body to `/api/developers/dashboard/enter`, which sets an httpOnly cookie for
 * this browser and never puts the key in a URL, a history entry or a log. The form shows the
 * prefix only after submitting, never the key itself.
 */
export const DASHBOARD_KEY_COOKIE = "paystage_dashboard_key";

export function KeyEntry({ signedInWallet }: { signedInWallet: string | null }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = key.trim();
    if (!/^psk_[0-9a-f]{48}$/.test(value)) {
      setError("A key looks like psk_ followed by 48 hex characters. Nothing was sent.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/developers/dashboard/enter", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: value }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        // A full navigation, not a client route change: the server must read the new cookie.
        window.location.reload();
        return;
      }
      setError(enterError(data.error));
      setKey("");
    } catch {
      setError("The request failed before it reached the server. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="dash-key-form" onSubmit={submit} data-key-door>
      <label className="dash-key-label" htmlFor="dashboard-key">
        Open your account with its key
      </label>
      <p className="dash-muted">
        {signedInWallet
          ? `Signed in as ${signedInWallet}, but this wallet has not claimed a key yet. Paste the key to read its account, or claim it from the apps screen.`
          : "Paste the key you were given. Only its hash is stored, so it cannot be recovered or shown again."}
      </p>
      <div className="dash-key-row">
        <input
          id="dashboard-key"
          className="input dash-key-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="psk_…"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          disabled={busy}
        />
        <button className="dev-btn dev-btn-primary" type="submit" disabled={busy}>
          {busy ? "Checking…" : "Open account"}
        </button>
      </div>
      {error ? (
        <p className="dev-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function enterError(code: string | undefined): string {
  switch (code) {
    case "invalid_api_key":
      return "That key is not an account key we hold. Check it and try again; nothing was opened.";
    case "revoked_api_key":
      return "That key has been revoked, so its account cannot be opened with it.";
    case "not_configured":
      return "Account storage is not configured on this deployment, so no key can be checked.";
    case "store_unavailable":
      return "The account store could not be read just now. Nothing was opened; try again.";
    default:
      return "The key was refused. Nothing was opened.";
  }
}
