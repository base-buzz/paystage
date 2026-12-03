"use client";

import { useState } from "react";

import {
  ARENA_BOUNTIES,
  ARENA_CLASSES,
  JOIN_NOTICE,
  SOCIAL_RULE,
  allTimeLadder,
  classLabel,
  classLadders,
  guildLadder,
  seasonById,
  soloLadder,
  type ArenaSocialState,
  type ClassLadder,
  type GuildRow,
  type LadderRow,
  type SeasonRecord,
} from "@/lib/arena-social";

export type TabId = "solo" | "class" | "guild" | "all-time";

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: "solo", label: "solo" },
  { id: "class", label: "class" },
  { id: "guild", label: "guild" },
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
 * The social section (#636).
 *
 * The four tabs are one client component because switching a ladder is the only interaction. The data is computed on
 * the server and passed in, so the page still reads every figure from one `readArenaSocial()` call and a tab switch
 * cannot turn into a new query.
 */
export function ArenaSocial({
  seasons,
  currentSeasonId,
  unavailable,
  reason,
  initialTab = "solo",
}: {
  seasons: SeasonRecord[];
  currentSeasonId: string;
  unavailable: boolean;
  reason: string | null;
  /** Server render defaults to solo; a test can render each tab without a browser. */
  initialTab?: TabId;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const state: ArenaSocialState = { seasons };
  const current = seasonById(state, currentSeasonId);
  const solo = soloLadder(current);
  const ladders = classLadders(current);
  const guilds = guildLadder(current);
  const allTime = allTimeLadder(state);

  const seasonLabel = current ? current.name : "no season";
  const empty = unavailable
    ? `No points read${reason ? ` (${reason})` : ""}; the ladder is unreadable, not empty.`
    : "No player has credited a beacon in this season.";

  return (
    <section className="arena-social" id="social" aria-label="Arena social layer">
      <div className="arena-social-head">
        <div>
          <h2 className="arena-social-title">Social</h2>
          <p className="arena-social-kicker">
            Classes and guilds score the same points. A class ladder ranks inside its class, and a guild scores the sum
            of its members.
          </p>
        </div>
        <span className="arena-chip arena-chip-season">{seasonLabel} · points</span>
      </div>

      {/* #715: the join is stated, not implied. There is no public write path, so the page says so. */}
      <p className="arena-social-note arena-social-join" role="note" data-arena-join-notice>
        {JOIN_NOTICE}
      </p>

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
        <span>{unavailable ? "index unreadable" : `${seasons.length} season record(s)`}</span>
      </div>
    </section>
  );
}
