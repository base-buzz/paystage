import type { Metadata } from "next";
import Link from "next/link";
import "../landing.css";
import "./board.css";
import { BoardRefresh } from "@/components/BoardRefresh";
import { readBoard, unavailableReason } from "@/lib/board";
import { readSettlementsFeed, SETTLEMENTS_WINDOW_BLOCKS, WATCHLIST } from "@/lib/settlements-rpc";
import type { FeedCard, SettlementsFeed } from "@/lib/settlements-feed";
import { SiweStub } from "@/components/SiweStub";
import {
  ATTRIBUTION_RULE,
  BASESCAN_ADDRESS,
  BASESCAN_TX,
  BOARD_METHOD_SUMMARY,
  INDEX_UNAVAILABLE_BODY,
  INDEX_UNAVAILABLE_TITLE,
  STATUS,
  attributedSentence,
  formatAgo,
  formatCountdown,
  formatDuration,
  formatUsd,
  formatUtc,
  shortAddress,
  type BoardRow,
  type BoardView,
  type TickerLine,
} from "@/lib/board-model";

/**
 * 402board — v1 (#553).
 *
 * One page, server-rendered, refreshed every 15 seconds from a single query against `events` plus the committed probe
 * snapshot, and a separate last-hour strip read from public Base RPC logs (#638). Every 24-hour number is a function
 * of what the index query returned at request time; the strip is a function of the logs the RPC returned, with a
 * labelled replay when it did not. There is no stored count, no sample row and no fabricated settlement. When the
 * index is empty the page says zero in a sentence, and when the index cannot be read it says so instead of showing zero.
 *
 * The layout follows the build brief: King of the Hill (last hour) with a reign clock and a dethrone gap, the Daily
 * Sprint since 00:00 UTC, the board ranked by the last 24 hours, the last 20 settlements with Basescan links, and the
 * method note one click from every figure.
 */
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata: Metadata = {
  metadataBase: new URL("https://402board.com"),
  // `absolute`: the root layout appends "— PayStage", and this page speaks for 402board.
  title: { absolute: "402board — x402 sellers ranked by attributed settlements on Base" },
  description:
    "A single page ranking x402 sellers by USDC settlements we can attribute on Base mainnet in the last 24 hours, with the attribution method one click away. Settlements, not HTTP calls.",
  alternates: { canonical: "https://402board.com/" },
  openGraph: {
    type: "website",
    url: "https://402board.com/",
    siteName: "402board",
    title: "402board — x402 sellers ranked by attributed settlements on Base",
    description:
      "Ranked by USDC settlements we can attribute on Base mainnet in the last 24 hours. The attribution method, the query and the status vocabulary are one click away.",
  },
  robots: { index: true, follow: true },
};

const STATE_LABEL: Record<"verified" | "unverified", string> = {
  verified: STATUS.verified,
  unverified: STATUS.unverified,
};

function StatusBadge({ status, verifiedOn }: { status: BoardRow["status"]; verifiedOn: string | null }) {
  return (
    <span className={`board-status board-status-${status}`} title={
      status === STATUS.verified
        ? `Our probe got a correct x402 payment challenge${verifiedOn ? ` on ${verifiedOn}` : ""}.`
        : "We could not check this host. That is our failure, not the seller's."
    }>
      {STATE_LABEL[status]}
      {status === STATUS.verified && verifiedOn ? <span className="board-status-date">{verifiedOn}</span> : null}
    </span>
  );
}

