"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Wallet } from "lucide-react";

import { WalletSignInError, signInWithWallet } from "@paystage/siwe/client";
import { Button } from "@/components/ui/button";

/**
 * The second door (#1256): pass holders can sign with a wallet instead of waiting for a link.
 *
 * Every outcome is a named state, not a spinner that stops:
 *   - **idle** — one button, and one sentence about what the wallet is asked to do (sign a message, never a transaction);
 *   - **pending** — the wallet popup is open;
 *   - **no-pass** — the address signed correctly and holds no pass. That is an explicit empty state with the email link
 *     as the next step, not a red failure, because nothing went wrong with the signature;
 *   - **error** — anything else, with the server's own sentence.
 *
 * **The button is the same on every device (#1738).** `signInWithWallet` prefers an injected wallet and falls back to
 * Reown AppKit's One-Click Auth when there is none, which is the only path iPhone Chrome has (no extensions, so no
 * `window.ethereum`). Nothing here branches on the device: the shared client decides, and this component only renders
 * the outcome.
 */
export function WalletSignIn() {
  const router = useRouter();
  const outcomeRef = useRef<HTMLDivElement | null>(null);
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<
    { kind: "idle" } | { kind: "error"; message: string } | { kind: "no-pass"; message: string }
  >({ kind: "idle" });

  // On a 390×844 screen the outcome lands below the button. Bring it into view, or the click looks like a no-op.
  useEffect(() => {
    if (outcome.kind === "idle") return;
    outcomeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [outcome.kind]);

  async function onSignIn() {
    if (pending) return;
    setPending(true);
    setOutcome({ kind: "idle" });
    try {
      await signInWithWallet("Sign in to your VouchGuard passes.");
      router.replace("/dashboard");
      router.refresh();
    } catch (error) {
      if (error instanceof WalletSignInError && error.code === "no-pass") {
        setOutcome({ kind: "no-pass", message: error.message });
      } else {
        setOutcome({
          kind: "error",
          message: error instanceof Error ? error.message : "The wallet could not sign you in. Nothing was changed.",
        });
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-3" ref={outcomeRef}>
      <Button type="button" variant="outline" onClick={onSignIn} disabled={pending} className="w-full">
        <Wallet aria-hidden="true" />
        {pending ? "Waiting for your wallet…" : "Sign in with a wallet"}
      </Button>
      <p className="text-xs leading-relaxed text-muted">
        One signature proves the address. No transaction, no token approval, nothing spent. On a phone without a wallet
        app installed in the browser, this opens your wallet app instead.
      </p>

      {outcome.kind === "no-pass" ? (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md border border-gold/50 bg-gold/10 px-3 py-3 text-sm leading-relaxed text-ink"
        >
          <p className="font-semibold">No pass on this wallet</p>
          <p className="mt-1 text-xs leading-relaxed text-ink/70">{outcome.message}</p>
        </div>
      ) : null}

      {outcome.kind === "error" ? (
        <p role="alert" className="rounded-md border border-red/30 bg-red/5 px-3 py-2 text-sm text-ink">
          {outcome.message}
        </p>
      ) : null}
    </div>
  );
}
