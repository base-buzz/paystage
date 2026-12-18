import Link from "next/link";
import {
  PROBE_SNAPSHOT_DATE,
  formatAgo,
  formatUtc,
  type MarketRow,
  type MarketView,
} from "@/lib/board-model";
import { MARKET_NOTE, marketCounts } from "@/lib/listings";
import { OPERATOR_RULE_DISCLOSURE } from "@/lib/market-operators";
import CENSUS from "@/lib/census.generated.json";
import SNAPSHOT from "@/lib/market-observatory.generated.json";
import R152_COVERAGE from "@/lib/r152-coverage.json";
import { organicForCommittedCapture, type OrganicFigures } from "@/lib/market-organic";
import { ReportedOrganicFigures } from "@/components/MarketObservatoryPanel";
import { marketSources } from "@/lib/listings";
import { X402ShareFigure } from "@/components/X402ShareFigure";
import { CoverageLabel } from "@/components/CoverageLabel";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { PAYABLE_INCOME, RANKING_POPULATION } from "@/lib/market-rankings";
import {
  COMMITTED_OBSERVATORY_COVERAGE,
  OBSERVATORY_INCOME_SOURCE_SENTENCE,
  OBSERVATORY_UNREAD_CHAINS_LABEL,
  indexPathCoverage,
  sellerCoverage,
} from "@/lib/network-coverage";

