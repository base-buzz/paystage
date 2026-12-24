"use client";

import { useEffect, useRef, useState } from "react";

import { CLAIM_KEY_LABEL, CLAIM_PAGE_PATH, isAppKeyShaped } from "@/lib/developer-program";
import {
  CLAIM_MESSAGE_KEY,
  CLAIM_MESSAGE_READY,
  CLAIM_MESSAGE_RESULT,
  claimDeveloperKey,
  isAllowedClaimHandoffOrigin,
  shortAddress,
} from "@/lib/create-key";
import { signInWithWallet } from "@/lib/siwe/client";

/**
 * The console half of the cross-origin claim handoff (#1632).
 *
 * vouchguard.app is its own Worker, so its `+ Create Key` dialog cannot open the console's SIWE
 * session on paystage.xyz. It opens this page in a popup and passes the key it already holds
 * through `postMessage` (the key never travels in a URL). This page runs the same
 * `signInWithWallet` + `POST /api/developers/apps/:id/claim` flow as the console properties, and
 * posts only the result (address or error) back. The key stays in this page's memory and is not
 * rendered in full; the opener already shows it once.
 *
 * **On a phone (#1738):** `signInWithWallet` is the same call here as on every other surface. With no
 * injected wallet it runs Reown AppKit's One-Click Auth, so an iPhone Chrome user who came from
 * vouchguard.app signs in through their wallet app instead of being told no wallet exists.
 */

type Handoff =
  | { status: "waiting" }
  | { status: "ready"; id: string; key: string; keyPrefix: string }
  | { status: "claiming"; id: string; key: string; keyPrefix: string }
  | { status: "claimed"; address: string }
  | { status: "error"; message: string; id: string; key: string; keyPrefix: string };

const ID_RE = /^[0-9a-f]{24}$/;

/**
 * `allowLocal` is resolved on the server and passed in (#1632 follow-up): a client component must not read
 * `process.env` — @opennextjs/cloudflare copies the Worker's request-time env onto process.env for the server,
 * so a client-side read can disagree with the build and fail `scripts/check-client-env.mjs`.
 */
export function ClaimKeyPanel({ allowLocal = false }: { allowLocal?: boolean }) {
  const [handoff, setHandoff] = useState<Handoff>({ status: "waiting" });
  const openerOrigin = useRef<string | null>(null);
  const opener = useRef<Window | null>(null);
  const local = allowLocal;

  useEffect(() => {
    if (typeof window === "undefined") return;
    opener.current = window.opener;
    if (!opener.current) return;

    const params = new URLSearchParams(window.location.search);
    const requested = params.get("origin") ?? "";
    const referrer = (() => {
      try {
        return document.referrer ? new URL(document.referrer).origin : "";
      } catch {
        return "";
      }
    })();
    const candidate = requested || referrer;
    if (candidate && isAllowedClaimHandoffOrigin(candidate, local)) {
      openerOrigin.current = candidate;
      opener.current.postMessage({ type: CLAIM_MESSAGE_READY }, candidate);
    } else {
      // Still announce to the known origins; a browser that drops the referrer still completes.
      for (const origin of ["https://vouchguard.app", "https://www.vouchguard.app"]) {
        opener.current.postMessage({ type: CLAIM_MESSAGE_READY }, origin);
        if (!openerOrigin.current) openerOrigin.current = origin;
      }
    }

    const onMessage = (event: MessageEvent) => {
      if (!isAllowedClaimHandoffOrigin(event.origin, local)) return;
      const data = event.data as { type?: unknown; id?: unknown; key?: unknown } | null;
      if (!data || data.type !== CLAIM_MESSAGE_KEY) return;
      const id = typeof data.id === "string" ? data.id : "";
      const key = typeof data.key === "string" ? data.key : "";
      if (!ID_RE.test(id) || !isAppKeyShaped(key)) return;
      openerOrigin.current = event.origin;
      opener.current = event.source as Window | null;
      setHandoff({ status: "ready", id, key, keyPrefix: key.slice(0, 12) });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [local]);

  function reply(message: Record<string, unknown>) {
    if (opener.current && openerOrigin.current) {
      opener.current.postMessage(message, openerOrigin.current);
    }
  }

  async function claim() {
    if (handoff.status !== "ready") return;
    const { id, key, keyPrefix } = handoff;
    setHandoff({ status: "claiming", id, key, keyPrefix });
    try {
      const signed = await signInWithWallet("Claim this PayStage API key for the wallet that signs.");
      const result = await claimDeveloperKey(id, key);
      if (result.ok) {
        setHandoff({ status: "claimed", address: result.address });
        reply({ type: CLAIM_MESSAGE_RESULT, ok: true, address: result.address });
      } else {
        setHandoff({ status: "error", message: result.error, id, key, keyPrefix });
        reply({ type: CLAIM_MESSAGE_RESULT, ok: false, error: result.error });
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Sign in with Ethereum did not complete, so the key was not claimed.";
      setHandoff({ status: "error", message, id, key, keyPrefix });
      reply({ type: CLAIM_MESSAGE_RESULT, ok: false, error: message });
    }
  }

  return (
    <div className="dev-card" data-claim-handoff>
      <h2>Claim this key with Ethereum</h2>
      {handoff.status === "waiting" ? (
        <p>
          Wait for the key from the Create Key dialog on vouchguard.app. If this window was opened by hand, close it and
          use the <code>+ Create Key</code> button in that site&apos;s top-right.
        </p>
      ) : null}
      {handoff.status === "ready" || handoff.status === "claiming" ? (
        <>
          <p>
            Key <code className="dev-mono">{handoff.keyPrefix}…</code> is ready to claim. Sign one message with the
            wallet that should own it; the signature is the claim and nothing moves on-chain.
          </p>
          <div className="dev-actions">
            <button
              type="button"
              className="dev-btn dev-btn-primary"
              onClick={claim}
              disabled={handoff.status === "claiming"}
            >
              {handoff.status === "claiming" ? "Waiting for your wallet…" : CLAIM_KEY_LABEL}
            </button>
          </div>
        </>
      ) : null}
      {handoff.status === "claimed" ? (
        <>
          <p role="status" data-claim-result="claimed">
            Claimed by <code className="dev-mono">{shortAddress(handoff.address)}</code>. The key account now has this
            wallet as its owner. You can close this window.
          </p>
          <div className="dev-actions">
            <button type="button" className="dev-btn" onClick={() => window.close()}>
              Close window
            </button>
          </div>
        </>
      ) : null}
      {handoff.status === "error" ? (
        <>
          <p className="dev-error" role="alert">
            {handoff.message}
          </p>
          <div className="dev-actions">
            {opener.current ? (
              <button
                type="button"
                className="dev-btn"
                onClick={() =>
                  setHandoff({
                    status: "ready",
                    id: handoff.id,
                    key: handoff.key,
                    keyPrefix: handoff.keyPrefix,
                  })
                }
              >
                Try again
              </button>
            ) : null}
            <button type="button" className="dev-btn" onClick={() => window.close()}>
              Close window
            </button>
          </div>
        </>
      ) : null}
      <p className="dev-note">
        This page is the claim step for a property on another origin. The key is held in memory only and is never put in
        a URL, a cookie or browser storage.{" "}
        <a href={CLAIM_PAGE_PATH}>Reload the claim page</a>
      </p>
    </div>
  );
}
