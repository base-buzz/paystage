"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Refresh the board every 15 seconds (#553).
 *
 * `router.refresh()` re-runs the server component and swaps the rendered rows, so the numbers are always
 * server-derived; nothing here recomputes a count in the browser. With JavaScript off the page is still complete and
 * correct — it is simply as fresh as the last request, which is why the "as of" stamp is the server's measurement
 * time and not a client clock.
 */
export function BoardRefresh({ asOf, seconds = 15 }: { asOf: string; seconds?: number }) {
  const router = useRouter();

  useEffect(() => {
    const timer = window.setInterval(() => router.refresh(), seconds * 1000);
    return () => window.clearInterval(timer);
  }, [router, seconds]);

  return (
    <span className="board-asof">
      <span className="board-dot" aria-hidden="true" />
      measured {asOf}
      <span className="board-asof-sep">·</span>
      <span className="board-asof-note">refreshes every {seconds}s</span>
    </span>
  );
}
