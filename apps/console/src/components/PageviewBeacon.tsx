"use client";

import { useEffect } from "react";

/**
 * The one page-view beacon (#407).
 *
 * Fires **once per page load** — a module-level flag guards against React's development double-effect and a
 * bfcache restore — with `navigator.sendBeacon` so a navigation cannot cancel it, and `fetch({ keepalive })`
 * when the beacon API is unavailable. It sends only the pathname (never the query string), and no cookie, IP or
 * identifier is involved.
 *
 * It does nothing when:
 * - `prefers-reduced-data: reduce` is set — the visitor has asked for fewer requests, and a page view is a
 *   request that is not needed to read the page;
 * - `enabled` is false — the server resolves this from `process.env.NODE_ENV === "test"` and passes it as a prop, so
 *   the client never reads the environment (a client-side `process.env` read is the React #418 bug this repo has a
 *   check for, `check-client-env.mjs`). A synthetic row from a test run would corrupt the seven-day share this
 *   exists to measure.
 *
 * It has no UI and renders nothing. If it fails, the page is unaffected.
 */
let fired = false;

export function PageviewBeacon({ enabled = true }: { enabled?: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    if (fired) return;
    fired = true;

    if (typeof window === "undefined") return;

    try {
      if (window.matchMedia?.("(prefers-reduced-data: reduce)")?.matches === true) return;
    } catch {
      // A browser without matchMedia is not a reason to skip the measurement; the guard is additive.
    }

    const body = JSON.stringify({ path: window.location.pathname });

    try {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon?.("/api/pageview", blob) === true) return;
    } catch {
      // Fall through to fetch.
    }

    try {
      void fetch("/api/pageview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Nothing to do; the page must not care.
    }
  }, []);

  return null;
}
