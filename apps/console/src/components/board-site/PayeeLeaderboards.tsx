import {
  LEADERBOARD_SWEEP_DATE,
  assertSharesCarryUnits,
  leaderboardCaveat,
  otherLeaderSentence,
  revenueLeaderboard,
  shareWithUnit,
  volumeLeaderboard,
  type PayeeLeaderboard,
} from "@/lib/market-payee-leaderboards";
import { formatCount, formatUsd, shortAddress } from "@/lib/market-payees";

/**
 * A share printed with its unit. The unit is required: `shareWithUnit` throws on an empty unit, so
 * this component cannot render a bare percentage even if a caller forgets the prop.
 */
export function ShareStat({
  label,
  share,
  unit,
  cut,
}: {
  label: string;
  share: number;
  unit: string;
  cut: 1 | 10;
}) {
  const text = shareWithUnit(share, unit);
  return (
    <span className="board-leaderboard-share" data-share-cut={cut} data-share-unit={unit}>
      <strong>{label}:</strong> {text}
    </span>
  );
}

function LeaderboardSection({ leaderboard }: { leaderboard: PayeeLeaderboard }) {
  const lb = leaderboard;
  const id = `${lb.dimension}-leaderboard-heading`;
  return (
    <section
      className="board-section board-leaderboard"
      aria-labelledby={id}
      data-payee-leaderboard={lb.dimension}
      data-leaderboard-unit={lb.shareUnit}
    >
      <div className="board-section-head">
        <h2 id={id}>{lb.heading}</h2>
        <span className="board-section-sub">
          one row per payee · capture {lb.captureDate} · sweep {LEADERBOARD_SWEEP_DATE}
        </span>
      </div>

      <p className="board-note" data-leaderboard-measure>
        {lb.measure}
      </p>

      <div className="board-leaderboard-shares" data-leaderboard-shares>
        <ShareStat label="Top-1 payee" share={lb.top1Share} unit={lb.shareUnit} cut={1} />
        <ShareStat label="Top-10 payees" share={lb.top10Share} unit={lb.shareUnit} cut={10} />
      </div>

      <p
        className="board-leaderboard-other"
        data-other-leader={lb.otherLeader.dimension}
        data-other-leader-address={lb.otherLeader.address}
        data-other-leader-rank={lb.otherLeader.rank}
        title={`${lb.otherLeader.dimension} leader: ${lb.otherLeader.address}`}
      >
        {otherLeaderSentence(lb)}
      </p>

      <div className="board-table-wrap">
        <table className="board-table" data-leaderboard-table={lb.dimension}>
          <colgroup>
            <col className="board-leaderboard-col-rank" />
            <col className="board-leaderboard-col-payee" />
            <col className="board-leaderboard-col-hosts" />
            <col className="board-leaderboard-col-value" />
          </colgroup>
          <caption className="board-caption">
            The top {formatCount(lb.rows.length)} payees by {lb.shareUnit}, one row per payee, from the{" "}
            {lb.captureDate} capture joined to the {LEADERBOARD_SWEEP_DATE} sweep. Every share names its unit.
          </caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Payee</th>
              <th scope="col" title="Hostnames whose primary payTo is this address. One payee can advertise many hosts.">
                Hosts
              </th>
              <th scope="col">{lb.valueColumn}</th>
            </tr>
          </thead>
          <tbody>
            {lb.rows.map((row) => (
              <tr key={row.address} data-leaderboard-rank={row.rank}>
                <td className="board-rank" data-source="observatory" data-captured-at={lb.captureDate}>
                  {row.rank}
                </td>
                <td data-source="observatory" data-captured-at={lb.captureDate}>
                  <span className="board-seller board-mono" title={row.address}>
                    {shortAddress(row.address)}
                  </span>
                </td>
                <td className="board-num" data-source="observatory" data-captured-at={lb.captureDate}>
                  {formatCount(row.hosts)}
                </td>
                <td className="board-num board-nowrap" data-source="observatory" data-captured-at={lb.captureDate}>
                  {lb.dimension === "revenue" ? formatUsd(row.value) : formatCount(row.value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The revenue leaderboard — income in USD, its own top-1/top-10 share, and the volume leader's rank here. */
export function RevenueLeaderboard() {
  return <LeaderboardSection leaderboard={revenueLeaderboard()} />;
}

/** The volume leaderboard — USDC transfers, its own top-1/top-10 share, and the revenue leader's rank here. */
export function VolumeLeaderboard() {
  return <LeaderboardSection leaderboard={volumeLeaderboard()} />;
}

/**
 * The two payee leaderboards side by side (#1133 / R334).
 *
 * Revenue and volume order the same payees differently enough that one table hides the other's leader,
 * so both are published with their own unit, their own top-1 and top-10 share, and the other ranking's
 * leader with its rank. They are printed separately and never blended into a score.
 */
export function PayeeLeaderboards() {
  return (
    <div data-payee-leaderboards>
      <p className="board-summary" data-payee-leaderboards-scope>
        Two payee leaderboards, one by revenue and one by volume — each heading names its unit, each prints its own
        top-1 and top-10 share with that unit beside the percentage, and each names the other ranking&apos;s leader and
        where that leader ranks. They are separate measurements, never combined into a blended score.
      </p>
      <div className="board-leaderboards">
        <RevenueLeaderboard />
        <VolumeLeaderboard />
      </div>
      <p className="board-note" data-leaderboard-caveat>
        {leaderboardCaveat()}
      </p>
    </div>
  );
}

/** Re-exported so a source-level caller can assert the rendered markup never carries a bare share. */
export { assertSharesCarryUnits };