/** `$24,831.12` — income as the observatory publishes it, with its own source beside it. */
function money(value: number | null): string {
  if (value === null) return "unknown";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function count(value: number | null): string {
  if (value === null) return "unknown";
  return value.toLocaleString("en-US");
}

/** A share of a whole, to one decimal. A missing denominator is "not measured", never 0.0%. */
function share(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return "not measured";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

/**
 * **#1156: the one figure at the top of 402board.com a visitor can quote.**
 *
 * The page used to open on four populations and no single number. This is the payable-only countable income from the
 * committed observatory capture, with its own as-of date, window and population, and the board's own payee-join
 * coverage beside it. Every value is read from an artefact the market tab already loads — nothing here is typed:
 *
 *  - income, as-of, window and n come from `market-observatory.generated.json` / `market-rankings.ts`;
 *  - the coverage line is the same `withKnownPayee / ranked` join `MarketCoverage` publishes, because the board's
 *    sub-1% join is the reason a figure without its coverage is not quotable.
 *
 * The detailed caveats stay in the method note and `MarketCoverage` below the header: the number leads and the
 * limits follow it rather than replacing it.
 */
export function MarketHeadline({ market }: { market: MarketView }) {
  const { summary } = market;
  const joinCoverage = share(summary.withKnownPayee, summary.ranked);
  return (
    <section
      className="board-headline"
      aria-labelledby="market-headline-heading"
      data-board-headline
      data-figure="board.countableIncome"
      data-capture={SNAPSHOT.at}
      data-window-days={market.source.windowDays}
      data-n={RANKING_POPULATION.payableProviders}
      data-coverage={joinCoverage}
    >
      <div className="board-headline-lead">
        <h2 id="market-headline-heading" className="board-headline-kicker">
          Countable income
        </h2>
        <strong className="board-headline-number">
          ${Math.round(PAYABLE_INCOME.countedUsd).toLocaleString("en-US")}
        </strong>
        <span className="board-headline-caption">
          as of {SNAPSHOT.at} · reported by the {market.source.source} for payable x402 challenges
        </span>
      </div>
      <dl className="board-headline-facts">
        <div>
          <dt>Window</dt>
          <dd>{market.source.windowDays} days</dd>
        </div>
        <div>
          <dt>n</dt>
          <dd>
            {RANKING_POPULATION.payableProviders.toLocaleString("en-US")} payable providers (
            {RANKING_POPULATION.payableWithTransfer.toLocaleString("en-US")} with a transfer)
          </dd>
        </div>
        <div>
          <dt>Coverage</dt>
          <dd>
            {joinCoverage} of {summary.ranked.toLocaleString("en-US")} ranked host listings joinable to our index (
            {summary.withKnownPayee.toLocaleString("en-US")}) · listings captured {market.source.capturedOn}, probe payee map{" "}
            {PROBE_SNAPSHOT_DATE}
          </dd>
        </div>
      </dl>
      <p className="board-note board-headline-note">
        The income is source-reported and chain undocumented — not a chain-complete market total. The coverage is our
        probe&apos;s payee join, not the market&apos;s. The full method and limits are below.
      </p>
    </section>
  );
}

/**
 * **#926: the R152 coverage sweep, quoted rather than recomputed.**
 *
 * The sweep ran once on 2026-12-06 and counted the whole set — the operator's `docs/research/r152-the-full-sweep-and-the-prefix-bias.md`,
 * with the row counts in `docs/state/host-sweep-2026-12-06.json` (`sourceTotal`, `fetched`, `complete`). Those counts live in
 * `@/lib/r152-coverage.json` with that provenance, not in this file, because a count typed into board copy is the
 * failure `scripts/check-board-numbers.mjs` exists to catch (#board-traceable).
 *
 * The `5,113` is also the observatory `providers` figure in the capture this tab dates 2026-12-06, so the two dates agree.
 * The prefix samples R145/R150 estimated 1,450 and 1,130 sellers from the first 300 and 1,404 rows; the full set says
 * 2,361, because the list is ordered by operator size. That is why the block says "not a sample".
 */

/**
 * The market tab's default table (#598). Every figure comes from the committed listings snapshot; the last column is
 * the only one joined to our own `events` index, and it says `unknown` when no payee is known rather than `0`.
 */
/**
 * Two orders, both stated (#609). The default is the ranking fact — settlements in the window. The second is **networks**, which is an *association* and never
 * advice: a seller that accepts on five networks is not a better seller, it is a seller that accepts on five networks. The caption changes with the order so a
 * reader cannot mistake one for the other.
 */
/**
 * The three-second answer (#605): **has anything settled in the last hour?**
 *
 * Two states, never a spinner: "something did" names the sellers and when, and "nothing did" says so with the time of the check. An empty strip that means
 * silence is the failure this exists to prevent — a visitor must be able to tell quiet from broken.
 */
export function LastHourStrip({ market }: { market: MarketView }) {
  const { settledLastHour, hot } = market.summary;
  if (settledLastHour === 0) {
    return (
      <div className="board-last-hour board-last-hour-quiet">
        <strong>Nothing settled in the last hour</strong>
        <span>
          — in the settlements we can attribute, checked {new Date(market.now).toISOString().replace("T", " ").slice(0, 16)} UTC. Hosts we cannot attribute
          are not counted here, and that is a gap in our join, not a quiet market.
        </span>
      </div>
    );
  }
  return (
    <div className="board-last-hour">
      <strong>
        {settledLastHour} host{settledLastHour === 1 ? "" : "s"} settled in the last hour
      </strong>
      <span>
        {hot.map((seller) => (
          <span key={seller.host} className="board-last-hour-item">
            <a href={`/seller/${seller.host}`}>{seller.host}</a>
            {seller.lastAt ? ` · ${new Date(seller.lastAt).toISOString().slice(11, 16)} UTC` : ""}
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * **The race, stated as a race** (#631).
 *
 * A leaderboard without a leader is a table. This names who holds the last hour, by how much, and when their run began — the three things a seller needs to know
 * what passing them would take. When nobody has settled, it says that instead of rendering an empty crown, and it names the join's limitation every time.
 */
export function RaceStrip({ market }: { market: MarketView }) {
  const king = market.summary.king;
  if (!king) {
    return (
      <div className="board-race board-race-quiet">
        <strong>No leader</strong>
        <span>
          — nobody we can attribute has settled in the last hour, checked {new Date(market.now).toISOString().replace("T", " ").slice(0, 16)} UTC. A host whose payee
          we never recorded cannot take the lead here, which is a gap in our join rather than a quiet market.
        </span>
      </div>
    );
  }
  return (
    <div className="board-race">
      <strong>
        Leading: <a href={`/seller/${king.host}`}>{king.host}</a>
      </strong>
      <span>
        {king.settlementsLastHour} settlement{king.settlementsLastHour === 1 ? "" : "s"} in the last hour
        {king.runnerUp ? `, ${king.gap} ahead of ${king.runnerUp}` : ", with no runner-up"}
        {king.since ? ` · run began ${new Date(king.since).toISOString().slice(11, 16)} UTC` : ""}
      </span>
    </div>
  );
}

/** The page's reported/organic pair, read from the committed capture — never fetched at request time (#671). */
const COMMITTED_ORGANIC: OrganicFigures = organicForCommittedCapture(
  (SNAPSHOT as { income7dUsd: { countedUsd: number } }).income7dUsd.countedUsd,
  Number((SNAPSHOT as { window?: string }).window?.match(/\d+/)?.[0] ?? 7),
);

export function MarketTable({ market, order = "settlements" }: { market: MarketView; order?: "settlements" | "networks" }) {
  const rows =
    order === "networks"
      ? [...market.rows].sort((a, b) => b.networks.length - a.networks.length || (b.settlements7d ?? 0) - (a.settlements7d ?? 0)).slice(0, 25)
      : market.rows.slice(0, 25);
  return (
    <section className="board-section" aria-labelledby="market-heading">
      <div className="board-section-head">
        <h2 id="market-heading">The full host-listing table — ranked by transfers (7-day)</h2>
        {market.summary.operatorSummary ? (
          <span className="board-section-sub" style={{ display: "block" }}>
            <strong>{market.summary.operatorSummary.hostnames.toLocaleString("en-US")} hostnames</strong> ·{" "}
            <strong>{market.summary.operatorSummary.operators.toLocaleString("en-US")} operators</strong> — {OPERATOR_RULE_DISCLOSURE}. Largest:{" "}
            {market.summary.operatorSummary.top.map((o, i) => (
              <span key={o.operator}>
                {i > 0 ? " · " : ""}
                <code style={{ fontSize: 12 }}>{o.operator}</code> {o.hostnames} host{o.hostnames === 1 ? "" : "s"}
              </span>
            ))}
          </span>
        ) : null}
        <span className="board-section-sub" data-network-coverage="board.settlements" data-coverage-kind={COMMITTED_OBSERVATORY_COVERAGE.kind}>
          {order === "networks" ? (
            <>
              sorted by networks accepted — an association, not advice · {market.summary.marketSellers.toLocaleString("en-US")} settled host listings
            </>
          ) : (
            <>
              ranked by settlements in {market.source.windowDays} days · capture {market.source.capturedOn} ·{" "}
              <span data-figure="board.settledListings">{market.summary.marketSellers.toLocaleString("en-US")} settled host listings</span>
              {market.summary.excludedFromRanking ? (
                <>
                  {" "}
                  · {market.summary.excludedFromRanking} host listing{market.summary.excludedFromRanking === 1 ? "" : "s"} kept out of the ranking as a facilitator
                  settlement address
                </>
              ) : null}
            </>
          )}
        </span>
      </div>
      <p className="board-note">
        <strong>Network coverage.</strong> Settlements, wallets and income in this table are{" "}
        <strong>{COMMITTED_OBSERVATORY_COVERAGE.label}</strong> — {COMMITTED_OBSERVATORY_COVERAGE.statement}. The{" "}
        <strong>Networks</strong> column is what each host advertises, not the chain the transfers landed on; the{" "}
        <strong>Our index 7d</strong> column is <strong>{indexPathCoverage().label}</strong>. No figure in this table is
        a chain-complete market total. <strong>Wallets 7d</strong> is a count of distinct payer addresses, not buyers:
        R81 traced ax1&apos;s top payers on-chain: every one sent only to ax1, and none of the top four had
        received any USDC in the 24 hours before that read — pre-funded single-purpose wallets, which is why the
        column says wallets.
      </p>
      <p className="board-note" data-income-repeat-sentence>
        <strong>Income is per payee, not per host.</strong> {INCOME_REPEAT_WARNING}
      </p>
      <ReportedOrganicFigures figures={COMMITTED_ORGANIC} />
      <X402ShareFigure />
      <div className="board-table-wrap">
        <table className="board-table">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Host listing</th>
              <th scope="col" data-figure="board.settlements7d" title="The observatory's source-reported 7-day transfer field, chain undocumented — no per-chain split.">
                Settlements 7d
              </th>
              <th scope="col" data-figure="board.wallets7d" title="Distinct payer wallets in the observatory's source-reported, chain-undocumented 7-day window; a wallet is not a buyer.">
                Wallets 7d
              </th>
              <th scope="col" data-figure="board.income7d" title="The observatory's source-reported, chain-undocumented 7-day income count, not a chain-complete market total." data-network-coverage="board.income" data-coverage-kind={COMMITTED_OBSERVATORY_COVERAGE.kind}>
                Income 7d
              </th>
              <th scope="col" title="The networks the observatory reports for this host listing. Base mainnet is highlighted.">
                Networks
              </th>
              <th
                scope="col"
                title="Settlements in our own Base-mainnet events index in the same 7 days, joined by lower-cased payee. unknown means we have no payee for this host."
                data-figure="board.index7d"
                data-network-coverage="board.index"
                data-coverage-kind="base-only"
              >
                Our index 7d · Base only
              </th>
              <th scope="col">Checked</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <MarketRowView key={row.host} row={row} now={market.now} />
            ))}
          </tbody>
        </table>
      </div>
      <p className="board-note">{MARKET_NOTE}</p>
    </section>
  );
}

function MarketRowView({ row, now }: { row: MarketRow; now: number }) {
  return (
    <tr data-row-key={row.host}>
      <td className="board-rank">{row.rank}</td>
      <td>
        <a className="board-seller" href={`https://${row.host}`} rel="nofollow noopener">
          {row.host}
        </a>
        {row.name ? <span className="board-route">{row.name}</span> : null}
        {/*
          * Heat and first blood (#605 follow-up). Heat is **relative to this seller's own average hour** — three times its baseline and at least two
          * settlements — because an absolute threshold only ever badges the biggest sellers. First blood is the earliest settlement we can attribute, which is
          * where a new seller's story starts; both carry their measurement window in the tooltip, and neither is shown when we cannot attribute anything.
          */}
        {row.heat ? (
          <span
            className="board-badge"
            title={
              row.heat === "hot"
                ? "the last hour ran at more than 3x this host's average hour, from settlements we can attribute"
                : "the last hour ran above this host's average hour"
            }
          >
            {row.heat}
          </span>
        ) : null}
        {row.firstAt ? (
          <span className="board-route">first blood {new Date(row.firstAt).toISOString().slice(5, 16).replace("T", " ")} UTC</span>
        ) : null}
        {/*
          * The gap to the lead, on every row (#631 follow-up): a race a seller cannot see their position in is a scoreboard for spectators. `0` reads as
          * leading rather than "0 behind", and a row we cannot attribute says nothing — a fabricated distance would be worse than a blank.
          */}
        {row.behind !== null && row.behind !== undefined ? (
          <span className="board-route">
            {row.behind === 0 ? "leading the last hour" : `${row.behind} settlement${row.behind === 1 ? "" : "s"} behind the lead`}
          </span>
        ) : null}
        <span className="board-route">
          {row.provenance.length > 0 ? `listed via ${row.provenance.join(" + ")}` : "listing provenance not recorded"}
        </span>
      </td>
      <td className="board-num">{count(row.settlements7d)}</td>
      <td className="board-num">{count(row.payers7d)}</td>
      <td className="board-num">{money(row.income7dUsd)}</td>
      <td>
        {row.networks.length === 0 ? (
          <span className="board-dim">not recorded</span>
        ) : (
          <>
            {row.networks.map((network) => (
              <span key={network} className={network === "eip155:8453" ? "board-cat" : "board-dim"}>
                {network}
              </span>
            ))}
            <span className="board-dim" style={{ display: "block", fontSize: 10.5 }} title="Advertised networks only; the income figure is source-reported, chain undocumented.">
              {sellerCoverage(row.networks).label} advertised
            </span>
          </>
        )}
      </td>
      <td className="board-num">
        {row.indexed === null ? (
          <span className="board-dim" title="No payee for this host is in our probe, so our settlements cannot be joined to it.">
            unknown
          </span>
        ) : row.indexed.settlements === 0 ? (
          <span className="board-dim" title="We know this host's payee and recorded no settlement to it in the last 7 days.">
            0
          </span>
        ) : (
          <a
            className="board-tx"
            href={`https://basescan.org/tx/${row.indexed.lastTx}`}
            target="_blank"
            rel="noopener noreferrer"
            title={`Last of our recorded settlements: ${formatUtc(row.indexed.lastAt)}`}
          >
            {row.indexed.settlements} · {formatAgo(now, row.indexed.lastAt)}
          </a>
        )}
      </td>
      <td>
        {row.checkedAt ? <span className="board-dim">{formatUtc(Date.parse(row.checkedAt))}</span> : <span className="board-dim">unknown</span>}
      </td>
    </tr>
  );
}

/**
 * The market tab's method note. It names the source, the window and the capture date, and keeps the network scope
 * sentence (#597): our own index counts Base mainnet, and the testnet count is stated rather than silently excluded.
 */
export function MarketMethodNote({ market, testnetSettled }: { market: MarketView; testnetSettled?: number | null }) {
  const counts = marketCounts();
  const showTestnet = typeof testnetSettled === "number" && testnetSettled > 0;
  return (
    <>
      <p className="board-summary" data-market-scope>
        This tab ranks <strong>market host listings</strong>, not the hosts we probed:{" "}
        {counts.total.toLocaleString("en-US")} merged host listings in our {market.source.capturedOn} listings snapshot,
        of which <strong>{marketSources().observatory.toLocaleString("en-US")}</strong> came from the{" "}
        {market.source.source} — the rest are merged from other listings — and{" "}
        <strong>{SNAPSHOT.withTransfer.toLocaleString("en-US")}</strong> of the{" "}
        {SNAPSHOT.providers.toLocaleString("en-US")} hosts in the observatory&apos;s own capture on{" "}
        <strong>{SNAPSHOT.at}</strong> had a settlement in the last {market.source.windowDays} days. That figure and
        its date are read together from the capture (#746/#747), not carried from our older listings snapshot. A host
        listing is not a seller: the seller count is published above as distinct payees, with its sample and date. The
        count is a USDC transfer to the payee&apos;s payout address, <strong>source-reported, chain undocumented</strong> — the
        observatory&apos;s measurement, not ours, and it publishes no per-chain split. The source&apos;s own sentence for
        its 7-day income figure is &quot;{OBSERVATORY_INCOME_SOURCE_SENTENCE}&quot;; the unread chains are{" "}
        {OBSERVATORY_UNREAD_CHAINS_LABEL}. The figures on this tab are <strong>not</strong> a chain-complete market total.
      </p>
      <p className="board-summary board-scope">
        Our own index is still <strong>Base mainnet</strong> (<code>eip155:8453</code>) and is joined by payee where we
        know one.
        {showTestnet ? (
          <>
            {" "}
            <strong>{testnetSettled}</strong> settlement{testnetSettled === 1 ? "" : "s"} landed on Base Sepolia in the
            same window {testnetSettled === 1 ? "and is" : "and are"} deliberately excluded — testnet activity is not
            demand.
          </>
        ) : null}
      </p>
    </>
  );
}

/** What the join placed, and what it could not — a dropped row is counted, never silently lost. */
export function MarketCoverage({ market }: { market: MarketView }) {
  const { summary } = market;
  return (
    <section className="board-section board-coverage" aria-labelledby="market-coverage-heading">
      <div className="board-section-head">
        <h2 id="market-coverage-heading">What this tab covers</h2>
        <span className="board-section-sub">the limits are part of the measurement</span>
      </div>
      {/*
        #939: the market as four counted numbers, each derived from a committed artefact and carrying that
        artefact's own capture date. The numbers are the market's supply (accepts, concentration), its settled
        activity (payee transfers) and what our probe can join (coverage) — four different questions, so the
        four dates differ and each number says which date it is.
      */}
      <dl className="board-facts" data-market-four-numbers>
        <div data-metric="accepts" data-capture={CENSUS.at}>
          <dt>Accepts</dt>
          <dd>
            <strong>{count(CENSUS.supply.accepts)}</strong> accepts — items in the payee catalogue that name a
            payee · capture {CENSUS.at}
          </dd>
        </div>
        <div data-metric="payee-transfers" data-capture={SNAPSHOT.at}>
          <dt>Payee transfers</dt>
          <dd>
            <strong>{count(SNAPSHOT.income7dUsd.validity.countedTransfers)}</strong> settled transfers to payout
            addresses in the observatory&apos;s 7-day window (source-reported, chain undocumented), after its exclusions · capture{" "}
            {SNAPSHOT.at}
          </dd>
        </div>
        <div data-metric="coverage" data-capture={`${market.source.capturedOn} / ${PROBE_SNAPSHOT_DATE}`}>
          <dt>Coverage</dt>
          <dd>
            <strong>{share(summary.withKnownPayee, summary.ranked)}</strong> of{" "}
            {count(summary.ranked)} host listings are joinable to a payee (
            {count(summary.withKnownPayee)}) · listings captured {market.source.capturedOn}, probe payee map{" "}
            {PROBE_SNAPSHOT_DATE}
          </dd>
        </div>
        <div data-metric="concentration" data-capture={CENSUS.at}>
          <dt>Concentration</dt>
          <dd>
            <strong>{share(CENSUS.supply.topTenShare, 1)}</strong> top-10 share of accepts —{" "}
            {count(CENSUS.supply.topTenAccepts)} of {count(CENSUS.supply.accepts)} · capture {CENSUS.at}
          </dd>
        </div>
      </dl>
      <dl className="board-facts">
        <div>
          <dt>Market host listings</dt>
          <dd>
            {summary.marketSellers.toLocaleString("en-US")} host listings have a settlement in the observatory&apos;s
            7-day window, in our listings snapshot captured {market.source.capturedOn} — the table&apos;s population,
            not the current observatory capture dated above. All of them rank; the table above shows the top 25.
            These are host listings, not distinct payees — the distinct-payee seller count and its sample are
            published above.
          </dd>
        </div>
        <div>
          <dt>Joinable to our index</dt>
          <dd>
            {summary.withKnownPayee.toLocaleString("en-US")} of {summary.ranked.toLocaleString("en-US")} host listings
            have a payee our probe recorded, so our settlements can be attributed to them. The other{" "}
            {summary.withoutPayee.toLocaleString("en-US")} show <strong>unknown</strong> in the “Our index 7d” column —
            we do not print a zero for a join we never made.
          </dd>
        </div>
        <div>
          <dt>Our settlements, 7d</dt>
          <dd>
            {summary.indexSettlements7d.toLocaleString("en-US")} in the index ·{" "}
            {summary.indexAttributed7d.toLocaleString("en-US")} joined a market host by lower-cased payee ·{" "}
            {summary.indexDropped7d.toLocaleString("en-US")} did not. The dropped rows are counted here rather than
            silently omitted.
          </dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>
            {market.source.source} · window {market.source.windowDays} days · captured {market.source.capturedOn} ·
            generated {formatUtc(Date.parse(market.source.generatedAt))}. {market.source.definition}.
          </dd>
        </div>
      </dl>
      {/*
        #926: the four R152 counts, in one labelled block with the sweep's own date. "Not a sample" is the point
        of the row: the earlier seller estimates came from prefixes of a list ordered by operator size, and every
        one of them undercounted.
      */}
      <p className="board-note" data-r152-coverage>
        <strong>
          {R152_COVERAGE.sweep} coverage sweep — {R152_COVERAGE.date}.
        </strong>{" "}
        {count(R152_COVERAGE.counts.listed)} listed, {count(R152_COVERAGE.counts.reachable)} reachable,{" "}
        {count(R152_COVERAGE.counts.charging)} charging, {count(R152_COVERAGE.counts.sellers)} distinct payees —{" "}
        {R152_COVERAGE.label}. Every figure is a count from the same dated sweep of the whole listed set, not a
        prefix or an extrapolation.
      </p>
      {summary.truncated ? (
        <p className="board-note">
          The settlement read returned its row limit, so the join describes the most recent rows only.
        </p>
      ) : null}
      <p className="board-note">
        The probe&apos;s own 27–30 hosts are on <Link href="/?tab=probe">the probed-sample tab</Link>, with
        their own method note. The two populations are kept apart rather than blended.
      </p>
    </section>
  );
}
