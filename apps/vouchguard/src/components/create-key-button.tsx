"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Button } from "@/components/ui/button";

/**
 * `+ Create Key` on vouchguard.app (#1632).
 *
 * One click, no session: the click calls this app's `/api/keys` proxy, which creates the key
 * through the console's #1631 account layer on `vouchguard.app`, and opens a dialog showing the
 * key once with a copy button. The optional "Sign in with Ethereum to claim" opens the console's
 * claim handoff page in a popup and sends the key over `postMessage` — the key is never put in a
 * URL, cookie or browser storage. It lives in this component's state only and is cleared on
 * navigation, pagehide and a back/forward cache restore.
 */

export const CREATE_KEY_LABEL = "+ Create Key";
export const CLAIM_KEY_LABEL = "Sign in with Ethereum to claim";
export const KEY_SHOWN_ONCE_NOTE =
  "Copy this key now. It is shown once and is not stored in your browser; only its SHA-256 hash is kept, so it cannot be shown again.";
export const CLAIM_MESSAGE_READY = "paystage-claim-ready";
export const CLAIM_MESSAGE_KEY = "paystage-claim-key";
export const CLAIM_MESSAGE_RESULT = "paystage-claim-result";

interface CreatedKey {
  id: string;
  key: string;
  property: string;
  key_prefix: string;
}

type ClaimState =
  | { status: "idle" }
  | { status: "claiming" }
  | { status: "claimed"; address: string }
  | { status: "error"; message: string };

const IDLE_CLAIM: ClaimState = { status: "idle" };

function errorSentence(code: string, status: number): string {
  switch (code) {
    case "not_configured":
      return "Key storage is not configured on this deployment, so no key was created.";
    case "key_service_unavailable":
      return "The key service could not be reached just now, so no key was created. Try again shortly.";
    case "store_unavailable":
      return "The key store could not be read just now, so no key was created. Try again shortly.";
    case "invalid_property":
      return "This property is not one of the six public properties, so no key was created.";
    default:
      return `The key request failed (HTTP ${status}), so no key was created.`;
  }
}

function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

function claimInPopup(id: string, key: string, consoleOrigin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    let origin: string;
    try {
      origin = new URL(consoleOrigin).origin;
    } catch {
      reject(new Error("The claim page address is not configured correctly, so the key was not claimed."));
      return;
    }
    const url = `${origin}/developers/claim?origin=${encodeURIComponent(window.location.origin)}`;
    const popup = window.open(url, "paystage-claim", "popup=yes,width=520,height=680");
    if (!popup) {
      reject(new Error("The wallet sign-in window was blocked by the browser. Allow pop-ups for this site and try again."));
      return;
    }
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The wallet sign-in window timed out. Nothing was claimed."));
    }, 5 * 60 * 1000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const data = event.data as { type?: unknown; ok?: unknown; address?: unknown; error?: unknown } | null;
      if (!data) return;
      if (data.type === CLAIM_MESSAGE_READY) {
        popup.postMessage({ type: CLAIM_MESSAGE_KEY, id, key }, origin);
      } else if (data.type === CLAIM_MESSAGE_RESULT) {
        cleanup();
        if (data.ok === true && typeof data.address === "string" && data.address) {
          resolve(data.address);
        } else {
          reject(new Error(typeof data.error === "string" ? data.error : "The claim did not complete; nothing was changed."));
        }
      }
    };
    window.addEventListener("message", onMessage);
  });
}

export interface CreateKeyButtonProps {
  property?: "vouchguard.app";
  consoleOrigin?: string;
}

