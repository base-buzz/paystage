"use client";

import { useState } from "react";

import { ArenaJoin } from "./ArenaJoin";
import { AsOf } from "./ArenaPanels";

import {
  ACHIEVEMENT_RULE,
  ARENA_BOUNTIES,
  ARENA_CLASSES,
  CROWN_CONSIDERATION,
  CROWN_RULE,
  LEAGUE_RULE,
  PLAYER_LEADERBOARD_BASIS,
  SOCIAL_RULE,
  achievementBadges,
  allTimeLadder,
  classLabel,
  classLadders,
  guildLadder,
  leagueLadders,
  previousSeason,
  rankComposition,
  seasonById,
  soloLadder,
  type AchievementAward,
  type AchievementBadge,
  type ArenaSocialState,
  type ClassLadder,
  type CrownHold,
  type GuildRow,
  type LadderRow,
  type LeagueLadder,
  type LeagueOrder,
  type SeasonRecord,
} from "@/lib/arena-social";

export type TabId = "leagues" | "solo" | "class" | "guild" | "achievements" | "all-time";

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: "leagues", label: "leagues" },
  { id: "solo", label: "solo" },
  { id: "class", label: "class" },
  { id: "guild", label: "guild" },
  { id: "achievements", label: "achievements" },
  { id: "all-time", label: "all-time" },
];

function RankRows({ rows, empty }: { rows: LadderRow[]; empty: string }) {
  if (rows.length === 0) return <p className="arena-social-empty">{empty}</p>;
  return (
    <ol className="arena-social-rows">
      {rows.map((row) => (
        <li className="arena-social-row" key={row.handle}>
          <span className="arena-rank">{row.rank}</span>
          <span className="arena-social-handle">{row.handle}</span>
          <span className="arena-social-class">{classLabel(row.class)}</span>
          <span className="arena-social-guild">{row.guild ?? "solo"}</span>
          <span className="arena-social-points">{row.points.toLocaleString("en-US")} pts</span>
          {/* #654: no rank renders without its composition. This is the one formatter every board shares. */}
          <span className="arena-social-composition">{rankComposition(row.rank, row.points, row.split)}</span>
        </li>
      ))}
    </ol>
  );
}

function ClassLadders({ ladders }: { ladders: ClassLadder[] }) {
  return (
    <div className="arena-social-classgrid">
      {ladders.map((ladder) => (
        <section className="arena-social-classcard" key={ladder.class} aria-label={`${ladder.label} ladder`}>
          <div className="arena-social-classhead">
            <h3 className="arena-social-classtitle">{ladder.label}</h3>
            <span className="arena-chip">{ladder.rows.length} ranked</span>
          </div>
          <p className="arena-social-classnote">
            {ARENA_CLASSES.find((entry) => entry.id === ladder.class)?.note ?? ""}
          </p>
          <RankRows rows={ladder.rows} empty="No player in this class has a point yet." />
        </section>
      ))}
    </div>
  );
}

