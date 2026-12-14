"use client";

import { useState } from "react";

import { DeckColumn, type DeckTab } from "./DeckColumn";
import { DECK_WINDOW, type DeckTotals } from "@/lib/deck";

/**
 * Column 2 — Callouts.
 *
 * The live callout feed (`loop.items` / `loop.events`) has no read path on this Worker yet, so this column
 * renders sample cards under the mock policy: the column chrome is real, the cards are marked
 * `data-mock="true"` with an id listed in `apps/console/src/app/arena/MOCKS.md`, and the header says `sample`.
 * The replacement row is #1166 (expose loop.items over the loop API).
 */
interface SampleCallout {
  id: string;
  handle: string;
  initials: string;
  tint: string;
  age: string;
  minutes: number;
  body: string;
  rowId: string;
  points: string;
  txLinks: number;
}

export const SAMPLE_CALLOUTS: readonly SampleCallout[] = [
  {
    id: "callouts-card-1",
    handle: "research",
    initials: "RS",
    tint: "#60A5FA",
    age: "2h",
    minutes: 120,
    body: "Sample callout — this region is mocked until the workstream feed is wired. The real body will be a row's ask or work note from loop.items.",
    rowId: "#1151",
    points: "unknown",
    txLinks: 0,
  },
  {
    id: "callouts-card-2",
    handle: "lane/1151",
    initials: "L1",
    tint: "#FB923C",
    age: "5h",
    minutes: 300,
    body: "Sample callout — a second card shows the nine-line clamp and the position chip before a live item exists. Not a claim about a person or a payout.",
    rowId: "#998",
    points: "unknown",
    txLinks: 0,
  },
  {
    id: "callouts-card-3",
    handle: "ops",
    initials: "OP",
    tint: "#F472B6",
    age: "1d",
    minutes: 1440,
    body: "Sample callout — the board is quiet until a real callout arrives. Nothing here is a live work item; it is listed in MOCKS.md.",
    rowId: "#1166",
    points: "unknown",
    txLinks: 0,
  },
];

function HeartIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M8 13.2S2.5 10 2.5 5.8A2.8 2.8 0 0 1 8 4.4a2.8 2.8 0 0 1 5.5 1.4C13.5 10 8 13.2 8 13.2Z" />
    </svg>
  );
}

function CommentIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M3 3.5h10v7H7l-3 2.2V10.5H3v-7Z" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
      <path d="M6 3.5H3.5v9H12V10M9 3.5h3.5V7M12.5 3.5 7 9" />
    </svg>
  );
}

export function CalloutsColumn({ totals }: { totals: DeckTotals }) {
  const [tab, setTab] = useState<"for-you" | "recent" | "best">("for-you");
  const cards =
    tab === "recent"
      ? [...SAMPLE_CALLOUTS].sort((a, b) => a.minutes - b.minutes)
      : tab === "best"
        ? [...SAMPLE_CALLOUTS].reverse()
        : SAMPLE_CALLOUTS;

  const tabs: DeckTab[] = [
    { id: "for-you", label: "For you", selected: tab === "for-you", onSelect: () => setTab("for-you") },
    { id: "recent", label: "Most recent", selected: tab === "recent", onSelect: () => setTab("recent") },
    { id: "best", label: "Best", selected: tab === "best", onSelect: () => setTab("best") },
  ];

  return (
    <DeckColumn
      id="callouts"
      kind="callouts"
      ariaLabel="Callouts column"
      title="Callouts"
      sample
      mockId="callouts-column"
      tabs={tabs}
      freshness={totals.stale ? "stale" : "fresh"}
      asOf={totals.asOf}
      asOfIso={totals.asOfIso}
      windowValue={DECK_WINDOW}
      n={SAMPLE_CALLOUTS.length}
      footer={<span>sample data · replacement row #1166 · see MOCKS.md</span>}
    >
      <div key={tab}>
        {cards.map((callout) => (
          <article
            className="deck-callout"
            key={callout.id}
            data-mock="true"
            data-mock-id={callout.id}
          >
            <span
              className="deck-avatar"
              style={{ backgroundColor: callout.tint }}
              aria-hidden="true"
            >
              <span className="deck-avatar-text">{callout.initials}</span>
            </span>
            <div className="deck-callout-content">
              <div className="deck-callout-meta">
                <span className="deck-callout-handle">{callout.handle}</span>
                <span className="deck-callout-time">· {callout.age}</span>
              </div>
              <p className="deck-callout-body">{callout.body}</p>
              <button type="button" className="deck-callout-more">
                Show more updates
              </button>
              <div className="deck-position-chip">
                <div className="deck-position-cell">
                  <span className="deck-position-label">State</span>
                  <span className="deck-position-value">{callout.rowId}</span>
                </div>
                <div className="deck-position-cell deck-position-cell--right">
                  <span className="deck-position-label">Age</span>
                  <span className="deck-position-value">{callout.age}</span>
                </div>
              </div>
              <div className="deck-callout-foot">
                <span title="sample count">
                  <HeartIcon /> 0
                </span>
                <span title="sample count">
                  <CommentIcon /> 0
                </span>
                <span title="sample count">
                  <ShareIcon /> {callout.txLinks} tx links
                </span>
                <span>elapsed {callout.age}</span>
                <span>points {callout.points}</span>
              </div>
            </div>
          </article>
        ))}
      </div>
    </DeckColumn>
  );
}