export function CreateKeyButton({
  property = "vouchguard.app",
  consoleOrigin = "https://paystage.xyz",
}: CreateKeyButtonProps) {
  const pathname = usePathname();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedKey | null>(null);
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

  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    clearKey();
  }, [pathname]);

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
      if (event.key === "Escape") clearKey();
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
      const response = await fetch("/api/keys", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ property }),
      });
      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(errorSentence(typeof data.error === "string" ? data.error : "", response.status));
      }
      const app = (data.app ?? data.account ?? {}) as Record<string, unknown>;
      const key = typeof data.key === "string" ? data.key : "";
      const id = typeof app.id === "string" ? app.id : "";
      if (!key || !id) {
        throw new Error("The key response was incomplete, so no key is being shown. Nothing was stored in the browser.");
      }
      setCreated({
        id,
        key,
        property: typeof app.property === "string" ? app.property : property,
        key_prefix: typeof app.key_prefix === "string" ? app.key_prefix : key.slice(0, 12),
      });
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
      const address = await claimInPopup(created.id, created.key, consoleOrigin);
      setClaim({ status: "claimed", address });
    } catch (error) {
      setClaim({
        status: "error",
        message: error instanceof Error ? error.message : "The claim did not complete; nothing was changed.",
      });
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        className="h-9 shrink-0 px-3 text-xs sm:h-10 sm:px-4 sm:text-sm"
        data-create-key
        data-property={property}
        onClick={createKey}
        disabled={busy}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        {busy ? "Creating…" : CREATE_KEY_LABEL}
      </Button>

      {open && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-ink/60 p-3 sm:p-4"
              role="presentation"
              data-create-key-overlay
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) clearKey();
              }}
            >
              <div
                className="relative max-h-[calc(100vh-1.5rem)] w-full max-w-[560px] overflow-y-auto rounded-2xl border border-ink/10 bg-paper px-4 pb-6 pt-5 text-ink shadow-2xl sm:max-h-[calc(100vh-2rem)] sm:p-6"
                role="dialog"
                aria-modal="true"
                aria-labelledby="create-key-title"
                data-create-key-dialog
                data-property={property}
              >
                <button
                  type="button"
                  className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-lg leading-none text-muted hover:border-ink/15 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep"
                  onClick={clearKey}
                  aria-label="Close"
                >
                  ×
                </button>
                <p className="mb-1.5 mr-10 text-[11px] font-bold uppercase tracking-[0.1em] text-deep">
                  API key · {created?.property ?? property}
                </p>
                {created ? (
                  <>
                    <h2 id="create-key-title" className="text-[22px] font-bold leading-tight tracking-[-0.01em] text-ink">
                      Your key is ready
                    </h2>
                    <p className="mt-2.5 text-sm leading-relaxed text-ink/70">No sign-in was needed. {KEY_SHOWN_ONCE_NOTE}</p>
                    <div className="mt-4 flex min-w-0 flex-col gap-4">
                      <code
                        className="block min-w-0 flex-1 select-all break-all rounded-lg border border-ink/15 bg-ink/[0.03] p-2 font-mono text-[9px] leading-relaxed text-ink sm:p-3 sm:text-[12px]"
                        data-create-key-value
                      >
                        {created.key}
                      </code>
                      <button
                        type="button"
                        className="min-h-11 self-start rounded-lg border border-ink/20 bg-paper px-4 py-3 text-[13px] font-semibold text-ink hover:border-deep focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep"
                        onClick={copyKey}
                      >
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <p className="mt-2.5 break-words text-[12.5px] leading-[1.8] text-ink/70">
                      Send it as{" "}
                      <code className="break-all font-mono text-xs text-ink">
                        Authorization: Bearer &lt;this key&gt;
                      </code>{" "}
                      on <code className="font-mono text-xs text-ink">api.paystage.xyz</code>. The key is identity and
                      allowance, not a payment bypass.
                    </p>
                    <p className="mt-2.5 break-words text-[12.5px] leading-[1.8] text-ink/70">
                      This key is for <code className="font-mono text-xs text-ink">api.paystage.xyz</code> — it does not
                      create a pass. <Link className="underline" href="/signin" onClick={clearKey}>Sign in</Link> to issue a
                      VouchGuard pass.
                    </p>
                    <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
                      <button
                        type="button"
                        className="min-h-12 w-full rounded-lg border border-deep bg-transparent px-4 py-3 text-[13px] font-semibold text-ink hover:bg-deep/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep disabled:opacity-60 sm:w-auto"
                        onClick={claimKey}
                        disabled={claim.status === "claiming" || claim.status === "claimed"}
                      >
                        {claim.status === "claiming" ? "Waiting for your wallet…" : CLAIM_KEY_LABEL}
                      </button>
                      <button
                        type="button"
                        className="min-h-12 w-full rounded-lg border border-ink/15 bg-transparent px-4 py-3 text-[13px] font-semibold text-ink/75 hover:border-ink hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep sm:w-auto"
                        onClick={clearKey}
                      >
                        Done
                      </button>
                    </div>
                    {claim.status === "claimed" ? (
                      <p role="status" className="mt-3 text-[13px] leading-relaxed text-ink">
                        Claimed by <code className="break-all font-mono text-xs">{shortAddress(claim.address)}</code>. SIWE
                        bound this wallet to the key account.
                      </p>
                    ) : null}
                    {claim.status === "error" ? (
                      <p
                        role="alert"
                        className="mt-3 break-words rounded-lg border border-red/30 bg-red/5 px-3 py-2.5 text-[13px] leading-relaxed text-ink"
                      >
                        {claim.message}
                      </p>
                    ) : null}
                  </>
                ) : (
                  <>
                    <h2 id="create-key-title" className="text-[22px] font-bold leading-tight tracking-[-0.01em] text-ink">
                      No key was created
                    </h2>
                    <p
                      role="alert"
                      className="mt-3 break-words rounded-lg border border-red/30 bg-red/5 px-3 py-2.5 text-[13px] leading-relaxed text-ink"
                    >
                      {createError ?? "The key request failed."}
                    </p>
                    <div className="mt-4 flex">
                      <button
                        type="button"
                        className="min-h-11 rounded-lg border border-ink/15 px-4 py-2.5 text-[13px] font-semibold text-muted hover:border-ink hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-deep"
                        onClick={clearKey}
                      >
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
