"use client";

import { useEffect, useState } from "react";

import { SettlementsFeedSection } from "@/components/SettlementsFeedSection";
import type { SettlementsFeed } from "@/lib/settlements-feed";

/**
 * The feed after paint (#board-cpu, 2026-12-03).
 *
 * The root used to render forty feed cards server-side on every request, which is part of why `402board.com/` exceeded the platform's CPU limit and
 * answered `1102`. The snapshot is already a file, so it becomes a **fetch** the browser makes once the page exists — the server ships the page, the
 * feed arrives a moment later, and a page that is slow to fill is a page rather than a failure.
 *
 * Three states, all honest: loading ("feed refreshing"), loaded, and failed (the section renders the snapshot's own `cold` shape with the reason).
 */

/**
 * The committed snapshot carries what the generator measured; the section wants the feed's own shape. The mapping is explicit and total: a missing
 * field becomes `null`/`0` rather than `undefined`, so the section can render a partial window without a type error and without inventing a number.
 */
function asFeed(raw: unknown): SettlementsFeed {
  const j = (raw ?? {}) as Record<string, unknown>;
  const generatedAt = typeof j.generatedAt === "string" ? j.generatedAt : "an unknown time";
  return {
    mode: "replay",
    label: "committed snapshot",
    reason: `served from the snapshot captured ${generatedAt}; the live walk runs on a schedule, not per request`,
    window: (j.window as SettlementsFeed["window"]) ?? null,
    cards: Array.isArray(j.cards) ? (j.cards as SettlementsFeed["cards"]) : [],
    totals:
      (j.totals as SettlementsFeed["totals"]) ?? { transfers: 0, cards: 0, usdc: 0, addresses: 0, buyers: 0 },
    replay: { generatedAt, window: (j.window as SettlementsFeed["window"]) ?? null, sources: null },
    partial: false,
    endpoint: null,
  } as SettlementsFeed;
}

export function SettlementsFeedLive({
  chunkBlocks,
  watchlistCount,
  methodHref,
  src = "/settlements-feed.json",
}: {
  chunkBlocks: number;
  watchlistCount: number;
  methodHref?: string;
  src?: string;
}) {
  const [feed, setFeed] = useState<SettlementsFeed | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(src, { cache: "force-cache" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((json: unknown) => {
        if (!cancelled) setFeed(asFeed(json));
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailed(error instanceof Error ? error.message : String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (feed) {
    return <SettlementsFeedSection feed={feed} chunkBlocks={chunkBlocks} watchlistCount={watchlistCount} methodHref={methodHref} />;
  }

  return (
    <section className="board-section board-feed" aria-labelledby="feed-heading" aria-busy={failed === null}>
      <div className="board-section-head">
        <h2 id="feed-heading">Last hour, from Base</h2>
        <span className="board-section-sub">
          {failed === null ? "feed refreshing" : `the feed did not load (${failed})`}
        </span>
      </div>
      <p className="board-section-note">
        The cards are a snapshot from the last committed window; they load after the page rather than holding it up.
      </p>
    </section>
  );
}