function LeagueBoards({
  ladders,
  order,
  onOrder,
}: {
  ladders: LeagueLadder[];
  order: LeagueOrder;
  onOrder: (next: LeagueOrder) => void;
}) {
  return (
    <>
      <p className="arena-social-note">{LEAGUE_RULE}</p>
      <div className="arena-social-order" role="group" aria-label="League ranking">
        <span className="arena-social-order-label">rank by</span>
        <button
          type="button"
          className={order === "volume" ? "arena-social-order-btn arena-social-order-btn-active" : "arena-social-order-btn"}
          aria-pressed={order === "volume"}
          onClick={() => onOrder("volume")}
        >
          volume
        </button>
        <button
          type="button"
          className={order === "growth" ? "arena-social-order-btn arena-social-order-btn-active" : "arena-social-order-btn"}
          aria-pressed={order === "growth"}
          onClick={() => onOrder("growth")}
        >
          growth
        </button>
      </div>
      <div className="arena-social-classgrid arena-social-leaguegrid">
        {ladders.map((ladder) => (
          <section
            className="arena-social-classcard arena-social-leaguecard"
            key={ladder.league}
            aria-label={`${ladder.label} league board`}
          >
            <div className="arena-social-classhead">
              <h3 className="arena-social-classtitle">{ladder.label}</h3>
              <span className="arena-chip">{ladder.rows.length} ranked</span>
            </div>
            <p className="arena-social-classnote">{ladder.note}</p>
            {ladder.rows.length === 0 ? (
              <p className="arena-social-empty">No player in this band has a point yet.</p>
            ) : (
              <ol className="arena-social-rows">
                {ladder.rows.map((row) => (
                  <li className="arena-social-row arena-league-row" key={row.handle}>
                    <span className="arena-rank">{row.rank}</span>
                    <span className="arena-social-handle">{row.handle}</span>
                    <span className="arena-social-points">
                      {order === "growth"
                        ? row.growthPct === null || row.growthPct === undefined
                          ? "new"
                          : `${row.growthPct >= 0 ? "+" : ""}${row.growthPct}%`
                        : `${row.points.toLocaleString("en-US")} pts`}
                    </span>
                    <span className="arena-social-composition">
                      {rankComposition(row.rank, row.points, row.split)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

function AchievementBadges({ badges }: { badges: AchievementBadge[] }) {
  return (
    <>
      <p className="arena-social-note">{ACHIEVEMENT_RULE}</p>
      <div className="arena-social-classgrid arena-social-achievementgrid">
        {badges.map((badge) => (
          <section
            className="arena-social-classcard arena-achievement"
            key={badge.achievement}
            aria-label={`${badge.label} achievement`}
          >
            <div className="arena-social-classhead">
              <h3 className="arena-social-classtitle">
                <span aria-hidden="true">🏅</span> {badge.label}
              </h3>
              <span className="arena-chip">
                {badge.awards.length === 0
                  ? "unearned"
                  : `${badge.awards.length} ${badge.awards.length === 1 ? "holder" : "holders"}`}
              </span>
            </div>
            <p className="arena-social-classnote">{badge.note}</p>
            {badge.awards.length === 0 ? (
              <p className="arena-social-empty">No one has earned this yet.</p>
            ) : (
              <ul className="arena-achievement-holders">
                {badge.awards.map((award) => (
                  <li className="arena-achievement-holder" key={`${badge.achievement}-${award.handle}`}>
                    <span className="arena-social-handle">{award.handle}</span>
                    <span className="arena-achievement-date">{award.earnedOn}</span>
                    <span className="arena-achievement-evidence">{award.evidence}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </>
  );
}

function GuildRows({ guilds, empty }: { guilds: GuildRow[]; empty: string }) {
  if (guilds.length === 0) return <p className="arena-social-empty">{empty}</p>;
  return (
    <ol className="arena-social-rows">
      {guilds.map((row) => (
        <li className="arena-social-row" key={row.guild}>
          <span className="arena-rank">{row.rank}</span>
          <span className="arena-social-handle">{row.guild}</span>
          <span className="arena-social-class">
            {row.members} {row.members === 1 ? "member" : "members"}
          </span>
          <span className="arena-social-guild" />
          <span className="arena-social-points">{row.points.toLocaleString("en-US")} pts</span>
          <span className="arena-social-composition">{rankComposition(row.rank, row.points, row.split)}</span>
        </li>
      ))}
    </ol>
  );
}

function Bounties() {
  return (
    <div className="arena-social-bounties">
      <div className="arena-social-bountyhead">
        <h3 className="arena-social-classtitle">Bounties</h3>
        <span className="arena-chip">points only</span>
      </div>
      <p className="arena-social-note">
        A bounty is a scored task. The claim has to point at a verifiable event, and the reward is points on the
        ladders above.
      </p>
      <ul className="arena-bounty-list">
        {ARENA_BOUNTIES.map((bounty) => (
          <li className="arena-bounty" key={bounty.id}>
            <span className="arena-bounty-class">{classLabel(bounty.class)}</span>
            <span className="arena-bounty-title">{bounty.title}</span>
            <span className="arena-bounty-evidence">{bounty.evidence}</span>
            <span className="arena-bounty-points">{bounty.points} pts</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * #677: the crown. The holder and the date are derived from the settlement window on every read; the panel stores
 * nothing and offers no claim or defence control. A challenger overtakes by recording more points, and the page
 * says plainly that no consideration changes hands for the seat.
 */
function CrownPanel({ crown, unavailable }: { crown: CrownHold | null; unavailable: boolean }) {
  return (
    <section className="arena-social-bounties" aria-label="The crown" data-arena-crown>
      <div className="arena-social-bountyhead">
        <h3 className="arena-social-classtitle">
          <span aria-hidden="true">👑</span> The crown
        </h3>
        <span className="arena-chip">points only</span>
      </div>
      {crown ? (
        <p
          className="arena-social-note arena-crown-holder"
          data-crown-holder={crown.handle}
          data-crown-since={crown.since}
        >
          <span className="arena-social-handle">{crown.handle}</span> holds the crown since{" "}
          <span className="arena-crown-since">{crown.since}</span>
          <span aria-hidden="true"> · </span>
          <span className="arena-social-composition">{rankComposition(1, crown.points, crown.split)}</span>
        </p>
      ) : (
        <p className="arena-social-empty" data-crown-holder="">
          {unavailable
            ? "The crown is unreadable: the settlement window could not be read."
            : "No one holds the crown yet: no settlement has been recorded in this season's window."}
        </p>
      )}
      <p className="arena-social-note">{CROWN_RULE}</p>
      <p className="arena-social-note arena-crown-consideration" data-crown-consideration>
        {CROWN_CONSIDERATION}
      </p>
    </section>
  );
}

/**
 * The social section (#636) with the leagues and achievements added (#645).
 *
 * The tabs are one client component because switching a ladder is the only interaction. The data is computed on the
 * server and passed in, so the page still reads every figure from one `readArenaSocial()` call and a tab switch
 * cannot turn into a new query. Achievements are the exception: they are records from the committed ledger, not a
 * season derivation, which is exactly why a reset cannot move them.
 */
export function ArenaSocial({
  seasons,
  currentSeasonId,
  unavailable,
  reason,
  crown = null,
  awards = [],
  initialTab = "leagues",
  now,
}: {
  seasons: SeasonRecord[];
  currentSeasonId: string;
  unavailable: boolean;
  reason: string | null;
  /** #677: derived by `readArenaSocial()`; defaults empty so a test can render the unclaimed state. */
  crown?: CrownHold | null;
  /** The committed achievement ledger; defaults empty so a test can render the unearned state. */
  awards?: readonly AchievementAward[];
  /** Server render defaults to the leagues; a test can render each tab without a browser. */
  initialTab?: TabId;
  /** The render instant, so the social panel carries the same as-of stamp as every other panel. */
  now?: number;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const [leagueOrder, setLeagueOrder] = useState<LeagueOrder>("volume");
  const state: ArenaSocialState = { seasons, awards };
  const current = seasonById(state, currentSeasonId);
  const previous = current ? previousSeason(state, current.id) : null;
  const solo = soloLadder(current);
  const ladders = classLadders(current);
  const leagues = leagueLadders(current, { previous, order: leagueOrder });
  const guilds = guildLadder(current);
  const badges = achievementBadges(awards);
  const allTime = allTimeLadder(state);
  const earnedCount = badges.reduce((sum, badge) => sum + badge.awards.length, 0);

  const seasonLabel = current ? current.name : "no season";
  const empty = unavailable
    ? `No points read${reason ? ` (${reason})` : ""}; the ladder is unreadable, not empty.`
    : "No player has credited a beacon in this season.";

  return (
    <section
      className="arena-social"
      id="social"
      aria-label="Arena social layer"
      data-window={seasonLabel}
      data-arena-n={ARENA_BOUNTIES.length}
    >
      <div className="arena-social-head">
        <div>
          <h2 className="arena-social-title">Social</h2>
          <p className="arena-social-kicker">
            Three volume leagues score the same points. A class ladder ranks inside its class, a guild scores the sum
            of its members, and a finite discovery is a badge.
          </p>
          <p className="arena-social-kicker" data-count-basis="entries">
            {PLAYER_LEADERBOARD_BASIS}
          </p>
        </div>
        <span className="arena-chip arena-chip-season">{seasonLabel} · points</span>
      </div>

      {/* #677: the crown sits above the tabs, so the holder and the date are visible on every board. */}
      <CrownPanel crown={crown} unavailable={unavailable} />

      {/* #718: the join is a real control, and the rule is printed above the form rather than only in the route. */}
      <ArenaJoin />

      <div className="arena-social-tabs" role="tablist" aria-label="Social ladders">
        {TABS.map((entry) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            aria-controls={`arena-panel-${entry.id}`}
            id={`arena-tab-${entry.id}`}
            className={tab === entry.id ? "arena-social-tab arena-social-tab-active" : "arena-social-tab"}
            key={entry.id}
            onClick={() => setTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div
        className="arena-social-body"
        id={`arena-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`arena-tab-${tab}`}
      >
        {tab === "leagues" ? (
          <LeagueBoards ladders={leagues} order={leagueOrder} onOrder={setLeagueOrder} />
        ) : null}
        {tab === "solo" ? (
          <>
            <p className="arena-social-note">Every player with a point this season, ordered by points.</p>
            <RankRows rows={solo} empty={empty} />
          </>
        ) : null}
        {tab === "class" ? <ClassLadders ladders={ladders} /> : null}
        {tab === "guild" ? (
          <>
            <p className="arena-social-note">
              A guild competes on the sum of its members&apos; points; the member keeps their own row on the solo and
              class ladders.
            </p>
            <GuildRows guilds={guilds} empty={unavailable ? empty : "No guild has a member with a point yet."} />
          </>
        ) : null}
        {tab === "achievements" ? <AchievementBadges badges={badges} /> : null}
        {tab === "all-time" ? (
          <>
            <p className="arena-social-note">
              All-time sums every season, including closed ones. A reset opens a new season and leaves this ladder
              unchanged.
            </p>
            <RankRows rows={allTime} empty={unavailable ? empty : "No point has been credited yet."} />
          </>
        ) : null}
      </div>

      <Bounties />
      <p className="arena-social-rule">{SOCIAL_RULE}</p>
      <div className="arena-social-foot">
        <span>read through the signed daily beacon</span>
        <span>
          n {ARENA_BOUNTIES.length} bounties · n {TABS.length} social boards ·{" "}
          {unavailable ? "index unreadable" : `${seasons.length} season record(s)`} · {earnedCount} badge
          {earnedCount === 1 ? "" : "s"} earned
        </span>
        <AsOf now={now ?? Date.now()} window={seasonLabel} stale={unavailable} />
      </div>
    </section>
  );
}
