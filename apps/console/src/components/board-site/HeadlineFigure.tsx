import type { MarketView } from "@/lib/board-model";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_OBSERVATORY_COVERAGE } from "@/lib/network-coverage";
import { PAYEE_CLUSTERS, type PayeeClustersRecord } from "@/lib/payee-clusters";
import { INCOME_REPEAT_WARNING } from "@/lib/market-payees";
import { INFLOW_CAVEAT, INFLOW_LABEL } from "@/lib/market-inflow";
import { formatIncomeExclusion, wholeUsd } from "@/lib/non-receivable";
import { IncomeLargeValueCaveat } from "@/components/IncomeLargeValueCaveat";

/**
 * **The one quotable figure, at the top of the board (#1156), de-duplicated per payee (#1791).**
 *
 * The page used to open with four populations and no single number a stranger could quote. This
 * block puts one market figure first — the de-duplicated 7-day income, $705,049.51 on the
 * 2026-12-20 capture, printed rounded as $705,050 — and carries the four things a number needs to
 * be quoted honestly: its **as-of** capture date, its **window**, its **n** (the host listings
 * with a receivable payee and the provider population they came from), and its **coverage** (how
 * much of the provider population has a receivable payee, plus how much of the ranked set our
 * Base-mainnet payee map can join). The full caveats and the method remain below.
 *
 * Why the deduplicated figure and not the observatory's `income7dCounted` (#1791 / R726):
 * `income7dUsd` is the payee's own 7-day USDC inflow repeated on every host that shares the
 * payee, so summing hosts (the observatory's own aggregate) counts a seller once per hostname.
 * The payee-cluster artefact collapses each payee's identical value to one figure. Every value
 * here is read from that committed artefact or the live market join; nothing is typed.
 */
export interface HeadlineExcludedHost {
  host: string;
  payees: string[];
  incomeUsd: number;
}

export interface HeadlineIncomeSnapshot {
  at: string;
  window: string;
  providers: number;
  withPayee: number;
  incomeUsd: number;
  /** #1788 / R725: the non-receivable income left out of `incomeUsd`, and the rows that carried it. */
  excludedUsd?: number;
  rawHostSumUsd?: number;
  excludedShareOfRawSum?: number | null;
  excludedHosts?: HeadlineExcludedHost[];
}

/** The headline's inputs, derived from the committed payee-cluster artefact. */
export function headlineIncomeSnapshot(
  record: PayeeClustersRecord = PAYEE_CLUSTERS,
  window = "7 days",
): HeadlineIncomeSnapshot {
  return {
    at: record.source.volume.at,
    window,
    providers: record.population.volumeRows,
    withPayee: record.population.hostsWithReceivablePayee,
    incomeUsd: record.income7dUsd.totalUsd,
    excludedUsd: record.income7dUsd.excludedUsd,
    rawHostSumUsd: record.income7dUsd.rawHostSumUsd,
    excludedShareOfRawSum: record.income7dUsd.excludedShareOfRawSum,
    excludedHosts: record.excluded,
  };
}

const SNAPSHOT = headlineIncomeSnapshot();

function count(value: number): string {
  return value.toLocaleString("en-US");
}

function usd(value: number): string {
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

function share(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return "not measured";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

/** `7 days` → `7-day` for the headline sentence; the date string itself is still printed beside it. */
function windowPhrase(window: string): string {
  const match = /^(\d+)\s*days?$/i.exec(window.trim());
  return match ? `${match[1]}-day` : window;
}

export function HeadlineFigure({
  market,
  snapshot = SNAPSHOT,
}: {
  market: MarketView;
  snapshot?: HeadlineIncomeSnapshot;
}) {
  const income = snapshot.incomeUsd;
  const providerCoverage = share(snapshot.withPayee, snapshot.providers);
  const joinCoverage = share(market.summary.withKnownPayee, market.summary.ranked);
  const excludedHosts = snapshot.excludedHosts ?? [];
  const hasExclusion =
    typeof snapshot.excludedUsd === "number" &&
    snapshot.excludedUsd > 0 &&
    typeof snapshot.rawHostSumUsd === "number" &&
    excludedHosts.length > 0;

  return (
    <section
      className="board-headline"
      aria-labelledby="headline-heading"
      data-headline-figure
      data-capture={snapshot.at}
      data-window={snapshot.window}
      data-n={snapshot.withPayee}
      data-coverage={joinCoverage}
    >
      <p className="board-headline-kicker" id="headline-heading">
        The market in one number
      </p>
      <p className="board-headline-number" data-headline-number>
        {usd(income)}
      </p>
      <p className="board-headline-label">
        de-duplicated {INFLOW_LABEL} across payees in the observatory&apos;s {windowPhrase(snapshot.window)} window
      </p>
      {hasExclusion ? (
        <div className="board-headline-excluded" data-income-exclusion>
          <p data-income-exclusion-line>
            {formatIncomeExclusion({
              totalUsd: income,
              excludedUsd: snapshot.excludedUsd as number,
              rawSumUsd: snapshot.rawHostSumUsd as number,
              excludedShareOfRawSum: snapshot.excludedShareOfRawSum ?? null,
              excludedHosts,
            })}
          </p>
          <ul className="board-headline-excluded-list" data-income-excluded-list>
            {excludedHosts.map((row) => (
              <li key={row.host} data-excluded-host={row.host}>
                <strong>{row.host}</strong> {wholeUsd(row.incomeUsd)} — non-receivable payee, excluded from the total above
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <dl className="board-headline-facts">
        <div>
          <dt>As of</dt>
          <dd data-headline-asof>{snapshot.at}</dd>
        </div>
        <div>
          <dt>Window</dt>
          <dd data-headline-window>{snapshot.window}</dd>
        </div>
        <div>
          <dt>n</dt>
          <dd data-headline-n>
            <strong>{count(snapshot.withPayee)}</strong> host listings with a receivable payee
            <span className="board-headline-sub">across {count(snapshot.providers)} providers</span>
          </dd>
        </div>
        <div>
          <dt>Coverage</dt>
          <dd data-headline-coverage>
            <strong>{providerCoverage}</strong> of providers had a receivable payee
            <span className="board-headline-sub">
              Our Base-mainnet index joins <strong>{joinCoverage}</strong> of ranked host listings (
              {count(market.summary.withKnownPayee)} of {count(market.summary.ranked)})
            </span>
          </dd>
        </div>
      </dl>
      <p className="board-headline-network">
        <CoverageLabel
          id="board.income"
          coverage={COMMITTED_OBSERVATORY_COVERAGE}
          compact
          style={{ opacity: 1 }}
        />
      </p>
      <p className="board-headline-caveat" data-income-repeat-sentence data-inflow-caveat>
        <strong>Each payee&apos;s income is counted once.</strong> {INFLOW_CAVEAT}. {INCOME_REPEAT_WARNING} This figure
        de-duplicates at the payee cluster; a host sum would count one seller per hostname. The window is the
        observatory&apos;s, not our Base-mainnet index. <a href="#market-scope">Caveats below</a> ·{" "}
        <a href="/method">method note</a>.
      </p>
      <IncomeLargeValueCaveat className="board-headline-caveat" />
    </section>
  );
}
