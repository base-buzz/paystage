"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";

import { fragmentErrorMessage, parseAuthFragment } from "@/lib/fragment-auth";

/**
 * The implicit-flow magic link lands here.
 *
 * Supabase's default mailer returns the session in the URL fragment —
 * `/signin?error=missing-token#access_token=…&refresh_token=…&type=magiclink` — and a fragment never reaches the server,
 * so the `?token_hash=` callback can only answer `missing-token`. This component reads the fragment exactly once on
 * mount, **removes it from the address bar before any network call**, posts the access token to
 * `/api/auth/from-fragment`, and navigates on success.
 *
 * It also owns the error notice, because it is the only component that knows whether the `missing-token` the server
 * rendered a moment earlier is real: with a token fragment it is not, and a red "Could not sign in" must not flash over
 * a working sign-in. With no fragment the server's sentence is shown unchanged.
 *
 * The token lives in this effect's local variables only: not in React state, not in storage, not in a cookie it writes,
 * not in a rendered string, and not in a `console.*` call.
 */
export function FragmentSignIn({ errorMessage = null }: { errorMessage?: string | null }) {
  const started = useRef(false);
  const [status, setStatus] = useState<{ kind: "idle" | "working" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const parsed = parseAuthFragment(window.location.hash);
    if (parsed.kind === "none") {
      if (errorMessage) setStatus({ kind: "error", message: errorMessage });
      return;
    }

    // Strip the fragment first: whatever happens next, the token must not sit in the address bar or in history.
    // For tokens the stale `?error=missing-token` the callback produced is dropped too — it is not a real error.
    const cleaned =
      parsed.kind === "tokens"
        ? window.location.pathname || "/signin"
        : `${window.location.pathname || "/signin"}?error=${encodeURIComponent(parsed.reason)}`;
    window.history.replaceState(null, "", cleaned);

    if (parsed.kind === "error") {
      setStatus({ kind: "error", message: fragmentErrorMessage(parsed.reason) });
      return;
    }

    setStatus({ kind: "working", message: "Signing you in from the link…" });
    const body = JSON.stringify({ access_token: parsed.accessToken, refresh_token: parsed.refreshToken });
    void (async () => {
      try {
        const response = await fetch("/api/auth/from-fragment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          cache: "no-store",
        });
        const result = (await response.json().catch(() => null)) as { message?: unknown } | null;
        if (!response.ok) {
          const message =
            typeof result?.message === "string" ? result.message : "That link could not be used. Request a new one.";
          setStatus({ kind: "error", message });
          return;
        }
        // The cookie is set; a full navigation is what makes the server render the dashboard as signed in.
        window.history.replaceState(null, "", "/dashboard?welcome=1");
        window.location.replace("/dashboard?welcome=1");
      } catch {
        setStatus({ kind: "error", message: "The sign-in request could not be sent. Check the connection and try again." });
      }
    })();
  }, [errorMessage]);

  if (status.kind === "idle") return null;
  const failed = status.kind === "error";
  return (
    <p
      role={failed ? "alert" : "status"}
      aria-live="polite"
      className={
        failed
          ? "flex items-start gap-2 rounded-md border border-red/30 bg-red/5 px-3 py-2 text-sm leading-relaxed text-ink"
          : "flex items-start gap-2 rounded-md border border-active/30 bg-active/5 px-3 py-2 text-sm leading-relaxed text-ink"
      }
    >
      {failed ? (
        <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <Loader2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
      )}
      <span>{status.message}</span>
    </p>
  );
}
