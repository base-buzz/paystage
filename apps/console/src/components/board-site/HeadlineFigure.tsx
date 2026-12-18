import SNAPSHOT_JSON from "@/lib/market-observatory.generated.json";
import type { MarketView } from "@/lib/board-model";
import { CoverageLabel } from "@/components/CoverageLabel";
import { COMMITTED_OBSERVATORY_COVERAGE } from "@/lib/network-coverage";

/**
 * **The one quotable figure, at the top of the board (#1156).**
 *
 * The page used to open with four populations and no single number a stranger could quote. This
 * block puts one market figure first — the observatory's counted 7-day income — and carries the
 * four things a number needs to be quoted honestly: its **as-of** capture date, its **window**,
 * its **n** (the host listings with a transfer and the provider population they came from), and
 * its **coverage** (how much of the provider population had a transfer, plus how much of the
 * ranked set our Base-mainnet payee map can join). The full caveats and the method remain below,
 * where they explain the number instead of replacing it.
 *
 * Every value is read from a committed artefact (`market-observatory.generated.json`) or from the
 * live market join already rendered further down; nothing here is typed into the sentence.
 */
export interface HeadlineSnapshot {
  at: string;
  window: string;
  providers: number;
  withTransfer: number;
  income7dUsd: {
    countedUsd: number;
    validity?: {
      countedTransfers?: number;
      excludedCount?: number;
      flaggedCount?: number;
    } | null;
  };
}

const SNAPSHOT = SNAPSHOT_JSON as unknown as HeadlineSnapshot;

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
  snapshot?: HeadlineSnapshot;
}) {
  const income = snapshot.income7dUsd.countedUsd;
  const providerCoverage = share(snapshot.withTransfer, snapshot.providers);
  const joinCoverage = share(market.summary.withKnownPayee, market.summary.ranked);

  return (
    <section
      className="board-headline"
      aria-labelledby="headline-heading"
      data-headline-figure
      data-capture={snapshot.at}
      data-window={snapshot.window}
      data-n={snapshot.withTransfer}
      data-coverage={joinCoverage}
    >
      <p className="board-headline-kicker" id="headline-heading">
        The market in one number
      </p>
      <p className="board-headline-number" data-headline-number>
        {usd(income)}
      </p>
      <p className="board-headline-label">
        counted income across the x402 market in the observatory&apos;s {windowPhrase(snapshot.window)} window
      </p>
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
            <strong>{count(snapshot.withTransfer)}</strong> host listings with a transfer
            <span className="board-headline-sub">across {count(snapshot.providers)} providers</span>
          </dd>
        </div>
        <div>
          <dt>Coverage</dt>
          <dd data-headline-coverage>
            <strong>{providerCoverage}</strong> of providers had a transfer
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
      <p className="board-headline-caveat">
        Observatory-reported income after its exclusions; the window is the observatory&apos;s, not our
        Base-mainnet index. <a href="#market-scope">Caveats below</a> · <a href="/method">method note</a>.
      </p>
    </section>
  );
}