function KingCard({ board }: { board: BoardView }) {
  const { king } = board;
  if (!king) {
    return (
      <section className="board-card board-king board-king-vacant" aria-labelledby="king-heading">
        <div className="board-card-head">
          <h2 id="king-heading">
            <span aria-hidden="true">👑</span> King of the Hill
          </h2>
          <span className="board-card-sub">#1 by the last hour</span>
        </div>
        <p className="board-vacant-title">Throne vacant</p>
        <p className="board-vacant-body">
          No attributed settlement in the last hour, so there is no seller to time. A reign starts at the first
          settlement that makes a seller #1 — we do not carry one over from a previous window.
        </p>
        <div className="board-reign">
          <span className="board-reign-label">reigning</span>
          <span className="board-reign-clock">00h 00m 00s</span>
        </div>
        <div className="board-bar" role="img" aria-label="Dethrone bar: empty, no one holds the throne">
          <span className="board-bar-fill" style={{ width: "0%" }} />
        </div>
        <p className="board-bar-note">The dethrone bar fills as #2 approaches #1. With no king there is nothing to dethrone.</p>
      </section>
    );
  }

  const runnerUp = king.runnerUp;
  return (
    <section className="board-card board-king" aria-labelledby="king-heading">
      <div className="board-card-head">
        <h2 id="king-heading">
          <span aria-hidden="true">👑</span> King of the Hill
        </h2>
        <span className="board-card-sub">#1 by the last hour</span>
      </div>
      <p className="board-king-name">
        <a href={`https://${king.host}`} rel="nofollow noopener">
          {king.host}
        </a>
      </p>
      <p className="board-king-meta">
        <StatusBadge status={king.status} verifiedOn={null} />
        <span>{king.priceBand}</span>
        <span>
          {king.settlementsInHour} {king.settlementsInHour === 1 ? "settlement" : "settlements"} · {formatUsd(king.usdInHour)} ·{" "}
          {king.buyersInHour} {king.buyersInHour === 1 ? "buyer" : "buyers"}
        </span>
      </p>
      <div className="board-reign">
        <span className="board-reign-label">reigning</span>
        <span className="board-reign-clock">{formatDuration(king.reignMs)}</span>
        <span className="board-reign-since">since {formatUtc(king.reignStart)}</span>
      </div>
      <div
        className="board-bar"
        role="img"
        aria-label={
          runnerUp
            ? `Dethrone bar: ${runnerUp.host} is at ${Math.round(runnerUp.share * 100)} percent of the king's hourly settlements`
            : "Dethrone bar: no second seller in the last hour"
        }
      >
        <span className="board-bar-fill" style={{ width: `${Math.round((runnerUp?.share ?? 0) * 100)}%` }} />
      </div>
      <p className="board-bar-note">
        {runnerUp
          ? `#2 ${runnerUp.host} needs ${runnerUp.gapSettlements + 1} more ${
              runnerUp.gapSettlements + 1 === 1 ? "settlement" : "settlements"
            } and ${formatUsd(runnerUp.gapUsd)} to pass.`
          : "No other seller settled in the last hour, so the throne is uncontested."}
      </p>
    </section>
  );
}

