import Link from "next/link";
import {
  BASESCAN_ADDRESS,
  BASESCAN_TX,
  BOARD_METHOD_SUMMARY,
  ATTRIBUTION_RULE,
  STATUS,
  formatAgo,
  formatCountdown,
  formatDuration,
  formatLongCountdown,
  formatUsd,
  formatUtc,
  shortAddress,
  PROBE_SNAPSHOT_DATE,
  type BoardView,
  type BoardRow,
  type SeasonView,
  type TickerLine,
} from "@/lib/board-model";
import { sellerPath } from "@/lib/board-site";
import { EnvelopeCompatibility, SellerEnvelope } from "@/components/board-site/EnvelopeCompatibility";
import { SettlementCostSource } from "@/components/SettlementCostSource";
import { SourceLegend } from "@/components/board-site/SourceLegend";
import { probeSourceLegend } from "@/lib/board-source";
import { marketCounts } from "@/lib/listings";
import { discoveryIndexScaleSentence } from "@/lib/discovery-index";

/**
 * **#1093: the probed-sample tab's complete content, legend first.**
 *
 * The probe population and probe status come from our direct probe (dated by its snapshot); settlement counts and
 * index joins come from our own Base-mainnet settlements index. The legend above the first figure names both, and the
 * page renders this component so the legend cannot drift away from the tab.
 */
export function ProbeTabContent({
  board,
  marketTotal,
  testnetSettled,
}: {
  board: BoardView;
  marketTotal: string;
  testnetSettled?: number | null;
}) {
  return (
    <>
      <SourceLegend tab="probe" source="probe" text={probeSourceLegend()} capturedAt={PROBE_SNAPSHOT_DATE} />
      <p className="board-summary board-scope">
        The <strong>probed sample</strong>: the {board.coverage.probedSellers} hosts our probe called and read a
        correct x402 challenge from on {board.coverage.probeDate ?? "an unrecorded date"}. It is a sample, not the
        census — the default tab ranks our {marketTotal} hostnames, one unit of three.
      </p>
      <p className="board-note" data-discovery-index-scale>
        {discoveryIndexScaleSentence(marketCounts().total)}
      </p>

      <BoardMethodNote board={board} testnetSettled={testnetSettled} />

      <div className="board-hero">
        <KingCard board={board} />
        <SprintCard board={board} />
      </div>

      <BoardTable board={board} />
      <Ticker board={board} />
      <Coverage board={board} />
    </>
  );
}

/**
 * The board's rendering, over `readBoard()`.
 *
 * This is presentation only: every number is a field `deriveBoard()` already computed from the one query. A row's
 * last-settlement cell is its own Basescan link; a seller name links to its card, and a card without an attributed
 * settlement says so rather than disappearing.
 */
export function StatusBadge({ status, verifiedOn }: { status: BoardRow["status"]; verifiedOn: string | null }) {
  return (
    <span
      className={`board-status board-status-${status}`}
      title={
        status === STATUS.verified
          ? `Our probe got a correct x402 payment challenge${verifiedOn ? ` on ${verifiedOn}` : ""}.`
          : "We could not check this host. That is our failure, not the seller's."
      }
    >
      {status}
      {status === STATUS.verified && verifiedOn ? <span className="board-status-date">{verifiedOn}</span> : null}
    </span>
  );
}

