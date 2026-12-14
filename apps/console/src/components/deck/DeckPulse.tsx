"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The deck's live poll. It does three things and nothing else:
 *
 *  1. re-reads `/arena/tape` every five seconds (the endpoint answers from the board's one-minute cache);
 *  2. rewrites the as-of stamps on success;
 *  3. when the settlement count actually changed, flashes the changed figure with `value-flash-up/down`
 *     (900ms) and the terminal cell with `terminal-cell-flash-gain/loss` (600ms), and shows `toast-life`
 *     for 4s in / 300ms out.
 *
 * Nothing is applied when the value did not change. In reduced-motion mode the poll still updates the
 * clock and numbers but applies no animation classes; the stylesheet also disables every animation.
 */
const POLL_MS = 5_000;

export function DeckPulse() {
  const lastCount = useRef<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [toastKey, setToastKey] = useState(0);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let toastTimer: number | undefined;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const tick = async () => {
      try {
        const res = await fetch("/arena/tape", { cache: "no-store", headers: { accept: "application/json" } });
        if (res.ok) {
          const body = (await res.json()) as { at?: number; settlements?: number | null };
          if (stopped) return;
          const clocks = Array.from(document.querySelectorAll<HTMLElement>("[data-arena-asof]"));
          if (typeof body.at === "number") {
            const stamp = new Date(body.at).toISOString();
            for (const cell of clocks) {
              if (cell.closest(".deck-footer")) continue;
              cell.dataset.asofIso = stamp;
            }
          }
          if (typeof body.settlements === "number") {
            const previous = lastCount.current;
            const changed = previous !== null && previous !== body.settlements;
            if (changed) {
              const up = body.settlements > (previous ?? 0);
              if (!reduced) {
                for (const figure of Array.from(document.querySelectorAll<HTMLElement>("[data-live-figure]"))) {
                  figure.classList.remove("deck-value-flash-up", "deck-value-flash-down");
                  void figure.offsetWidth;
                  figure.classList.add(up ? "deck-value-flash-up" : "deck-value-flash-down");
                  window.setTimeout(
                    () => figure.classList.remove("deck-value-flash-up", "deck-value-flash-down"),
                    900,
                  );
                }
                for (const cell of Array.from(document.querySelectorAll<HTMLElement>("[data-terminal-cell]"))) {
                  cell.classList.remove("deck-terminal-cell-flash-gain", "deck-terminal-cell-flash-loss");
                  void cell.offsetWidth;
                  cell.classList.add(up ? "deck-terminal-cell-flash-gain" : "deck-terminal-cell-flash-loss");
                  window.setTimeout(
                    () => cell.classList.remove("deck-terminal-cell-flash-gain", "deck-terminal-cell-flash-loss"),
                    600,
                  );
                }
              }
              setToastKey((key) => key + 1);
              setToast(`settlements now ${body.settlements} · window 7d`);
              if (toastTimer) window.clearTimeout(toastTimer);
              toastTimer = window.setTimeout(() => setToast(null), 4_300);
            }
            lastCount.current = body.settlements;
          }
        }
      } catch {
        /* a failed poll leaves the last rendered values in place; no invented value is shown */
      }
      if (!stopped) timer = window.setTimeout(tick, POLL_MS);
    };

    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      if (toastTimer) window.clearTimeout(toastTimer);
    };
  }, []);

  if (!toast) return null;
  return (
    <div className="deck-toast" role="status" key={toastKey} data-arena-toast>
      {toast}
    </div>
  );
}
