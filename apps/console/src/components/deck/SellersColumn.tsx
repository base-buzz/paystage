"use client";

import { useState } from "react";

import { ARENA_CAPTURE_WINDOW_NOTE, formatDelta, type ArenaLedger, type LedgerLine } from "@/lib/arena";
import { SEASON_POINTS_NOTE } from "@/lib/arena-social";
import { nzClock, nzZone } from "@/lib/arena-time";
import { topSettlementOf } from "@/lib/arena-ledger";
import type { ArenaCardSeries } from "@/lib/arena-card-series";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import { TopSettlementLink } from "./TopSettlementLink";

const CONTROLS: DeckControlId[] = ["legend", "filters", "split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "all", label: "all" },
  { id: "movers", label: "movers" },
  { id: "unchanged", label: "unchanged" },
];

const SELLER_POINTS_LABEL = "no pts";

export interface SellersColumnProps {
  topSettlement?: LedgerLine | null;
  /** Convenience for callers that already hold the ledger. */
  ledger?: Pick<ArenaLedger, "topSettlement" | "tape"> | null;
  /** #1098: the derived 24h series for each seller card. */
  cards?: ArenaCardSeries[];
  now?: number;
  unavailable?: boolean;
}

/**
 * Column 1 — SELLERS (the reference's `Coins` slot).
 *
 * #1098: the rows are derived from stored settlements. Each card's figure is **settlements in the last 24 hours**,
 * its delta is that count against the previous 24, and its line is 24 stored hourly buckets. `movers` keeps the
 * cards that moved; `unchanged` keeps the ones that did not, and those say `no movement` rather than drawing a flat
 * line as a claim. The window is `24h`, not the observatory's 7-day index: a 7d number cannot move while a reader
 * watches.
 *
 * #1309: the column leads with the Season 1 points rule (an opening entry earns 10 points once per handle per
 * season; seller transfers are never converted into points) and, when the settlement read has one, the real largest
 * settlement whose amount links straight to its BaseScan transaction. Every seller row says why it carries no point
 * score instead of printing an unknown-points label.
 */
export function SellersColumn({
  topSettlement,
  ledger,
  cards = [],
  now = Date.now(),
  unavailable = false,
}: SellersColumnProps) {
  const [view, setView] = useState("all");
  const top = topSettlement ?? topSettlementOf(ledger);
  const rows =
    view === "movers"
      ? cards.filter((card) => card.moved)
      : view === "unchanged"
        ? cards.filter((card) => !card.moved)
        : cards;

  return (
    <DeckColumn
      id="sellers"
      title="Sellers"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="all"
      onTab={setView}
      sample={false}
      aside={
        <>
          <button
            type="button"
            className="deck-window"
            aria-label="Window: 24 hours"
            title="24h window — the card figure and its line are the same 24 hourly buckets"
          >
            24h <span aria-hidden="true">⌄</span>
          </button>
          <span className="deck-count-chip" data-window="24h">
            n {rows.length}
          </span>
          <span className="deck-asof">
            as of {nzClock(now).slice(0, 5)} {nzZone(now)}
          </span>
        </>
      }
    >
      <p className="deck-sellers-rule" data-season-points-rule>
        {SEASON_POINTS_NOTE}
      </p>
      {top ? <TopSettlementLink settlement={top} /> : null}
      <p className="deck-window-note" data-window-groups>
        {ARENA_CAPTURE_WINDOW_NOTE}
      </p>
      {unavailable ? (
        <p className="deck-empty" data-sellers-empty="unavailable">
          the settlement read is unavailable — no seller line to show, not a quiet market
        </p>
      ) : rows.length === 0 ? (
        <p className="deck-empty" data-sellers-empty="empty">
          no seller settlement in the 24h window
        </p>
      ) : (
        <ol className="deck-row-list" aria-label="Sellers with their 24h settlement line">
          {rows.map((card) => {
            const change = card.moved
              ? card.changePct === null
                ? "new"
                : formatDelta(card.changePct)
              : "no movement";
            return (
              <DeckRow
                key={card.host}
                href="#sellers"
                avatar={card.host}
                primary={card.host}
                secondary={
                  <>
                    #{card.rank} · {card.split.external} ext · {SELLER_POINTS_LABEL}
                  </>
                }
                secondaryTitle={SEASON_POINTS_NOTE}
                figures={[
                  { value: String(card.value24h), figure: "seller-settlements-24h", className: "deck-figure--primary" },
                  {
                    value: change,
                    tone: card.moved ? card.direction : "flat",
                    figure: "seller-change-24h",
                  },
                ]}
                sparkline={card.sparkline}
                moved={card.moved}
                sparklineLabel={`${card.host} settlements`}
                badge="no token"
                shape="square"
                mock={false}
                label={`${card.host} — ${card.value24h} settlements in 24h, ${change}`}
              />
            );
          })}
        </ol>
      )}
    </DeckColumn>
  );
}
