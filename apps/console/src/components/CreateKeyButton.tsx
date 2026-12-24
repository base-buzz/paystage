"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";

import {
  CLAIM_KEY_LABEL,
  CREATE_KEY_LABEL,
  KEY_SHOWN_ONCE_NOTE,
  type DeveloperPropertyId,
} from "@/lib/developer-program";
import {
  claimDeveloperKey,
  createDeveloperKey,
  shortAddress,
  type CreatedDeveloperKey,
} from "@/lib/create-key";
import { signInWithWallet } from "@/lib/siwe/client";

/**
 * `+ Create Key` — the key CTA in every property's top nav (#1632).
 *
 * One click with no session: the click posts the current property to `/api/developers/apps`,
 * gets an anonymous key back once, and opens a dialog that lets the holder copy it. SIWE is the
 * optional secondary action ("Sign in with Ethereum to claim"): the wallet signs the existing
 * server nonce through the console's one SIWE client, then the key claims its account.
 *
 * The secret lives only in this component's React state. It is never written to localStorage,
 * sessionStorage, a cookie or the URL, and the state is cleared whenever the route changes or the
 * page is hidden, so a navigation (or a back/forward cache restore) cannot show the key again.
 */

type Variant = "site" | "board" | "deck" | "inline";

export interface CreateKeyButtonProps {
  property: DeveloperPropertyId;
  variant?: Variant;
}

type ClaimState =
  | { status: "idle" }
  | { status: "claiming" }
  | { status: "claimed"; address: string }
  | { status: "error"; message: string };

const IDLE_CLAIM: ClaimState = { status: "idle" };
const CLAIM_STATEMENT = "Claim this PayStage API key for the wallet that signs.";

export function CreateKeyButton({ property, variant = "site" }: CreateKeyButtonProps) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedDeveloperKey | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [claim, setClaim] = useState<ClaimState>(IDLE_CLAIM);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPathname = useRef(pathname);

  function clearKey() {
    setOpen(false);
    setCreated(null);
    setCreateError(null);
    setCopied(false);
    setClaim(IDLE_CLAIM);
  }

  function closeDialog() {
    clearKey();
  }

  // A Next.js layout persists across client-side navigation, so the header component is not
  // unmounted when the route changes. Drop the key as soon as the pathname moves.
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    clearKey();
  }, [pathname]);

  // A hard navigation or a back/forward cache restore must not bring the dialog back with it.
  useEffect(() => {
    const onPageHide = () => clearKey();
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) clearKey();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeDialog();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  async function createKey() {
    if (busy) return;
    setBusy(true);
    setCreateError(null);
    setClaim(IDLE_CLAIM);
    setCopied(false);
    try {
      const result = await createDeveloperKey(property);
      setCreated(result);
      setOpen(true);
    } catch (error) {
      setCreated(null);
      setCreateError(error instanceof Error ? error.message : String(error));
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard can be blocked in an iframe or insecure context. Select the key so the
      // browser's own copy shortcut still works, and say so instead of pretending it copied.
      try {
        const value = document.querySelector<HTMLElement>("[data-create-key-value]");
        if (value) {
          const range = document.createRange();
          range.selectNodeContents(value);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
      } catch {
        /* selection is best effort */
      }
      setCopied(false);
      setClaim({ status: "error", message: "The clipboard was blocked; the key is selected — copy it with Ctrl/Cmd+C." });
    }
  }

  async function claimKey() {
    if (!created || claim.status === "claiming") return;
    setClaim({ status: "claiming" });
    try {
      await signInWithWallet(CLAIM_STATEMENT);
      const result = await claimDeveloperKey(created.id, created.key);
      if (result.ok) {
        setClaim({ status: "claimed", address: result.address });
      } else {
        setClaim({ status: "error", message: result.error });
      }
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Sign in with Ethereum did not complete, so the key was not claimed. Nothing was signed on-chain.";
      setClaim({ status: "error", message });
    }
  }

  const buttonLabel = busy ? "Creating…" : CREATE_KEY_LABEL;

  return (
    <>
      <button
        type="button"
        className={`create-key-cta create-key-cta--${variant}`}
        data-create-key
        data-property={property}
        onClick={createKey}
        disabled={busy}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {buttonLabel}
      </button>

      {open && typeof document !== "undefined"
        ? createPortal(
        <div
          className="create-key-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <div
            className="create-key-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-key-title"
            data-create-key-dialog
            data-property={property}
          >
            <button type="button" className="create-key-close" onClick={closeDialog} aria-label="Close">
              ×
            </button>
            <p className="create-key-eyebrow">API key · {created?.property ?? property}</p>
            {created ? (
              <>
                <h2 id="create-key-title" className="create-key-title">
                  Your key is ready
                </h2>
                <p className="create-key-lede">No sign-in was needed. {KEY_SHOWN_ONCE_NOTE}</p>
                <div className="create-key-keyrow">
                  <code className="create-key-value" data-create-key-value>
                    {created.key}
                  </code>
                  <button type="button" className="create-key-copy" onClick={copyKey}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
                <p className="create-key-hint">
                  Send it as <code>Authorization: Bearer &lt;this key&gt;</code> on{" "}
                  <code>api.paystage.xyz</code>. The key is identity and allowance, not a payment bypass.
                </p>
                <div className="create-key-actions">
                  <button
                    type="button"
                    className="create-key-claim"
                    onClick={claimKey}
                    disabled={claim.status === "claiming" || claim.status === "claimed"}
                  >
                    {claim.status === "claiming" ? "Waiting for your wallet…" : CLAIM_KEY_LABEL}
                  </button>
                  <button type="button" className="create-key-done" onClick={closeDialog}>
                    Done
                  </button>
                </div>
                {claim.status === "claimed" ? (
                  <p className="create-key-ok" role="status">
                    Claimed by <code>{shortAddress(claim.address)}</code>. SIWE bound this wallet to the key account.
                  </p>
                ) : null}
                {claim.status === "error" ? (
                  <p className="create-key-error" role="alert">
                    {claim.message}
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <h2 id="create-key-title" className="create-key-title">
                  No key was created
                </h2>
                <p className="create-key-error" role="alert">
                  {createError ?? "The key request failed."}
                </p>
                <div className="create-key-actions">
                  <button type="button" className="create-key-done" onClick={closeDialog}>
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>,
            document.body,
          )
        : null}
    </>
  );
}
