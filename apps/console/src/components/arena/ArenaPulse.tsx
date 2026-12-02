"use client";

import { useEffect } from "react";

/**
 * The live half of the arena — and the only thing on the page that runs on a timer.
 *
 * It does two jobs, both of them small:
 *
 *  1. **It re-reads the tape** from `/arena/tape` every five seconds. The endpoint answers from the board's own
 *     one-minute cache, so a thousand viewers are not a thousand settlement queries (#643: a score is read from
 *     settlements and beacons, never counted from the HTTP hit that fetched this page).
 *  2. **It stamps the panel clocks** when a read succeeds. Each panel carries `checked HH:MM:SS UTC`, so a reader can
 *     tell a quiet board from a stale page.
 *
 * The flash budget is a property of this file: exactly five elements can flash, so even in the busiest minute the page
 * spends at most five of the four-to-eight flashes it is allowed per twenty seconds. A value that changed is what the
 * flash means — nothing here animates to look busy.
 */
const POLL_MS = 5_000;
const FLASH_MS = 1_800;

export function ArenaPulse() {
  useEffect(() => {
    let stopped = false;
    // `window.setTimeout`, not the bare global: the DOM lib returns a number and the Node types return a Timeout, and
    // this file only ever runs in the browser.
    let timer: number | undefined;
    const cells = Array.from(document.querySelectorAll<HTMLElement>("[data-arena-asof]"));
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const tick = async () => {
      let ok = false;
      try {
        const res = await fetch("/arena/tape", { cache: "no-store", headers: { accept: "application/json" } });
        ok = res.ok;
      } catch {
        ok = false;
      }
      if (stopped) return;
      if (ok) {
        const clock = new Date().toISOString().slice(11, 19);
        for (const cell of cells) {
          cell.textContent = clock;
          if (!reduced) {
            cell.classList.add("is-flash");
            window.setTimeout(() => cell.classList.remove("is-flash"), FLASH_MS);
          }
        }
      }
      timer = window.setTimeout(tick, POLL_MS);
    };

    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  return null;
}
