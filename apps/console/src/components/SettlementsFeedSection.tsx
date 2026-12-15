"use client";

import Link from "next/link";

import { BASESCAN_TX, formatUsd, formatUtc, shortAddress } from "@/lib/board-model";
import { HOUR_BLOCKS, type FeedCard, type SettlementsFeed } from "@/lib/settlements-feed";

/** Prices are shown to cents once they are a dollar; a whale's burst total is not four decimal places. */
function formatFeedUsd(value: number): string {
  if (value >= 1000) return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  return formatUsd(value);
}

function FeedCardItem({ card }: { card: FeedCard }) {
  const time = card.at ? formatUtc(Date.parse(card.at)).slice(11, 19) : null;
  return (
    <li className={card.kind === "burst" ? "board-feed-card board-feed-burst" : "board-feed-card"}>
      {card.kind === "burst" ? (
        <span className="board-feed-x" title={`${card.count} transfers from this seller inside 10 seconds`}>
          ×{card.count}
        </span>
      ) : (
        <span className="board-bolt" aria-hidden="true">
          ⚡
        </span>
      )}
      {card.buyer ? (
        <span className="board-feed-buyer">{shortAddress(card.buyer)}</span>
      ) : (
        <span className="board-feed-buyer">{card.buyerCount} wallets</span>
      )}
      <span className="board-feed-verb">paid</span>
      <span className="board-feed-amount">{formatFeedUsd(card.amountUsdc)}</span>
      <span className="board-feed-verb">
        {card.kind === "burst" ? `in ${card.count} transfers to` : "to"}
      </span>
      <a className="board-feed-seller" href={`https://${card.seller}`} rel="nofollow noopener">
        {card.seller}
      </a>
      {card.sellerName && card.sellerName !== card.seller ? <span className="board-feed-name">{card.sellerName}</span> : null}
      {card.listedPriceUsd !== null ? <span className="board-feed-listed">listed {formatFeedUsd(card.listedPriceUsd)}</span> : null}
      <span className="board-feed-block">
        block {card.block.toLocaleString("en-US")}
        {card.kind === "burst" && card.lastBlock !== card.block ? `–${card.lastBlock.toLocaleString("en-US")}` : ""}
      </span>
      {time ? <span className="board-feed-time">~{time} UTC</span> : null}
      <a className="board-ticker-tx" href={BASESCAN_TX(card.tx)} target="_blank" rel="noopener noreferrer">
        tx {shortAddress(card.tx)}
      </a>
    </li>
  );
}

/**
 * #638: the last-hour strip. It reads raw logs, not the board's index, so a settlement appears
 * here before it has been attributed into the 24-hour table. A cold read renders the committed
 * replay with its label — never an empty list, because an empty list cannot be told apart from
 * an RPC that did not answer.
 */
/**
 * The feed, as a **client** section (#board-cpu, 2026-12-03).
 *
 * It used to render server-side, which meant forty cards of markup were built on every request — part of why `402board.com/` burned enough CPU to hit
 * a platform limit. The numbers come from a snapshot JSON the browser fetches after paint, so the server ships a page without the cards.
 *
 * `chunkBlocks` and `watchlistCount` are props rather than imports because `settlements-rpc` is `server-only`: a client component cannot import it,
 * and the two figures are facts about the method line, not secrets.
 */
export function SettlementsFeedSection({
  feed,
  chunkBlocks,
  watchlistCount,
  methodHref = "/board/method",
}: {
  feed: SettlementsFeed;
  chunkBlocks: number;
  watchlistCount: number;
  methodHref?: string;
}) {
  const windowLabel = feed.window
    ? `${feed.window.fromBlock.toLocaleString("en-US")}–${feed.window.toBlock.toLocaleString("en-US")} blocks`
    : "no window";
  const transferNoun = feed.totals.transfers1h === 1 ? "transfer" : "transfers";
  const cardNoun = feed.cards.length === 1 ? "card" : "cards";
  return (
    <section className="board-section board-feed" aria-labelledby="feed-heading">
      <div className="board-section-head">
        <h2 id="feed-heading">Last hour, from Base</h2>
        <span className="board-section-sub">
          {feed.mode === "live" ? "live · " : ""}
          {windowLabel} · {feed.totals.transfers1h} watched {transferNoun} · {feed.cards.length} {cardNoun}
        </span>
      </div>

      {feed.mode === "replay" ? (
        <p className="board-feed-banner" role="status">
          <strong>{feed.label}</strong> — the RPC did not answer for the live window, so these are the committed cards
          {feed.replay ? ` from ${formatUtc(Date.parse(feed.replay.generatedAt)).slice(0, 16)} UTC` : ""}. {feed.reason}
        </p>
      ) : null}
      {feed.mode === "cold" ? (
        <p className="board-feed-banner board-feed-banner-cold" role="status">
          <strong>{feed.label}</strong> — {feed.reason}. There is no live read and no replay snapshot to show.
        </p>
      ) : null}
      {feed.mode === "live" && feed.partial ? (
        <p className="board-feed-banner">Partial window: {feed.reason}</p>
      ) : null}

      {feed.cards.length === 0 ? (
        <p className="board-note">No card to show. {feed.reason}</p>
      ) : (
        <ol className="board-feed-list">
          {feed.cards.map((card) => (
            <FeedCardItem key={`${card.payTo}-${card.kind}-${card.block}-${card.logIndex}`} card={card} />
          ))}
        </ol>
      )}

      <p className="board-feed-method">
        One <code>eth_getLogs</code> filter per {chunkBlocks}-block chunk over the last {HOUR_BLOCKS.toLocaleString("en-US")}{" "}
        Base blocks, joined in memory against {watchlistCount.toLocaleString("en-US")} watched payTos — never a
        query per address. More than 10 transfers from one address inside 10 s become one ×N card. Times are estimated from
        the latest block; the block number is exact.{" "}
        <Link href={methodHref}>The method →</Link>
      </p>
    </section>
  );
}

