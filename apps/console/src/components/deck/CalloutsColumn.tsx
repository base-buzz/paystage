"use client";

import { useState } from "react";

import type { LoopBoard, LoopTab, LoopTabRow } from "@/lib/arena-loop-contract";
import { formatDelta } from "@/lib/arena";
import { nzStamp } from "@/lib/arena-time";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckAvatar } from "./DeckAvatar";
import { Sparkline } from "./Sparkline";

const CONTROLS: DeckControlId[] = ["filters", "split-down", "split-right", "expand", "close", "kebab"];

/** The three tabs are queries (#1098), and their ids are the API's tab keys. */
const TABS: DeckTab[] = [
  { id: "new", label: "new" },
  { id: "one_condition_from_done", label: "one condition from done" },
  { id: "closed", label: "closed" },
];

function minutesLabel(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (60 * 24))}d`;
}

function tabFor(board: LoopBoard, id: string): LoopTab {
  if (id === "one_condition_from_done") return board.tabs.oneConditionFromDone;
  if (id === "closed") return board.tabs.closed;
  return board.tabs.new;
}

function CalloutCard({ row }: { row: LoopTabRow }) {
  const figure = row.figure;
  const delta =
    !figure.moved ? "no movement" : figure.deltaPct === null ? "new" : formatDelta(figure.deltaPct);
  return (
    <article className="deck-callout" data-row-id={`#${row.rowId}`} data-loop-state={row.state}>
      <DeckAvatar seed={`${row.repo ?? "loop"}-${row.rowId}`} shape="circle" tint="#60A5FA" />
      <div className="deck-callout-main">
        <div className="deck-callout-head">
          <span className="deck-callout-handle">
            {row.repo ?? "loop"} · #{row.rowId}
          </span>
          <span className="deck-callout-age">· {minutesLabel(row.ageMinutes)}</span>
        </div>
        <p className="deck-callout-body">{row.title}</p>
        <div className="deck-position" data-window="24h">
          <span className="deck-position-cell">
            <span className="deck-position-label">State</span>
            <span className="deck-position-value">{row.state}</span>
          </span>
          <span className="deck-position-cell">
            <span className="deck-position-label">Row</span>
            <span className="deck-position-value deck-position-id">#{row.rowId}</span>
          </span>
          <span className="deck-position-cell deck-position-age">
            <span className="deck-position-label">Age</span>
            <span className="deck-position-value">{minutesLabel(row.ageMinutes)}</span>
          </span>
        </div>
        <div className="deck-callout-foot">
          <span className="deck-callout-actions">
            <span className="deck-callout-action" data-figure="loop-events-24h" title="events in the last 24 hours">
              {figure.value} events · 24h
            </span>
            <span
              className={`deck-callout-action deck-figure--${figure.moved ? figure.direction : "flat"}`}
              data-figure="loop-change-24h"
              title={figure.moved ? "change against the previous 24 hours" : "no event in either 24h window"}
            >
              {delta}
            </span>
            <a
              className="deck-take"
              href={row.take.href}
              data-take-row={row.rowId}
              data-lane-preset={row.take.preset}
              title={row.take.command || `take #${row.rowId} with the ${row.take.preset} lane preset`}
            >
              take · {row.take.preset}
            </a>
          </span>
          <span className="deck-callout-meta">
            <Sparkline
              values={figure.sparkline}
              label={`row #${row.rowId} events`}
              moved={figure.moved}
              width={64}
              height={16}
            />
          </span>
        </div>
      </div>
    </article>
  );
}

export interface CalloutsColumnProps {
  board?: LoopBoard | null;
  reason?: string | null;
  now?: number;
}

/**
 * Column 2 — CALLOUTS (450px).
 *
 * The three tabs are the loop's own queries, not labels: `new` is a queued transition in the window, `closed` is a
 * transition to closed, and `one condition from done` is the queued rows whose flags satisfy exactly one of the
 * four predicates `loop.explain_ready()` applies. Each card carries the row's 24h event figure, its delta and its
 * stored line, plus the one action that moves it: `take`, with the row's own lane preset.
 */
export function CalloutsColumn({ board = null, reason = null, now = Date.now() }: CalloutsColumnProps) {
  const [view, setView] = useState("new");
  const tab = board ? tabFor(board, view) : null;
  const rows = tab?.rows ?? [];

  return (
    <DeckColumn
      id="callouts"
      title="Callouts"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="new"
      onTab={setView}
      sample={false}
      aside={
        <>
          <span className="deck-count-chip" data-window="24h">
            n {tab?.n ?? "unknown"}
          </span>
          <span className="deck-asof">as of {nzStamp(now)}</span>
        </>
      }
    >
      {!board ? (
        <p className="deck-empty" data-callouts-empty="unavailable">
          {reason ?? "the loop board is unavailable — no rows to show, not an empty queue"}
        </p>
      ) : !tab || !tab.available ? (
        <p className="deck-empty" data-callouts-empty="unavailable">
          {tab?.reason ?? board.readiness.reason ?? "this tab cannot be computed — loop.explain_ready did not answer"}
        </p>
      ) : rows.length === 0 ? (
        <>
          <p className="deck-empty" data-callouts-empty="empty">
            no row in this query
          </p>
          {tab.reason ? <p className="deck-note">{tab.reason}</p> : null}
        </>
      ) : (
        <>
          <div className="deck-callout-list" aria-label={`Callouts: ${TABS.find((t) => t.id === view)?.label ?? view}`}>
            {rows.map((row) => (
              <CalloutCard key={row.rowId} row={row} />
            ))}
          </div>
          {tab.reason ? <p className="deck-note">{tab.reason}</p> : null}
        </>
      )}
    </DeckColumn>
  );
}
