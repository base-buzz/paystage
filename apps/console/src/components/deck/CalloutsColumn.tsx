"use client";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { CALLOUT_SAMPLES, type CalloutSample } from "./mocks";

const CONTROLS: DeckControlId[] = ["filters", "split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "for-you", label: "For you" },
  { id: "most-recent", label: "Most recent" },
  { id: "best", label: "Best" },
];

function ActionIcon({ kind }: { kind: "heart" | "comment" | "share" }) {
  const common = {
    width: 14,
    height: 14,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "heart") {
    return (
      <svg {...common}>
        <path d="M8 13.2S2.6 10 2.6 6.2A2.7 2.7 0 0 1 8 5a2.7 2.7 0 0 1 5.4 1.2C13.4 10 8 13.2 8 13.2z" />
      </svg>
    );
  }
  if (kind === "comment") {
    return (
      <svg {...common}>
        <path d="M13.2 8A5.2 5.2 0 1 1 8 2.8 5.2 5.2 0 0 1 13.2 8z" />
        <path d="M4.4 11.6 2.8 13.2l.4-2.4" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M2.8 8.4 12.4 3.4 10 13.2 7.4 9.4z" />
      <path d="M7.4 9.4 12.4 3.4" />
    </svg>
  );
}

function CalloutCard({ callout }: { callout: CalloutSample }) {
  return (
    <article className="deck-callout" data-mock="true" data-row-id={callout.rowId}>
      <span className="deck-avatar" style={{ backgroundColor: "#60A5FA" }} aria-hidden="true">
        {callout.handle.slice(0, 2).toUpperCase()}
      </span>
      <div className="deck-callout-main">
        <div className="deck-callout-head">
          <span className="deck-callout-handle">{callout.handle}</span>
          <span className="deck-callout-age">· {callout.age}</span>
        </div>
        <p className="deck-callout-body">{callout.body}</p>
        <div className="deck-position" data-window="7d">
          <span className="deck-position-cell">
            <span className="deck-position-label">State</span>
            <span className="deck-position-value">{callout.state}</span>
          </span>
          <span className="deck-position-cell">
            <span className="deck-position-label">Row</span>
            <span className="deck-position-value deck-position-id">{callout.rowId}</span>
          </span>
          <span className="deck-position-cell deck-position-age">
            <span className="deck-position-label">Age</span>
            <span className="deck-position-value">{callout.ageValue}</span>
          </span>
        </div>
        <div className="deck-callout-foot">
          <span className="deck-callout-actions">
            <span className="deck-callout-action">
              <ActionIcon kind="heart" /> {callout.points}
            </span>
            <span className="deck-callout-action">
              <ActionIcon kind="comment" /> {callout.elapsed}
            </span>
            <span className="deck-callout-action">
              <ActionIcon kind="share" /> {callout.txCount}
            </span>
          </span>
          <span className="deck-callout-meta">n 5 · 7d</span>
        </div>
      </div>
    </article>
  );
}

/**
 * Column 2 — CALLOUTS (450px).
 *
 * The card keeps the reference's anatomy: 36px avatar, handle and age, a 9-line-clamped body, a three-column position
 * chip and a footer of engagement glyphs. Our content is the workstream and the row it belongs to — no invented people.
 * The empty state is ours; the reference has no equivalent.
 */
export function CalloutsColumn() {
  return (
    <DeckColumn
      id="callouts"
      title="Callouts"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="for-you"
      aside={
        <>
          <span className="deck-count-chip" data-window="7d" data-mock="true">
            n {CALLOUT_SAMPLES.length}
          </span>
          <span className="deck-asof" data-mock="true">as of sample · 20:31 NZDT</span>
        </>
      }
    >
      {CALLOUT_SAMPLES.length === 0 ? (
        <p className="deck-empty">no callouts yet — the board is quiet</p>
      ) : (
        <div className="deck-callout-list" aria-label="Callouts (sample)">
          {CALLOUT_SAMPLES.map((callout) => (
            <CalloutCard key={`${callout.handle}-${callout.rowId}`} callout={callout} />
          ))}
        </div>
      )}
    </DeckColumn>
  );
}
