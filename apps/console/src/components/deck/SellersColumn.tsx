"use client";

import { useMemo, useState } from "react";

import { DeckColumn, type DeckTab } from "./DeckColumn";
import type { ArenaCard } from "@/lib/arena";
import { formatDelta } from "@/lib/arena";
import { NO_COIN_REASON, coinFor } from "@/lib/seller-coins";
import {
  DECK_WINDOW,
  heatThreshold,
  integer,
  isHot,
  splitClass,
  splitCompact,
  type DeckTotals,
} from "@/lib/deck";

/** Decorative avatar tints, deterministic by host hash so a seller's colour never changes between reads. */
const TINTS = ["#60A5FA", "#FB923C", "#F472B6", "#C084FC", "#66FF99", "#FFE666"];

function hashHost(host: string): number {
  let hash = 0;
  for (let i = 0; i < host.length; i += 1) hash = (hash * 31 + host.charCodeAt(i)) >>> 0;
  return hash;
}

function initials(host: string): string {
  const head = host.replace(/^https?:\/\//, "").split(".")[0] ?? host;
  return (head.slice(0, 2) || host.slice(0, 2) || "—").toUpperCase();
}

function splitShort(card: ArenaCard): string {
  return splitCompact(card.split);
}

export function SellersColumn({
  cards,
  now,
  unavailable,
  reason,
  totals,
}: {
  cards: ArenaCard[];
  now: number;
  unavailable: boolean;
  reason?: string | null;
  totals: DeckTotals;
}) {
  const [tab, setTab] = useState<"all" | "movers" | "unchanged">("all");
  const threshold = useMemo(() => heatThreshold(cards), [cards]);
  const filtered = useMemo(() => {
    if (tab === "movers") return cards.filter((card) => card.deltaPct !== null && card.deltaPct !== 0);
    if (tab === "unchanged") return cards.filter((card) => card.deltaPct === null || card.deltaPct === 0);
    return cards;
  }, [cards, tab]);

  const tabs: DeckTab[] = [
    { id: "all", label: "all", selected: tab === "all", onSelect: () => setTab("all") },
    { id: "movers", label: "movers", selected: tab === "movers", onSelect: () => setTab("movers") },
    { id: "unchanged", label: "unchanged", selected: tab === "unchanged", onSelect: () => setTab("unchanged") },
  ];

  const freshness = unavailable || totals.stale ? "stale" : "fresh";
  const countLabel = unavailable ? "unknown" : String(filtered.length);

  return (
    <DeckColumn
      id="sellers"
      kind="sellers"
      ariaLabel="Sellers column"
      title="Sellers"
      tabs={tabs}
      tabRight={
        <>
          <span
            className="deck-window-chip"
            title={`Window ${DECK_WINDOW}: the observatory's 7-day USDC-transfer count per host. A shorter window would be a fake.`}
          >
            {DECK_WINDOW} ⌄
          </span>
          <span className="deck-count-chip" data-arena-n={countLabel} title={`n = ${countLabel} seller rows in this view`}>
            n {countLabel}
          </span>
        </>
      }
      freshness={freshness}
      asOf={totals.asOf}
      asOfIso={totals.asOfIso}
      windowValue={totals.window}
      n={countLabel}
      footer={
        <span title="The population is ranked host listings in the committed listings snapshot; HOT = transfers in the top decile of the rows on screen and at least two external payers in the window.">
          ranked host listings · capture {totals.captureDate} · legend: HOT = top decile + ≥2 ext payers
        </span>
      }
    >
      <div key={tab}>
        {unavailable ? (
          <p className="deck-empty" role="status">
            No seller read{reason ? ` (${reason})` : ""}. The rows are absent rather than zero.
          </p>
        ) : cards.length === 0 ? (
          <p className="deck-empty" role="status">
            No seller rows in the {totals.window} window. An empty read is not a zero count of sellers.
          </p>
        ) : filtered.length === 0 ? (
          <p className="deck-empty" role="status">
            No seller row is in the <b>{tab}</b> state for capture {totals.captureDate}.
          </p>
        ) : (
          filtered.map((card) => {
            const tint = TINTS[hashHost(card.host) % TINTS.length]!;
            const coin = coinFor(card.host);
            const hot = isHot(card, threshold);
            return (
              <article className="deck-row" key={card.host} data-host={card.host}>
                <a
                  className="deck-row-cover"
                  href={`https://${card.host.replace(/^https?:\/\//, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${card.host}`}
                />
                <span className="deck-avatar" style={{ backgroundColor: tint }} aria-hidden="true">
                  <span className="deck-avatar-text">{initials(card.host)}</span>
                </span>
                <div className="deck-row-id">
                  <span className="deck-row-primary" title={card.host}>
                    <span className="deck-row-primary-text">{card.host}</span>
                    {hot ? (
                      <span
                        className="deck-hot"
                        title="HOT: transfers in the top decile of the rows on screen and at least two external payers in the window"
                        aria-label="HOT: top-decile transfers and at least two external payers"
                      >
                        <svg
                          className="deck-hot-flame"
                          viewBox="0 0 10 12"
                          width={10}
                          height={12}
                          aria-hidden="true"
                          focusable="false"
                        >
                          <path
                            d="M5 .7c.8 1.9 3 3.2 3 6.1a3 3 0 0 1-6 0c0-1.7 1.1-2.7 1.5-4.1.4.4.7.9.9 1.4C4.7 2.8 5 1.7 5 .7Z"
                            fill="currentColor"
                          />
                        </svg>
                        HOT
                      </span>
                    ) : null}
                  </span>
                  <span className="deck-row-secondary">
                    <span className="deck-row-secondary-text">
                      #{card.rank} · {splitShort(card)} · pts unknown
                    </span>
                    {coin ? (
                      <a
                        className="deck-notoken"
                        href={coin.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`$${coin.ticker} on ${coin.chain} — sourced from the chain, not from us; verified ${coin.verifiedOn}`}
                      >
                        ${coin.ticker}
                      </a>
                    ) : (
                      <span className="deck-notoken" title={NO_COIN_REASON}>
                        no token
                      </span>
                    )}
                  </span>
                </div>
                <div className="deck-row-figures">
                  <span
                    className="deck-figure"
                    title={`Reported transfers · relative index · ${totals.window} · capture ${totals.captureDate}`}
                  >
                    {card.settlements7d === null ? "unknown" : integer(card.settlements7d)}
                  </span>
                  {card.deltaPct === null ? (
                    <span className="deck-figure-sub deck-flat" title="No count on both dated captures; no percentage is invented.">
                      —
                    </span>
                  ) : (
                    <span
                      className={`deck-figure-sub ${splitClass(card.deltaPct)}`}
                      title={`Change in the observatory's 7-day USDC-transfer count, ${totals.captureDate} capture pair`}
                    >
                      {formatDelta(card.deltaPct)}
                    </span>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </DeckColumn>
  );
}
