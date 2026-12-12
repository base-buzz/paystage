/**
 * The browser half of a landing event (#407, #991).
 *
 * One POST to our own `/api/pageview` with a small JSON body. `sendBeacon` is preferred so a navigation cannot cancel
 * the request; `fetch({ keepalive })` is the fallback. No cookie, no identifier and no request header is involved —
 * `referrer`/`destination`, when present, are property labels the page passes in, not the browser's `Referer`.
 *
 * The function never throws and never returns anything: a tracking failure must not affect the page.
 */
export interface DeclaredPageview {
  path: string;
  /** Declared property the page is on (#991), e.g. `paystage.xyz`. */
  referrer?: string;
  /** Declared property an outbound click leads to (#991), e.g. `402board.com`. */
  destination?: string;
}

export function sendPageview(input: DeclaredPageview): void {
  if (typeof window === "undefined") return;

  const body = JSON.stringify(input);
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
}
