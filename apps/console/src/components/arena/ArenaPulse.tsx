"use client";

import { useEffect } from "react";

import { nzClock } from "@/lib/arena-time";

/**
 * The live half of the arena — and the only thing on the page that runs on a timer.
 *
 * It does two jobs, both honest about what changed:
 *
 *  1. **It re-reads the tape** from `/arena/tape` every five seconds. The endpoint answers from the board's own
 *     one-minute cache, so a thousand viewers are not a thousand settlement queries (#643).
 *  2. **It moves the panel clocks** when a read succeeds, and **flashes the settlements figure only when the count
 *     actually changed**. A clock is a read time, not a value: it updates in place and never flashes. This is the
 *     correction to the old pulse, which animated every as-of stamp every five seconds — the exact "loop that animates
 *     regardless" the deck spec warns about.
 */
const POLL_MS = 5_000;
const FLASH_MS = 900;

interface TapePulse {
  ok?: boolean;
  settlements?: number | null;
}

export function ArenaPulse() {
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let flashTimer: number | undefined;
    // Seed the diff from the server-rendered figure, so the first poll compares against what the reader already sees.
    const seed = document.querySelector<HTMLElement>("[data-arena-tape-count]");
    let lastCount = seed ? Number.parseInt(seed.textContent ?? "", 10) : Number.NaN;

    const tick = async () => {
      let payload: TapePulse | null = null;
      try {
        const response = await fetch("/arena/tape", { cache: "no-store", headers: { accept: "application/json" } });
        if (!response.ok) throw new Error("tape unavailable");
        const data = (await response.json()) as TapePulse;
        if (data.ok === true) payload = data;
      } catch {
        payload = null;
      }
      if (stopped) return;

      if (payload) {
        const clock = nzClock(Date.now());
        for (const cell of document.querySelectorAll<HTMLElement>("[data-arena-asof]")) cell.textContent = clock;

        // Re-query every tick: the tape lives in a tab body that remounts, and a cached node would go stale.
        const countCell = document.querySelector<HTMLElement>("[data-arena-tape-count]");
        if (countCell && typeof payload.settlements === "number") {
          const next = payload.settlements;
          if (Number.isFinite(lastCount) && next !== lastCount) {
            countCell.textContent = String(next);
            countCell.classList.remove("is-flash-up", "is-flash-down");
            // Reflow so the one-shot animation restarts even when two changes land close together.
            void countCell.offsetWidth;
            countCell.classList.add(next > lastCount ? "is-flash-up" : "is-flash-down");
            if (flashTimer) window.clearTimeout(flashTimer);
            flashTimer = window.setTimeout(() => {
              if (!stopped) countCell.classList.remove("is-flash-up", "is-flash-down");
            }, FLASH_MS);
          } else if (!Number.isFinite(lastCount)) {
            countCell.textContent = String(next);
          }
          lastCount = next;
        }
      }
      if (!stopped) timer = window.setTimeout(tick, POLL_MS);
    };

    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, []);

  return null;
}
