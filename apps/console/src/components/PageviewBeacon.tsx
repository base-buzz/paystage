"use client";

import { useEffect } from "react";
import { sendPageview } from "@/lib/pageview-send";

/**
 * The one page-view beacon (#407).
 *
 * Fires **once per page load** — a module-level flag guards against React's development double-effect and a
 * bfcache restore — with `navigator.sendBeacon` so a navigation cannot cancel it, and `fetch({ keepalive })`
 * when the beacon API is unavailable. It sends only the pathname (never the query string), and no cookie, IP or
 * identifier is involved.
 *
 * `referrer` and `destination` (#991) are **property labels the page declares**, not request headers: `referrer` is
 * the property this page is on, and `destination` is left unset because a page view is not a click. Neither is read
 * from the browser's `Referer`.
 *
 * It does nothing when:
 * - `prefers-reduced-data: reduce` is set — the visitor has asked for fewer requests, and a page view is a
 *   request that is not needed to read the page;
 * - `enabled` is false — the server resolves this from `process.env.NODE_ENV === "test"` and passes it as a prop, so
 *   the client never reads the environment (a client-side `process.env` read is the React #418 bug this repo has a
 *   check for, `check-client-env.mjs`). A row written from a test run would corrupt the seven-day share this
 *   exists to measure.
 *
 * It has no UI and renders nothing. If it fails, the page is unaffected.
 */
let fired = false;

export function PageviewBeacon({
  enabled = true,
  referrer,
  destination,
}: {
  enabled?: boolean;
  /** Declared property this page is on (#991), e.g. `paystage.xyz`. */
  referrer?: string;
  /** Declared property an outbound click would lead to (#991). A page view normally omits it. */
  destination?: string;
}) {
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

    sendPageview({ path: window.location.pathname, referrer, destination });
  }, [enabled, referrer, destination]);

  return null;
}
