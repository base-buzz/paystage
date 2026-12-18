"use client";

import { useState } from "react";

import { ARENA_CAPTURE_WINDOW_NOTE, type ArenaLedger, type LedgerLine } from "@/lib/arena";
import { SEASON_POINTS_NOTE } from "@/lib/arena-social";
import { topSettlementOf } from "@/lib/arena-ledger";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import { TopSettlementLink } from "./TopSettlementLink";
import { SAMPLE_AS_OF_SHORT, SELLER_SAMPLES } from "./mocks";

const CONTROLS: DeckControlId[] = ["legend", "filters", "split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "all", label: "all" },
  { id: "movers", label: "movers" },
  { id: "unchanged", label: "unchanged" },
];

const SELLER_POINTS_LABEL = "no pts";

/**
 * Column 1 — SELLERS (the reference's `Coins` slot).
 *
 * The rows are sample data for Lane A. The tab strip still filters them, because a tab that does nothing is the same
 * dead affordance as a dead nav item: `movers` keeps the rows with a signed change, `unchanged` the flat ones. The
 * window control is `7d` because our read is a 7-day count; a 1h face would be a fake.
 *
 * #1309: the column leads with the Season 1 points rule (an opening entry earns 10 points once per handle per
 * season; seller transfers are never converted into points) and, when the settlement read has one, the real largest
 * settlement whose amount links straight to its BaseScan transaction. Every seller row says why it carries no point
 * score instead of printing an unknown-points label.
 */
export interface SellersColumnProps {
  topSettlement?: LedgerLine | null;
  /** Convenience for callers that already hold the ledger. */
  ledger?: Pick<ArenaLedger, "topSettlement" | "tape"> | null;
}

export function SellersColumn({ topSettlement, ledger }: SellersColumnProps) {
  const [view, setView] = useState("all");
  const top = topSettlement ?? topSettlementOf(ledger);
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
      <p className="deck-sellers-rule" data-season-points-rule>
        {SEASON_POINTS_NOTE}
      </p>
      {top ? <TopSettlementLink settlement={top} /> : null}
      <p className="deck-window-note" data-window-groups>
        {ARENA_CAPTURE_WINDOW_NOTE}
      </p>
      <ol className="deck-row-list" aria-label="Seller rows (sample)">
        {rows.map((row) => (
          <DeckRow
            key={row.host}
            href="#sellers"
            avatar={row.host}
            primary={row.host}
            secondary={
              <>
                #{row.rank} · {row.split} · {SELLER_POINTS_LABEL}
              </>
            }
            secondaryTitle={SEASON_POINTS_NOTE}
            figures={[
              { value: row.transfers, figure: "seller-reported-transfers-7d", className: "deck-figure--primary" },
              { value: row.change, tone: row.direction, figure: "seller-change-7d" },
            ]}
            badge={row.hasToken ? null : "no token"}
            shape="square"
            label={`${row.host} — sample seller row, ${row.transfers} reported transfers, ${row.change} over 7 days`}
          />
        ))}
      </ol>
    </DeckColumn>
  );
}
