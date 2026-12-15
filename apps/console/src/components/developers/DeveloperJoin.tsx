"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithWallet } from "@/lib/siwe/client";

/**
 * The join screen's one action (#1171): connect the wallet, sign the server's nonce, and the
 * membership row is written server-side against the address. The address never comes from a form.
 */
export function DeveloperJoin() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [address, setAddress] = useState<string | null>(null);
  const [member, setMember] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A wallet that already joined goes straight to the resources list without a second signature.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/developers/membership", { credentials: "include", cache: "no-store" });
        if (cancelled) return;
        const data = await res.json();
        if (cancelled || !res.ok) return;
        if (data.address) setAddress(String(data.address));
        if (data.member === true) {
          setMember(true);
          router.replace("/developers/resources");
          router.refresh();
        }
      } catch {
        /* signed out is the normal case */
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  async function join() {
    setBusy(true);
    setError(null);
    try {
      const result = await signInWithWallet("Join the PayStage developer program with this wallet.");
      setAddress(result.address);

      const res = await fetch("/api/developers/membership", {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503 && data?.error === "not_configured") {
          throw new Error(
            "Membership storage is not configured on this deployment, so the join could not be saved.",
          );
        }
        throw new Error(typeof data?.error === "string" ? data.error : `membership HTTP ${res.status}`);
      }

      setMember(true);
      router.replace("/developers/resources");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (checking) {
    return (
      <div className="dev-card" role="status">
        <h2>Membership</h2>
        <p>Checking this wallet&apos;s membership…</p>
      </div>
    );
  }

  if (member && address) {
    return (
      <div className="dev-card">
        <h2>You are a member</h2>
        <p>
          Wallet <code className="dev-mono">{address}</code> is stored as a developer member. Continue to the
          resources list.
        </p>
        <div className="dev-actions">
          <a className="dev-btn dev-btn-primary" href="/developers/resources">
            Open resources
          </a>
          <a className="dev-btn" href="/developers/apps">
            Manage apps
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="dev-card">
      <h2>One signature, no form</h2>
      <p>
        Connect a wallet and sign one message. The server verifies it with the existing SIWE session, stores your
        wallet address as a developer member, and opens the resources list.
      </p>
      <p>
        There is no form to fill and no second account: the wallet address is the identity. Nothing is stored in
        the browser alone — membership lives in the database against the address.
      </p>
      <div className="dev-actions">
        <button type="button" className="dev-btn dev-btn-primary" onClick={join} disabled={busy}>
          {busy ? "Waiting for your wallet…" : "Connect wallet and join"}
        </button>
        {address && !busy ? (
          <span className="dev-note">
            Signed in as <code className="dev-mono">{address}</code>
          </span>
        ) : null}
      </div>
      {error ? (
        <p className="dev-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
