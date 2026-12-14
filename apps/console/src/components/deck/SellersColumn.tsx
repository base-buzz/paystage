"use client";

import { useState } from "react";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import { SAMPLE_AS_OF_SHORT, SELLER_SAMPLES } from "./mocks";

const CONTROLS: DeckControlId[] = ["legend", "filters", "split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "all", label: "all" },
  { id: "movers", label: "movers" },
  { id: "unchanged", label: "unchanged" },
];

/**
 * Column 1 — SELLERS (the reference's `Coins` slot).
 *
 * The rows are sample data for Lane A. The tab strip still filters them, because a tab that does nothing is the same
 * dead affordance as a dead nav item: `movers` keeps the rows with a signed change, `unchanged` the flat ones. The
 * window control is `7d` because our read is a 7-day count; a 1h face would be a fake. The visible second line is the
 * short `#rank · split` that fits the 372px row without clipping; `points unknown` stays in the row's accessible
 * name rather than being truncated to `pts u…`.
 */
export function SellersColumn() {
  const [view, setView] = useState("all");
  const rows =
    view === "movers"
      ? SELLER_SAMPLES.filter((row) => row.direction !== "flat")
      : view === "unchanged"
        ? SELLER_SAMPLES.filter((row) => row.direction === "flat")
        : SELLER_SAMPLES;

  return (
    <DeckColumn
      id="sellers"
      title="Sellers"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="all"
      onTab={setView}
      aside={
        <>
          <button
            type="button"
            className="deck-window"
            aria-label="Window: 7 days"
            title="7d window — the seller count is a seven-day read, so a 1h face would be a fake"
          >
            7d <span aria-hidden="true">⌄</span>
          </button>
          <span className="deck-count-chip" data-window="7d" data-mock="true">
            n {rows.length}
          </span>
          <span className="deck-asof" data-mock="true">{SAMPLE_AS_OF_SHORT}</span>
        </>
      }
    >
      <ol className="deck-row-list" aria-label="Seller rows (sample)">
        {rows.map((row) => (
          <DeckRow
            key={row.host}
            href="#sellers"
            avatar={row.host}
            primary={row.host}
            secondary={
              <>
                #{row.rank} · {row.split}
              </>
            }
            figures={[
              { value: row.transfers, figure: "seller-reported-transfers-7d", className: "deck-figure--primary" },
              { value: row.change, tone: row.direction, figure: "seller-change-7d" },
            ]}
            badge={row.hasToken ? null : "no token"}
            shape="square"
            label={`${row.host} — sample seller row, #${row.rank}, ${row.split}, points unknown, ${row.transfers} reported transfers, ${row.change} over 7 days`}
          />
        ))}
      </ol>
    </DeckColumn>
  );
}
