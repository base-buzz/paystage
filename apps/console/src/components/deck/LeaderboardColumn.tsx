"use client";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import {
  LEADERBOARD_COUNTERS,
  SEASON_POINTS_TOTAL,
  SAMPLE_AS_OF,
  STANDING_SAMPLES,
} from "./mocks";

const CONTROLS: DeckControlId[] = ["split-down", "split-right", "expand", "close", "kebab"];

const TABS: DeckTab[] = [
  { id: "traders", label: "Traders" },
  { id: "rewards", label: "Rewards" },
];

/**
 * Column 3 — LEADERBOARD (360px).
 *
 * The reference's `$1M COMP` slot keeps its shape and loses its lie: no prize we do not pay and no countdown to a
 * deadline that does not exist. The headline is the season's points total and the four boxes are real counters —
 * SETTLEMENTS · SELLERS · AGENTS · WINDOW. `Live` is bound to sample freshness in this lane and to the settlement
 * read in Lane B; it is never a decorative dot on a timer.
 */
export function LeaderboardColumn() {
  return (
    <DeckColumn
      id="leaderboard"
      title="Leaderboard"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="traders"
      aside={
        <>
          <span className="deck-count-chip" data-window="7d" data-mock="true">
            n {STANDING_SAMPLES.length}
          </span>
          <span className="deck-asof" data-mock="true">as of sample · 20:31 NZDT</span>
        </>
      }
    >
      <section className="deck-boost" data-mock="true" data-window="7d">
        <span className="deck-live-chip">
          <span className="deck-live-dot" aria-hidden="true" />
          Live
        </span>
        <div className="deck-boost-head">
          <p className="deck-boost-label">Season 1 points</p>
          <p className="deck-boost-total">{SEASON_POINTS_TOTAL}</p>
        </div>
        <div className="deck-counters">
          {LEADERBOARD_COUNTERS.map((counter) => (
            <span className="deck-counter" key={counter.label}>
              <b className="deck-counter-value">{counter.value}</b>
              <span className="deck-counter-label">{counter.label}</span>
            </span>
          ))}
        </div>
        <div className="deck-boost-foot">
          <a className="deck-join" href="#join">
            Join with a handle
          </a>
          <p className="deck-terms">
            Points only. No token, no prize pool, no payout. <a href="/terms">Terms</a>
          </p>
        </div>
      </section>

      <p className="deck-standings-label">
        Standings <span>· 7d · {SAMPLE_AS_OF}</span>
      </p>
      <ol className="deck-row-list" aria-label="Standings (sample)">
        {STANDING_SAMPLES.map((row) => (
          <DeckRow
            key={row.host}
            href="#leaderboard"
            rank={String(row.rank)}
            avatar={row.host}
            primary={row.host}
            secondary={`${row.points} · 7d`}
            figures={[
              { value: row.figure, figure: "standing-points-7d", className: "deck-figure--primary" },
              { value: `#${row.rank}`, tone: row.direction === "down" ? "down" : "flat", figure: "standing-rank" },
            ]}
            badge={`rank ${row.rank}`}
            shape="circle"
            label={`${row.host} — sample rank ${row.rank}, ${row.figure}`}
          />
        ))}
      </ol>
    </DeckColumn>
  );
}