function SprintCard({ board }: { board: BoardView }) {
  return (
    <section className="board-card board-sprint" aria-labelledby="sprint-heading">
      <div className="board-card-head">
        <h2 id="sprint-heading">Daily Sprint</h2>
        <span className="board-card-sub">since 00:00 UTC · resets in {formatCountdown(board.sprint.resetsInMs)}</span>
      </div>
      <p className="board-sprint-count">{board.sprint.count}</p>
      <p className="board-sprint-unit">
        attributed {board.sprint.count === 1 ? "settlement" : "settlements"} since 00:00 UTC
      </p>
      {board.sprint.rows.length === 0 ? (
        <p className="board-sprint-empty">
          Nothing settled today. The sprint keeps no history: at 00:00 UTC this counter returns to zero, and yesterday
          is not shown here.
        </p>
      ) : (
        <ol className="board-sprint-list">
          {board.sprint.rows.slice(0, 5).map((row) => (
            <li key={row.host}>
              <span className="board-sprint-rank">{row.rank}</span>
              <span className="board-sprint-seller">{row.host}</span>
              <span className="board-sprint-num">
                {row.settlements} · {formatUsd(row.usd)} · {row.buyers} {row.buyers === 1 ? "buyer" : "buyers"}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function BoardTable({ board }: { board: BoardView }) {
  return (
    <section className="board-section" aria-labelledby="board-heading">
      <div className="board-section-head">
        <h2 id="board-heading">The board</h2>
        <span className="board-section-sub">ranked by settlements in the last 24 hours</span>
      </div>

      {board.rows.length === 0 ? (
        <div className="board-empty">
          <p className="board-empty-count">{attributedSentence(board.summary.attributed24h)}</p>
          <p>
            That is the measurement, not a missing query. Our index holds{" "}
            <strong>{board.index.settlements}</strong> settlement{board.index.settlements === 1 ? "" : "s"} in total
            {board.index.lastAt ? (
              <>
                , the most recent at <strong>{formatUtc(board.index.lastAt)}</strong> (
                {formatAgo(board.now, board.index.lastAt)})
              </>
            ) : null}
            , and none of the sellers we probed received one in this window. A seller with no attributed settlement is
            labelled <strong>{STATUS.noSettlement}</strong> below — that is a fact about our index, not about the seller.
          </p>
          <p className="board-note">
            <Link href="/board/method">How a settlement is attributed →</Link>
          </p>
        </div>
      ) : (
        <div className="board-table-wrap">
          <table className="board-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Seller</th>
                <th scope="col">What it sells</th>
                <th scope="col">Price band</th>
                <th scope="col">Settlements 24h</th>
                <th scope="col">Buyers 24h</th>
                <th scope="col">Last settlement</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((row) => (
                <tr key={row.host}>
                  <td className="board-rank">{row.rank}</td>
                  <td>
                    <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
                      {row.host}
                    </a>
                  </td>
                  <td>
                    <span className="board-cat">{row.category}</span>
                    <span className="board-route">{row.route}</span>
                  </td>
                  <td>{row.priceBand}</td>
                  <td className="board-num">
                    {row.settlements}
                    {row.heat ? (
                      <span className={`board-heat board-heat-${row.heat === "PARABOLIC" ? "hot" : "warm"}`}>
                        {row.heat === "PARABOLIC" ? "🚀 PARABOLIC" : "🔥 HEATING UP"}
                      </span>
                    ) : null}
                  </td>
                  <td className="board-num">{row.buyers}</td>
                  <td>
                    <a className="board-tx" href={BASESCAN_TX(row.lastTx)} target="_blank" rel="noopener noreferrer">
                      {formatUtc(row.lastAt).slice(11, 19)} UTC · {formatAgo(board.now, row.lastAt)}
                    </a>
                  </td>
                  <td>
                    <StatusBadge status={row.status} verifiedOn={row.verifiedOn} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Ticker({ board }: { board: BoardView }) {
  return (
    <section className="board-section" aria-labelledby="ticker-heading">
      <div className="board-section-head">
        <h2 id="ticker-heading">Last 20 settlements</h2>
        <span className="board-section-sub">
          every line is a Base mainnet USDC transfer · links open Basescan
        </span>
      </div>
      {board.ticker.length === 0 ? (
        <p className="board-note">
          No settlement in the index yet. The ticker is empty because no transfer has been recorded, not because it
          failed to load.
        </p>
      ) : (
        <ol className="board-ticker">
          {board.ticker.map((line) => (
            <TickerItem key={`${line.tx}-${line.at}`} line={line} now={board.now} />
          ))}
        </ol>
      )}
    </section>
  );
}

function TickerItem({ line, now }: { line: TickerLine; now: number }) {
  return (
    <li className={line.firstBlood ? "board-ticker-line board-first-blood" : "board-ticker-line"}>
      {line.firstBlood ? (
        <p className="board-first-blood-banner">
          <span aria-hidden="true">🏆</span> First Blood — the first attributed settlement for this payee.
        </p>
      ) : null}
      <span className="board-bolt" aria-hidden="true">
        ⚡
      </span>
      <span className="board-ticker-payer">{line.payer ? shortAddress(line.payer) : "unreadable payer"}</span>
      <span className="board-ticker-verb">paid</span>
      <span className="board-ticker-amount">{formatUsd(line.amountUsd)}</span>
      <span className="board-ticker-verb">to</span>
      <span className="board-ticker-payee">
        {line.seller ? (
          <a href={`https://${line.seller}`} rel="nofollow noopener">
            {line.seller}
          </a>
        ) : (
          <>
            payee <span className="board-mono">{shortAddress(line.payee)}</span>
            <span className="board-ticker-flag">payee outside our probe</span>
          </>
        )}
      </span>
      <span className="board-ticker-ago">({formatAgo(now, line.at)})</span>
      <a className="board-ticker-tx" href={line.href} target="_blank" rel="noopener noreferrer">
        tx {shortAddress(line.tx)}
      </a>
      <span className="board-prov">{line.provenance === "dev-loadgen" ? "our loadgen" : line.provenance === "our-probe" ? "our probe" : line.provenance === "operator-agent" ? "operator agent" : "unknown agent"}</span>
    </li>
  );
}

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
        <span className="board-feed-buyer">{card.buyerCount} buyers</span>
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
function SettlementsFeedSection({ feed }: { feed: SettlementsFeed }) {
  const windowLabel = feed.window
    ? `${feed.window.fromBlock.toLocaleString("en-US")}–${feed.window.toBlock.toLocaleString("en-US")} blocks`
    : "no window";
  const transferNoun = feed.totals.transfers === 1 ? "transfer" : "transfers";
  const cardNoun = feed.cards.length === 1 ? "card" : "cards";
  return (
    <section className="board-section board-feed" aria-labelledby="feed-heading">
      <div className="board-section-head">
        <h2 id="feed-heading">Last hour, from Base</h2>
        <span className="board-section-sub">
          {feed.mode === "live" ? "live · " : ""}
          {windowLabel} · {feed.totals.transfers} watched {transferNoun} · {feed.cards.length} {cardNoun}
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
        One <code>eth_getLogs</code> filter per 50-block chunk over the last {SETTLEMENTS_WINDOW_BLOCKS.toLocaleString("en-US")}{" "}
        Base blocks, joined in memory against {WATCHLIST.addresses.length.toLocaleString("en-US")} watched payTos — never a
        query per address. More than 10 transfers from one address inside 10 s become one ×N card. Times are estimated from
        the latest block; the block number is exact.{" "}
        <Link href="/board/method">The method →</Link>
      </p>
    </section>
  );
}

function Coverage({ board }: { board: BoardView }) {
  const { index, coverage } = board;
  const notOnBoard = coverage.probedSellers - coverage.sellersWithSettlements;
  return (
    <section className="board-section board-coverage" aria-labelledby="coverage-heading">
      <div className="board-section-head">
        <h2 id="coverage-heading">What this index covers</h2>
        <span className="board-section-sub">the limits are part of the measurement</span>
      </div>
      <dl className="board-facts">
        <div>
          <dt>Sellers probed</dt>
          <dd>
            {coverage.probedSellers} hosts with a Base payee answered our payment challenge on {coverage.probeDate ?? "an unrecorded date"}
          </dd>
        </div>
        <div>
          <dt>{STATUS.noSettlement}</dt>
          <dd>
            {notOnBoard} of {coverage.probedSellers} — no transfer to their listed payee is in our index for this window
          </dd>
        </div>
        <div>
          <dt>Settlements indexed</dt>
          <dd>
            {index.settlements} total · {index.payees} payee{index.payees === 1 ? "" : "s"} · {index.payers} payer
            {index.payers === 1 ? "" : "s"}
            {index.firstAt && index.lastAt ? (
              <>
                {" "}
                · first {formatUtc(index.firstAt)} · last {formatUtc(index.lastAt)}
              </>
            ) : null}
          </dd>
        </div>
        <div>
          <dt>Outside the probe</dt>
          <dd>
            {index.unmatchedTotal} of {index.settlements} settlement{index.settlements === 1 ? "" : "s"} went to{" "}
            {index.unmatched.length} payee{index.unmatched.length === 1 ? "" : "s"} that no probed seller lists — they are
            counted, shown in the ticker, and cannot rank a seller we have no listing for.
            {index.unmatched.slice(0, 3).map((entry) => (
              <span className="board-unmatched" key={entry.payee}>
                <a href={BASESCAN_ADDRESS(entry.payee)} target="_blank" rel="noopener noreferrer">
                  {shortAddress(entry.payee)}
                </a>{" "}
                {entry.settlements} · last {formatUtc(entry.lastAt)}
              </span>
            ))}
          </dd>
        </div>
        <div>
          <dt>Who caused them</dt>
          <dd>
            {index.settlements} settlement{index.settlements === 1 ? "" : "s"} by provenance: our loadgen{" "}
            {index.provenance["dev-loadgen"]}, our probe {index.provenance["our-probe"]}, operator agent{" "}
            {index.provenance["operator-agent"]}, unknown agent {index.provenance["unknown-agent"]}
          </dd>
        </div>
        <div>
          <dt>Not on this board</dt>
          <dd>
            {coverage.excluded.length} of the {coverage.probedSellers} probed hosts list only a non-Base payee (
            {coverage.excluded.map((entry) => entry.host).join(", ") || "none"}), so this Base mainnet board cannot rank
            them.
          </dd>
        </div>
      </dl>
      {board.index.truncated ? (
        <p className="board-note">
          The index query returned its row limit, so these totals describe the most recent {index.settlements} settlement
          rows only — the window numbers are exact, the all-time totals are not.
        </p>
      ) : null}
    </section>
  );
}

function MethodFooter() {
  return (
    <footer className="board-method" id="method">
      <p>
        <strong>{BOARD_METHOD_SUMMARY}.</strong> {ATTRIBUTION_RULE}
      </p>
      <p className="board-method-links">
        <Link href="/board/method">The method, the query and the vocabulary →</Link>
        <span>
          Payee addresses resolve to Basescan:{" "}
          <a href={BASESCAN_ADDRESS("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")} target="_blank" rel="noopener noreferrer">
            USDC on Base
          </a>
          .
        </span>
      </p>
    </footer>
  );
}

export default async function BoardPage() {
  const [read, feed] = await Promise.all([readBoard(), readSettlementsFeed()]);

  if (!read.ok) {
    return (
      <main className="board">
        <header className="board-top">
          <div className="board-brand">
            <span className="board-wordmark">402board</span>
            <span className="board-net">Base mainnet · USDC</span>
          </div>
          <span className="board-asof board-asof-failed">
            <span className="board-dot board-dot-failed" aria-hidden="true" />
            index unreadable
          </span>
        </header>

        <section className="board-unavailable" role="alert">
          <h1>{INDEX_UNAVAILABLE_TITLE}</h1>
          <p>
            {INDEX_UNAVAILABLE_BODY} Reason: {unavailableReason(read.reason)}.
          </p>
          <p className="board-note">
            The page will show the board again as soon as the query below succeeds. <Link href="/board/method">The method →</Link>
          </p>
          <pre className="board-code">
            <code>GET /rest/v1/events?{read.query}</code>
          </pre>
        </section>
        <MethodFooter />
      </main>
    );
  }

  const { board } = read;
  const asOf = formatUtc(board.now);

  return (
    <main className="board">
      <header className="board-top">
        <div className="board-brand">
          <span className="board-wordmark">402board</span>
          <span className="board-net">Base mainnet · USDC</span>
        </div>
        <BoardRefresh asOf={asOf} />
      </header>

      <p className="board-summary">
        <Link href="/board/method">{BOARD_METHOD_SUMMARY}</Link>. The 24-hour ranking is one query against our index: the{" "}
        <strong>{board.summary.settlements24h}</strong> settlement
        {board.summary.settlements24h === 1 ? "" : "s"} recorded in the last 24 hours, of which{" "}
        <strong>{board.summary.attributed24h}</strong> matched a probed seller. The strip below is a separate, read-only
        RPC read of the last hour.
      </p>

      <div className="board-hero">
        <KingCard board={board} />
        <SprintCard board={board} />
      </div>

      <SettlementsFeedSection feed={feed} />
      <BoardTable board={board} />
      <Ticker board={board} />
      <Coverage board={board} />
      {/*
        #641: sign-in is SIWE, and the routes already exist (`/api/siwe/nonce|verify|logout`, HttpOnly session cookie,
        SameSite=lax). Nothing new is built here — the stub is wired to those routes, and the one thing the page has to say
        out loud is that a wallet is not needed to *play*: rung 1 is an `npx` line, and SIWE is what keeps the identity.
        The flag is read server-side for the same reason as `/console`: a `NEXT_PUBLIC_` read in the client would make the two
        renders disagree (React #418).
      */}
      <section className="board-siwe" aria-labelledby="board-siwe-heading">
        <h2 id="board-siwe-heading" className="board-siwe-title">
          Keep your rank
        </h2>
        <p className="board-siwe-note">
          No wallet is needed to play rung 1 — that is one <code>npx</code> line and a few seconds. Sign in with Ethereum
          only when you want the rank to stay yours: the session is a signed challenge, held in an HttpOnly cookie, and it
          carries your address, never a key.
        </p>
        <SiweStub enabled={process.env.NEXT_PUBLIC_SIWE_ENABLED === "1"} />
      </section>
      <MethodFooter />
    </main>
  );
}