export function KingCard({ board }: { board: BoardView }) {
  const { king } = board;
  if (!king) {
    return (
      <section className="board-card board-king board-king-vacant" aria-labelledby="king-heading" data-source="settlements-index">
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
        <p className="board-bar-note">
          The dethrone bar fills as #2 approaches #1. With no king there is nothing to dethrone.
        </p>
      </section>
    );
  }

  const runnerUp = king.runnerUp;
  return (
    <section className="board-card board-king" aria-labelledby="king-heading" data-source="settlements-index">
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
          {king.settlementsInHour} {king.settlementsInHour === 1 ? "settlement" : "settlements"} ·{" "}
          {formatUsd(king.usdInHour)} · {king.buyersInHour} {king.buyersInHour === 1 ? "wallet" : "wallets"}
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

export function SprintCard({ board }: { board: BoardView }) {
  return (
    <section className="board-card board-sprint" aria-labelledby="sprint-heading" data-source="settlements-index">
      <div className="board-card-head">
        <h2 id="sprint-heading">Daily Sprint</h2>
        <span className="board-card-sub">since 00:00 UTC · resets in {formatCountdown(board.sprint.resetsInMs)}</span>
      </div>
      <p className="board-sprint-count" data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>{board.sprint.count}</p>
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
              <span className="board-sprint-num" data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
                {row.settlements} {row.settlements === 1 ? "settlement" : "settlements"} · {formatUsd(row.usd)} ·{" "}
                {row.buyers} {row.buyers === 1 ? "wallet" : "wallets"}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * The season (#633): a stored start date, one countdown, the board's own top ten, and the featured slot.
 *
 * The countdown is **rendered, not animated**: `remainingMs` is one value derived on the server from `board.now`,
 * and it changes when the page's normal poll re-runs the server component. There is no client interval and no
 * per-second state — a clock that ticks in the browser would be a second, unmeasured source of "now".
 *
 * The top ten is `board.season.topTen`, which is `topN(board.rows, 10)` — the same rows the table below renders, in
 * the same order. The season does not rank anything itself.
 */
export function SeasonCard({ board }: { board: BoardView }) {
  const season = board.season;
  if (!season) return null;

  const clockLabel = season.status === "live" ? "ends in" : season.status === "upcoming" ? "starts in" : "closed";
  const clockValue =
    season.status === "ended" ? formatUtc(season.endsAt) : formatLongCountdown(season.remainingMs);

  return (
    <section className="board-card board-season" aria-labelledby="season-heading" data-season-id={season.id} data-season-status={season.status} data-source="settlements-index">
      <div className="board-card-head">
        <h2 id="season-heading">
          <span aria-hidden="true">🏁</span> {season.name}
        </h2>
        <span className="board-card-sub">
          {season.status === "live" ? "seven-day seller race" : season.status === "upcoming" ? "opens soon" : "season closed"}
        </span>
      </div>

      <div className="board-reign board-season-clock" role="timer" aria-live="off">
        <span className="board-reign-label">{clockLabel}</span>
        <span className="board-season-clock-value">{clockValue}</span>
        {season.status === "live" ? <span className="board-reign-since">started {formatUtc(season.startsAt)}</span> : null}
      </div>

      <FeaturedSlot season={season} />

      <p className="board-season-prize">
        Prize: {season.prize}. <strong>No cash and no payout</strong> — the race is for the slot, not a pool.
      </p>

      <div className="board-season-standings">
        <div className="board-section-head">
          <h3>Top ten</h3>
          <span className="board-section-sub">the board&apos;s own ranking — same query, same rows, same order</span>
        </div>
        {season.topTen.length === 0 ? (
          <p className="board-note">
            No attributed settlement in this window, so the season has no ten to rank. That is the board&apos;s
            measurement, not a missing season.
          </p>
        ) : (
          <ol className="board-season-list">
            {season.topTen.map((row) => (
              <li key={row.host} className={row.rank === 1 ? "board-season-row board-season-row-leader" : "board-season-row"}>
                <span className="board-season-rank">{row.rank}</span>
                <a className="board-season-seller" href={`https://${row.host}`} rel="nofollow noopener">
                  {row.host}
                </a>
                <span className="board-season-num">
                  {row.settlements} {row.settlements === 1 ? "settlement" : "settlements"} · {formatUsd(row.usd)}
                </span>
              </li>
            ))}
          </ol>
        )}
        {season.topTen.length > 0 && season.topTen.length < 10 ? (
          <p className="board-note">
            Only {season.topTen.length} seller{season.topTen.length === 1 ? "" : "s"} had an attributed settlement in
            this window, so the list is shorter than ten. It is not padded.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function FeaturedSlot({ season }: { season: SeasonView }) {
  if (season.featured) {
    const { host, confirmed } = season.featured;
    const note = confirmed
      ? season.status === "ended"
        ? `${season.name} winner — featured slot`
        : "current featured slot holder"
      : `provisional ${season.name} winner — the slot is confirmed at the close`;
    return (
      <div className={confirmed ? "board-featured" : "board-featured board-featured-pending"}>
        <span className="board-featured-label">Featured slot</span>
        <a className="board-featured-host" href={`https://${host}`} rel="nofollow noopener">
          {host}
        </a>
        <span className="board-featured-note">{note}</span>
      </div>
    );
  }

  return (
    <div className="board-featured board-featured-open">
      <span className="board-featured-label">Featured slot</span>
      <span className="board-featured-note">
        {season.status === "ended"
          ? "The season closed with no ranked seller, so there is no winner to feature. The slot stays empty rather than naming one."
          : `Held by the ${season.name} winner at the close. It is not for sale and it carries no cash.`}
      </span>
    </div>
  );
}

export function BoardTable({ board }: { board: BoardView }) {
  return (
    <section className="board-section" aria-labelledby="board-heading">
      <div className="board-section-head">
        <h2 id="board-heading">The board</h2>
        <span className="board-section-sub">ranked by settlements in the last 24 hours</span>
      </div>

      {board.rows.length === 0 ? (
        <div className="board-empty">
          <p className="board-empty-count">{board.summary.attributed24h} attributed settlements in the last 24 hours</p>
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
            labelled <strong>{STATUS.noSettlement}</strong> on <Link href="/sellers">the seller list</Link> — that is a
            fact about our index, not about the seller.
          </p>
          <p className="board-note">
            <Link href="/method">How a settlement is attributed →</Link>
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
                <th scope="col">Wallets 24h</th>
                <th scope="col" title="Resources advertised. Shown, never ranked on: the order is settlements in the last 24 hours.">
                  Resources
                </th>
                <th scope="col">Last settlement</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {board.rows.map((row) => (
                <tr key={row.host}>
                  <td className="board-rank" data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
                    {row.rank}
                  </td>
                  <td data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
                    <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
                      {row.host}
                    </a>
                    <Link className="board-seller-card-link" href={sellerPath(row.payees[0])}>
                      card →
                    </Link>
                    {row.partnerApp ? (
                      <>
                        <span className="board-badge board-partner-badge" data-partner-app={row.partnerApp.cohort}>
                          {row.partnerApp.label}
                        </span>
                        <span className="board-route">{row.partnerApp.sharedPayersSentence}</span>
                      </>
                    ) : null}
                  </td>
                  <td data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
                    <span className="board-cat">{row.category}</span>
                    <span className="board-route">{row.route}</span>
                  </td>
                  <td data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
                    {row.priceBand}
                  </td>
                  <td className="board-num" data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
                    {row.settlements}
                    {row.heat ? (
                      <span className={`board-heat board-heat-${row.heat === "PARABOLIC" ? "hot" : "warm"}`}>
                        {row.heat === "PARABOLIC" ? "🚀 PARABOLIC" : "🔥 HEATING UP"}
                      </span>
                    ) : null}
                  </td>
                  <td className="board-num" data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
                    {row.buyers}
                  </td>
                  <td className="board-num board-dim" data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
                    {row.listings}
                  </td>
                  <td data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
                    <a className="board-tx" href={BASESCAN_TX(row.lastTx)} target="_blank" rel="noopener noreferrer">
                      {formatUtc(row.lastAt).slice(11, 19)} UTC · {formatAgo(board.now, row.lastAt)}
                    </a>
                  </td>
                  <td data-source="probe" data-captured-at={row.verifiedOn ?? PROBE_SNAPSHOT_DATE}>
                    <StatusBadge status={row.status} verifiedOn={row.verifiedOn} />
                    {/* #1616: the envelope class beside the seller's probe status, from a dated probe. */}
                    <SellerEnvelope host={row.host} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <SettlementCostSource className="board-note" />
    </section>
  );
}

export function Ticker({ board }: { board: BoardView }) {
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
    <li className={line.firstObservedHere ? "board-ticker-line board-first-blood" : "board-ticker-line"}>
      {line.firstObservedHere && line.firstObservedLabel ? (
        <p className="board-first-blood-banner">
          <span aria-hidden="true">🏆</span> {line.firstObservedLabel}
        </p>
      ) : null}
      <span className="board-bolt" aria-hidden="true">
        ⚡
      </span>
      <span className="board-ticker-payer">{line.payer ? shortAddress(line.payer) : "unreadable payer"}</span>
      <span className="board-ticker-verb">paid</span>
      <span className="board-ticker-amount" data-source="settlements-index" data-captured-at={new Date(line.at).toISOString().slice(0, 10)}>{formatUsd(line.amountUsd)}</span>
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
      <span className="board-prov">
        {line.provenance === "dev-loadgen"
          ? "our loadgen"
          : line.provenance === "our-probe"
            ? "our probe"
            : line.provenance === "operator-agent"
              ? "operator agent"
              : "unknown agent"}
      </span>
    </li>
  );
}

export function Coverage({ board }: { board: BoardView }) {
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
          <dd data-source="probe" data-captured-at={coverage.probeDate ?? PROBE_SNAPSHOT_DATE}>
            {coverage.probedSellers} hostnames with a Base payee answered our payment challenge on{" "}
            {coverage.probeDate ?? "an unrecorded date"}
            {/* #1616: the compatibility line beside the 402 count, with the v1 exception. */}
            <EnvelopeCompatibility compact />
          </dd>
        </div>
        <div>
          <dt>{STATUS.noSettlement}</dt>
          <dd data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
            {notOnBoard} of {coverage.probedSellers} — no transfer to their listed payee is in our index for this window
          </dd>
        </div>
        <div>
          <dt>Settlements indexed</dt>
          <dd data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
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
          <dd data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
            {index.unmatchedTotal} of {index.settlements} settlement{index.settlements === 1 ? "" : "s"} went to{" "}
            {index.unmatched.length} payee{index.unmatched.length === 1 ? "" : "s"} that no probed seller lists — they
            are counted, shown in the ticker, and cannot rank a seller we have no listing for.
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
          <dd data-source="settlements-index" data-captured-at={formatUtc(board.now).slice(0, 10)}>
            {index.settlements} settlement{index.settlements === 1 ? "" : "s"} by provenance: our loadgen{" "}
            {index.provenance["dev-loadgen"]}, our probe {index.provenance["our-probe"]}, operator agent{" "}
            {index.provenance["operator-agent"]}, unknown agent {index.provenance["unknown-agent"]}
          </dd>
        </div>
        <div>
          <dt>Not on this board</dt>
          <dd data-source="probe" data-captured-at={PROBE_SNAPSHOT_DATE}>
            {coverage.excluded.length} of the {coverage.probedSellers} probed hostnames list only a non-Base payee (
            {coverage.excluded.map((entry) => entry.host).join(", ") || "none"}), so this Base mainnet board cannot rank
            them.
          </dd>
        </div>
      </dl>
      {board.index.truncated ? (
        <p className="board-note">
          The index query returned its row limit, so these totals describe the most recent {index.settlements}{" "}
          settlement rows only — the window numbers are exact, the all-time totals are not.
        </p>
      ) : null}
    </section>
  );
}

/**
 * The method note above the board: the sentence, not a link to it.
 *
 * It also states the **scope** (#597): this board counts Base mainnet, and when testnet has activity the visitor is told how much, so "0 settlements" reads as
 * a fact about the network rather than as a broken product. The count is `null` when the testnet read failed, and the sentence then says nothing about it
 * rather than claiming zero.
 */
export function BoardMethodNote({ board, testnetSettled }: { board: BoardView; testnetSettled?: number | null }) {
  const showTestnet = typeof testnetSettled === "number" && testnetSettled > 0;
  return (
    <>
      <p className="board-summary">
        <Link href="/method">{BOARD_METHOD_SUMMARY}</Link>. The <strong>{board.summary.settlements24h}</strong> settlement
        {board.summary.settlements24h === 1 ? "" : "s"} our index recorded in the last 24 hours, of which{" "}
        <strong>{board.summary.attributed24h}</strong> of those settlements matched a probed seller.
      </p>
      <p className="board-summary board-scope">
        This board counts <strong>Base mainnet</strong> (<code>eip155:8453</code>).
        {showTestnet ? (
          <>
            {" "}
            <strong>{testnetSettled}</strong> settlement{testnetSettled === 1 ? "" : "s"} landed on Base Sepolia in the same window{" "}
            {testnetSettled === 1 ? "and is" : "and are"} deliberately excluded — testnet activity is not demand.
          </>
        ) : null}
      </p>
    </>
  );
}

/** A compact restatement for pages that are not the board. */
export function MethodNoteShort() {
  return (
    <p className="bs-callout">
      <strong>{BOARD_METHOD_SUMMARY}.</strong> {ATTRIBUTION_RULE}
    </p>
  );
}
