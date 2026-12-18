import {
  ACHIEVEMENT_RULE,
  ARENA_CLASSES,
  CROWN_RULE,
  SOCIAL_RULE,
  achievementBadges,
  allTimeLadder,
  classLadders,
  rankComposition,
  seasonById,
  type AchievementAward,
  type ArenaSocialState,
  type CrownHold,
  type LadderRow,
  type SeasonRecord,
} from "@/lib/arena-social";

/**
 * The social layer on the deck (#636/#645/#677/#718).
 *
 * The deck rebuild (#1151) replaced the old panel below the board and left this layer off the live page, so the
 * classes, the all-time ladder and the join control disappeared even though their readers and tests stayed in the
 * tree. It lives in the Leaderboard column's Rewards tab: the standings are the season race, and this is the layer
 * that names how a developer without a settlement still competes.
 *
 * Everything here is read from the same `readArenaSocial()` call the page already owns, and a failed read prints
 * "unreadable" rather than an empty ladder that would read as nobody having played. The join control stays in the
 * Traders view so the top bar and the boost card's `#join` anchor land on a visible element.
 */
export interface DeckSocialProps {
  seasons?: readonly SeasonRecord[];
  currentSeasonId?: string;
  unavailable?: boolean;
  reason?: string | null;
  crown?: CrownHold | null;
  awards?: readonly AchievementAward[];
}

function LadderRows({ rows }: { rows: LadderRow[] }) {
  if (rows.length === 0) return null;
  return (
    <ol className="deck-social-rows" aria-label="Ladder rows">
      {rows.map((row) => (
        <li className="deck-social-row" key={row.handle}>
          <span className="deck-social-rank">{row.rank}</span>
          <span className="deck-social-handle">{row.handle}</span>
          <span className="deck-social-points">{row.points.toLocaleString("en-US")} pts</span>
          <span className="deck-social-composition">{rankComposition(row.rank, row.points, row.split)}</span>
        </li>
      ))}
    </ol>
  );
}

export function DeckSocial({
  seasons = [],
  currentSeasonId,
  unavailable = false,
  reason = null,
  crown = null,
  awards = [],
}: DeckSocialProps) {
  const state: ArenaSocialState = { seasons: [...seasons], awards };
  const current = currentSeasonId ? seasonById(state, currentSeasonId) : null;
  const ladders = classLadders(current);
  const allTime = allTimeLadder(state);
  const badges = achievementBadges(awards);
  const empty = unavailable
    ? `No points read${reason ? ` (${reason})` : ""}; the ladder is unreadable, not empty.`
    : "No point has been credited yet.";

  return (
    <section className="deck-social" aria-label="Arena social layer" data-deck-social>
      <div className="deck-social-head">
        <h3 className="deck-social-title">Social</h3>
        <p className="deck-social-kicker">
          Classes, the all-time ladder and permanent badges. Points only — no token, no prize pool, nothing for sale.
        </p>
      </div>

      {crown ? (
        <div className="deck-social-crown" data-deck-crown>
          <p className="deck-social-crown-line">
            <span className="deck-social-handle">{crown.handle}</span> holds the crown since{" "}
            <span>{crown.since}</span>
          </p>
          <p className="deck-social-note">{CROWN_RULE}</p>
        </div>
      ) : null}

      <div className="deck-social-block">
        <h4 className="deck-social-subtitle">Classes</h4>
        <ul className="deck-social-classes" aria-label="Arena classes">
          {ARENA_CLASSES.map((info) => {
            const ladder = ladders.find((entry) => entry.class === info.id);
            const rows = ladder?.rows ?? [];
            return (
              <li className="deck-social-class" key={info.id} data-class={info.id}>
                <div className="deck-social-classhead">
                  <span className="deck-social-classname">{info.label}</span>
                  <span className="deck-social-chip">{info.finite ? "badge" : `${rows.length} ranked`}</span>
                </div>
                <p className="deck-social-classnote">{info.note}</p>
                <LadderRows rows={rows} />
              </li>
            );
          })}
        </ul>
      </div>

      <div className="deck-social-block">
        <h4 className="deck-social-subtitle">All-time</h4>
        <p className="deck-social-note">
          All-time sums every season, including closed ones. A reset opens a new season and leaves this ladder
          unchanged.
        </p>
        {allTime.length === 0 ? <p className="deck-social-empty">{empty}</p> : <LadderRows rows={allTime} />}
      </div>

      <div className="deck-social-block">
        <h4 className="deck-social-subtitle">Achievements</h4>
        <p className="deck-social-note">{ACHIEVEMENT_RULE}</p>
        <ul className="deck-social-badges" aria-label="Achievements">
          {badges.map((badge) => (
            <li className="deck-social-badge" key={badge.achievement}>
              <span className="deck-social-badge-name">{badge.label}</span>
              <span className="deck-social-chip">
                {badge.awards.length === 0
                  ? "unearned"
                  : `${badge.awards.length} ${badge.awards.length === 1 ? "holder" : "holders"}`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <p className="deck-social-rule">{SOCIAL_RULE}</p>
      <p className="deck-social-foot">
        {unavailable ? "index unreadable" : `${seasons.length} season record(s)`} · read through the signed daily beacon
      </p>
    </section>
  );
}
