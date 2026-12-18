"use client";

import { useState } from "react";

import { ArenaJoin } from "@/components/arena/ArenaJoin";
import { arenaSellerPath, formatDelta, splitLabel, usd, type Standing } from "@/lib/arena";
import { nzClock, nzZone } from "@/lib/arena-time";
import type { AchievementAward, CrownHold, SeasonRecord } from "@/lib/arena-social";

import { DeckColumn, type DeckControlId, type DeckTab } from "./DeckColumn";
import { DeckRow } from "./DeckRow";
import { DeckSocial } from "./DeckSocial";
import {
  LEADERBOARD_COUNTERS,
  SEASON_POINTS_TOTAL,
  SAMPLE_AS_OF,
  SAMPLE_AS_OF_SHORT,
  STANDING_SAMPLES,
} from "./mocks";

const CONTROLS: DeckControlId[] = ["split-down", "split-right", "expand", "close", "kebab"];

/**
 * The headline's type step, chosen by the number of digits it has to print.
 *
 * The 56px headline wrapped `12,480 pts` onto two lines inside a 297px card, and a seven-digit season total is wider
 * still. So the size is a function of the figure, not of a designer's hope: the text never wraps, and the step is
 * measured in the browser (`50px` prints the current 5-digit total at 283px of the card's 297px; `36px` prints a
 * 7-digit total at 258px). `data-total-size` is the contract the stylesheet reads, and the test pins the mapping.
 */
export type PointsTotalScale = "lg" | "md" | "sm" | "xs";

export function pointsTotalDigits(total: string): number {
  return total.replace(/\D/g, "").length;
}

export function pointsTotalScale(total: string): PointsTotalScale {
  const digits = pointsTotalDigits(total);
  if (digits >= 8) return "xs";
  if (digits === 7) return "sm";
  if (digits === 6) return "md";
  return "lg";
}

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
export interface LeaderboardColumnProps {
  /** The season total as it should read. A prop (not a constant read inside) so the 7-digit step is testable. */
  total?: string;
  /** The real ladder. Omitted only by the Lane A shell tests, which keep the sample rows. */
  standings?: Standing[];
  /** Read time for the real ladder's as-of stamp. */
  now?: number;
  /** Social-layer data (#636/#645/#677/#718) shown on the Rewards tab. */
  seasons?: readonly SeasonRecord[];
  currentSeasonId?: string;
  socialUnavailable?: boolean;
  socialReason?: string | null;
  crown?: CrownHold | null;
  awards?: readonly AchievementAward[];
}

export function LeaderboardColumn({
  total = SEASON_POINTS_TOTAL,
  standings,
  now,
  seasons = [],
  currentSeasonId,
  socialUnavailable = false,
  socialReason = null,
  crown = null,
  awards = [],
}: LeaderboardColumnProps) {
  const [view, setView] = useState<"traders" | "rewards">("traders");
  const real = standings !== undefined;
  const rows = standings ?? [];
  const asOf = now !== undefined ? `as of ${nzClock(now).slice(0, 5)} ${nzZone(now)}` : SAMPLE_AS_OF_SHORT;
  return (
    <DeckColumn
      id="leaderboard"
      title="Leaderboard"
      controls={CONTROLS}
      tabs={TABS}
      defaultTab="traders"
      onTab={(id) => setView(id === "rewards" ? "rewards" : "traders")}
      aside={
        <>
          <span className="deck-count-chip" data-window="7d" data-mock={real ? undefined : "true"}>
            n {real ? rows.length : STANDING_SAMPLES.length}
          </span>
          <span className="deck-asof" data-mock={real ? undefined : "true"}>
            {real ? asOf : SAMPLE_AS_OF_SHORT}
          </span>
        </>
      }
    >
      <div data-deck-panel="traders" hidden={view !== "traders"}>
      <section className="deck-boost" data-mock="true" data-window="7d">
        <span className="deck-live-chip">
          <span className="deck-live-dot" aria-hidden="true" />
          Live
        </span>
        <div className="deck-boost-head">
          <p className="deck-boost-label">Season 1 points</p>
          <p
            className="deck-boost-total"
            data-points-digits={pointsTotalDigits(total)}
            data-total-size={pointsTotalScale(total)}
          >
            {total}
          </p>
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

      <ArenaJoin />

      <p className="deck-standings-label">
        Standings <span>· 7d · {real ? asOf : SAMPLE_AS_OF}</span>
      </p>
      {real && rows.length === 0 ? (
        <p className="deck-empty">
          No seller has a labelled settlement in the 7-day window. The ladder is unknown, not zero.
        </p>
      ) : (
        <ol className="deck-row-list" aria-label={real ? "Standings" : "Standings (sample)"}>
          {real
            ? rows.map((row) => (
                <DeckRow
                  key={row.host}
                  href={arenaSellerPath(row.host)}
                  rank={String(row.rank)}
                  avatar={row.host}
                  primary={row.host}
                  secondary={`${row.settlements7d} settlement${row.settlements7d === 1 ? "" : "s"} · 7d`}
                  secondaryTitle={`${splitLabel(row.split)} — the tape behind this row sums to ${usd(row.usd7d)}`}
                  figures={[
                    { value: usd(row.usd7d), figure: "standing-usd-7d", className: "deck-figure--primary" },
                    {
                      value: row.deltaPct === null ? "—" : formatDelta(row.deltaPct),
                      tone: row.deltaPct === null ? "flat" : row.deltaPct > 0 ? "up" : row.deltaPct < 0 ? "down" : "flat",
                      figure: "standing-delta",
                    },
                  ]}
                  shape="circle"
                  label={`${row.host} — rank ${row.rank}, ${row.settlements7d} labelled settlements, ${usd(row.usd7d)} in the 7-day window`}
                  mock={false}
                />
              ))
            : STANDING_SAMPLES.map((row) => (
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
      )}
      </div>
      <div data-deck-panel="rewards" hidden={view !== "rewards"}>
        <DeckSocial
          seasons={seasons}
          currentSeasonId={currentSeasonId}
          unavailable={socialUnavailable}
          reason={socialReason}
          crown={crown}
          awards={awards}
        />
      </div>
    </DeckColumn>
  );
}
