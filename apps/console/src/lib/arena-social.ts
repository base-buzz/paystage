/**
 * The Arena's social layer (#636): classes, guilds, seasons and the all-time tab.
 *
 * Three rules this module exists to keep:
 *
 *  1. **Points only.** A season score is an integer a player credited through the signed daily beacon or a
 *     scored task. There is no prize, no payout and no wallet field here; a bounty pays points and nothing else.
 *  2. **A class ladder ranks within a class.** A player belongs to exactly one of `ARENA_CLASSES`, so a developer
 *     who has never settled a payment still has a ladder they can lead. A player with no roster entry is
 *     unranked rather than defaulted into `Prober`.
 *  3. **All-time is an append-only sum over season records.** A season reset closes the current record and appends
 *     a new one. Nothing is deleted, so the all-time ladder cannot move at a reset.
 *
 * The module is pure and has no server imports: the page and its test both call these functions directly, and the
 * beacon read lives in `arena-social-source.ts`.
 *
 * #654: every score carries its composition. A score row resolves to `external`, `self-funded` or `unknown`, and the
 * points it contributes are summed into a `Split` that travels with the row through every ladder. The label never
 * filters, sorts or excludes: points are the only order, and the split is what a reader sees beside them.
 */
import {
  addSplit,
  emptySplit,
  normaliseProvenance,
  splitTotal,
  type Provenance,
  type Split,
} from "@/lib/arena-provenance";

export {
  rankComposition,
  splitLabel,
  splitTotal,
  type Provenance,
  type Split,
} from "@/lib/arena-provenance";

export type ArenaClass = "prober" | "settler" | "cartographer" | "fixer";

export interface ArenaClassInfo {
  id: ArenaClass;
  label: string;
  /** The ladder a player can lead without spending anything. */
  note: string;
  /**
   * A finite class is earned by a one-off discovery event (#645). It is not ranked every season: once the directory
   * is indexed there is no new map to make, so a ladder would decay to zero. Finite classes render as achievements.
   */
  finite: boolean;
}

export const ARENA_CLASSES: readonly ArenaClassInfo[] = [
  { id: "prober", label: "Prober", note: "probes a seller and records what the endpoint answers", finite: false },
  { id: "settler", label: "Settler", note: "makes a real x402 payment and leaves the receipt", finite: false },
  { id: "cartographer", label: "Cartographer", note: "maps a seller, its payee and the network it accepts", finite: true },
  { id: "fixer", label: "Fixer", note: "finds a broken listing or claim and records the evidence", finite: false },
] as const;

const CLASS_IDS = new Set<string>(ARENA_CLASSES.map((entry) => entry.id));

export function isArenaClass(value: unknown): value is ArenaClass {
  return typeof value === "string" && CLASS_IDS.has(value);
}

export function classLabel(value: ArenaClass | null): string {
  if (!value) return "unranked";
  return ARENA_CLASSES.find((entry) => entry.id === value)?.label ?? "unranked";
}

/** A class is a closed vocabulary. A value that is not one of the four is `null`, never a guess. */
export function normaliseClass(value: unknown): ArenaClass | null {
  return isArenaClass(value) ? value : null;
}

/**
 * A guild is a lowercase slug because it is an identifier, not a place to put a sentence. `null` means the player
 * competes solo and on their class ladder only.
 */
export function normaliseGuild(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (slug.length < 2 || slug.length > 32) return null;
  return slug;
}

export interface RosterEntry {
  handle: string;
  class: ArenaClass | null;
  guild: string | null;
}

/** The registry is the only place a player is given a class or a guild; a beacon row never carries either. */
export type Roster = readonly RosterEntry[];

export function rosterByHandle(entries: Roster = []): Map<string, RosterEntry> {
  const byHandle = new Map<string, RosterEntry>();
  for (const entry of entries) {
    const handle = entry.handle.trim();
    if (handle.length === 0) continue;
    byHandle.set(handle, {
      handle,
      class: normaliseClass(entry.class),
      guild: normaliseGuild(entry.guild),
    });
  }
  return byHandle;
}

export interface SeasonWindow {
  id: string;
  name: string;
  /** UTC `YYYY-MM-DD`, inclusive. */
  startsOn: string;
  /** UTC `YYYY-MM-DD`, inclusive; `null` while the season is open. */
  endsOn: string | null;
}

/** Season 1 opens on the day the arena was split onto its own property; the next window is appended at a reset. */
export const ARENA_SEASON_WINDOWS: readonly SeasonWindow[] = [
  { id: "season-1", name: "Season 1", startsOn: "2026-12-02", endsOn: null },
] as const;

/** Rows dated before the first known season still count toward all-time; they are not silently dropped. */
export const PRE_SEASON_ID = "pre-season";
const PRE_SEASON_NAME = "Before season 1";

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDay(day: unknown): day is string {
  if (typeof day !== "string" || !DAY_PATTERN.test(day)) return false;
  return !Number.isNaN(Date.parse(`${day}T00:00:00.000Z`));
}

/** The season a UTC day belongs to. A day after the last known start belongs to that season until a reset appends one. */
export function seasonIdForDay(day: string, windows: readonly SeasonWindow[] = ARENA_SEASON_WINDOWS): string {
  if (!isValidDay(day)) return PRE_SEASON_ID;
  const ordered = [...windows].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  if (ordered.length === 0) return PRE_SEASON_ID;
  const started = ordered.filter((window) => window.startsOn <= day);
  if (started.length === 0) return PRE_SEASON_ID;
  return started[started.length - 1]!.id;
}

/** One row of `arena_beacons`; the only real input to the season points. */
export interface BeaconRow {
  player: string;
  day: string;
  points: number;
  /**
   * #654: the provenance of the settlement that credited these points. The current table has no such column, so
   * this is optional; an absent or unrecognised value resolves to `unknown`, never to a zero on either side.
   */
  provenance?: Provenance | string | null;
}

export interface PlayerSeasonScore {
  handle: string;
  points: number;
  /** The same points, split by provenance. `splitTotal(split)` is always `points`. */
  split: Split;
  class: ArenaClass | null;
  guild: string | null;
}

export interface SeasonRecord {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string | null;
  /** A closed record stays in `seasons`; that is what makes all-time survive a reset. */
  closed: boolean;
  scores: PlayerSeasonScore[];
}

export interface ArenaSocialState {
  seasons: SeasonRecord[];
  /**
   * The achievement ledger (#645). It is not a season record: `resetSeason()` carries it forward untouched, which
   * is what makes an earned badge permanent while the league boards reset.
   */
  awards?: readonly AchievementAward[];
}

export interface LadderRow {
  rank: number;
  handle: string;
  points: number;
  /** The points split by provenance: what `rankComposition()` prints beside every rank. */
  split: Split;
  class: ArenaClass | null;
  guild: string | null;
  /** Only present on the growth cut of a league board: percentage change vs the previous season, or `null` for new. */
  growthPct?: number | null;
}

export interface ClassLadder {
  class: ArenaClass;
  label: string;
  rows: LadderRow[];
}

export interface GuildRow {
  rank: number;
  guild: string;
  points: number;
  /** The sum of the members' splits; a guild inherits the composition, it does not re-attribute it. */
  split: Split;
  members: number;
}

function withRanks(rows: Array<Omit<LadderRow, "rank">>): LadderRow[] {
  return [...rows]
    .sort((a, b) => b.points - a.points || a.handle.localeCompare(b.handle))
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

function normalisePoints(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return value;
}

/** A beacon handle is the player's chosen name; reject the shapes that would turn a ladder into a wallet or contact list. */
function normaliseHandle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const handle = value.trim();
  if (handle.length < 2 || handle.length > 32) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*[A-Za-z0-9]$/.test(handle)) return null;
  if (handle.includes("@") || handle.includes(":")) return null;
  if (/^0x[0-9a-fA-F]{40}$/.test(handle)) return null;
  return handle;
}

/**
 * Build the season records from beacon rows.
 *
 * Every valid row is kept: a duplicate `(player, day)` is impossible in the table, so a sum is exact. Rows whose
 * day is outside a known window are assigned to the latest started season (or the pre-season record before the
 * first), which means a reset never makes a point disappear from all-time.
 */
export function buildSeasonRecords(
  rows: readonly BeaconRow[],
  roster: Roster = [],
  windows: readonly SeasonWindow[] = ARENA_SEASON_WINDOWS,
): SeasonRecord[] {
  const byHandle = rosterByHandle(roster);
  const ordered = [...windows].sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  const totals = new Map<string, Split>();
  const seenPreSeason = { value: false };

  for (const row of rows) {
    const handle = normaliseHandle(row.player);
    const pointsValue = normalisePoints(row.points);
    if (!handle || pointsValue === null || !isValidDay(row.day)) continue;
    const seasonId = seasonIdForDay(row.day, ordered);
    if (seasonId === PRE_SEASON_ID) seenPreSeason.value = true;
    const key = `${seasonId}\n${handle}`;
    const split = totals.get(key) ?? emptySplit();
    // #654: every valid row resolves to one label; an absent or invalid one is `unknown`, never a silent zero.
    const provenance = normaliseProvenance(row.provenance);
    if (provenance === "external") split.external += pointsValue;
    else if (provenance === "self-funded") split.selfFunded += pointsValue;
    else split.unknown += pointsValue;
    totals.set(key, split);
  }

  const records: SeasonRecord[] = [];
  if (seenPreSeason.value) {
    records.push({ id: PRE_SEASON_ID, name: PRE_SEASON_NAME, startsOn: "", endsOn: null, closed: true, scores: [] });
  }
  for (const window of ordered) {
    records.push({
      id: window.id,
      name: window.name,
      startsOn: window.startsOn,
      endsOn: window.endsOn,
      closed: window.endsOn !== null,
      scores: [],
    });
  }

  const byId = new Map(records.map((record) => [record.id, record]));
  for (const [key, split] of totals) {
    const [seasonId, handle] = key.split("\n");
    const record = byId.get(seasonId!);
    if (!record) continue;
    const entry = byHandle.get(handle!);
    record.scores.push({
      handle: handle!,
      // The total is the split, not a second sum: `splitTotal(split) === points` by construction.
      points: splitTotal(split),
      split,
      class: entry?.class ?? null,
      guild: entry?.guild ?? null,
    });
  }
  for (const record of records) record.scores.sort((a, b) => a.handle.localeCompare(b.handle));
  return records;
}

/** The season a page should label as current: the latest record whose start is not in the future. */
export function currentSeasonId(
  seasons: readonly SeasonRecord[],
  today: string,
  windows: readonly SeasonWindow[] = ARENA_SEASON_WINDOWS,
): string {
  const source: readonly { id: string; startsOn: string }[] = seasons.length > 0 ? seasons : windows;
  const pool = source.map((season) => ({ id: season.id, startsOn: season.startsOn }));
  const started = pool.filter((season) => season.startsOn <= today).sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  if (started.length > 0) return started[started.length - 1]!.id;
  return pool[0]?.id ?? PRE_SEASON_ID;
}

export function seasonById(state: ArenaSocialState, id: string): SeasonRecord | null {
  return state.seasons.find((season) => season.id === id) ?? null;
}

/**
 * #677: the crown is the top of the current season ladder, derived from the recorded beacon rows.
 *
 * There is no stored holder and no grant: the seat belongs to whoever the ladder puts at rank 1 on this read, and
 * a later row that overtakes changes it on the next read. `since` is the first day of the holder's current run at
 * the top, recovered from the same daily rows rather than stored as a date of investiture.
 */
export interface CrownHold {
  handle: string;
  points: number;
  /** The same points split by provenance, with the same vocabulary as every ladder row. */
  split: Split;
  /** UTC `YYYY-MM-DD` of the first day in the holder's current run at the top. */
  since: string;
  /** UTC `YYYY-MM-DD` of the latest day in the window that recorded a settlement. */
  asOf: string;
  /** The player displaced at the start of this run, or `null` when this is the first holder in the window. */
  previousHandle: string | null;
}

/** The crown's one-line rule, printed beside the holder. */
export const CROWN_RULE =
  "The crown is the top of the season ladder. It is read from the settlements already recorded, so it is never granted by us: it is earned by points and lost the moment someone overtakes.";

/**
 * The consideration line. The crown is a badge in the terms page's vocabulary, so it carries the same rule: points
 * have no cash value, nothing is paid to hold the seat and nothing is charged to attempt it.
 */
export const CROWN_CONSIDERATION =
  "No money changes hands for the crown: no prize, no fee, no purchase — it is a badge earned by points and lost by being overtaken.";

export interface CrownOptions {
  /** UTC `YYYY-MM-DD`. Rows after this day are not read. */
  today: string;
  windows?: readonly SeasonWindow[];
}

/**
 * Derive the crown from the settlement window. Pure: the caller passes the rows it already reads, and the function
 * writes nothing, fetches nothing and accepts no holder argument. Identical rows always produce the same seat.
 */
export function deriveCrown(rows: readonly BeaconRow[], options: CrownOptions): CrownHold | null {
  const { today, windows = ARENA_SEASON_WINDOWS } = options;
  if (!isValidDay(today)) return null;

  const seasonId = seasonIdForDay(today, windows);
  if (seasonId === PRE_SEASON_ID) return null;
  const window = windows.find((entry) => entry.id === seasonId);
  if (!window || !isValidDay(window.startsOn)) return null;

  // The current settlement window ends at today, or at the season's own end once a reset has closed it.
  const end = window.endsOn !== null && window.endsOn < today ? window.endsOn : today;
  if (end < window.startsOn) return null;

  const byDay = new Map<string, Array<{ handle: string; points: number; split: Split }>>();
  for (const row of rows) {
    const handle = normaliseHandle(row.player);
    const points = normalisePoints(row.points);
    if (!handle || points === null || !isValidDay(row.day)) continue;
    if (row.day < window.startsOn || row.day > end) continue;
    const split = emptySplit();
    const provenance = normaliseProvenance(row.provenance);
    if (provenance === "external") split.external = points;
    else if (provenance === "self-funded") split.selfFunded = points;
    else split.unknown = points;
    const dayRows = byDay.get(row.day) ?? [];
    dayRows.push({ handle, points, split });
    byDay.set(row.day, dayRows);
  }

  const days = [...byDay.keys()].sort();
  if (days.length === 0) return null;

  const totals = new Map<string, { points: number; split: Split }>();
  // The leader after every day that recorded a row: the history is what lets `since` be derived instead of stored.
  const history: Array<{ day: string; handle: string }> = [];

  for (const day of days) {
    for (const entry of byDay.get(day)!) {
      const total = totals.get(entry.handle) ?? { points: 0, split: emptySplit() };
      total.points += entry.points;
      total.split = addSplit(total.split, entry.split);
      totals.set(entry.handle, total);
    }
    // Rank exactly as `soloLadder` does: points descending, then handle ascending.
    let leader: string | null = null;
    let leaderPoints = -1;
    for (const [handle, total] of totals) {
      if (total.points <= 0) continue;
      if (total.points > leaderPoints || (total.points === leaderPoints && (leader === null || handle < leader))) {
        leader = handle;
        leaderPoints = total.points;
      }
    }
    if (leader !== null) history.push({ day, handle: leader });
  }

  const last = history[history.length - 1];
  if (!last) return null;
  const holder = totals.get(last.handle)!;

  let start = history.length - 1;
  while (start > 0 && history[start - 1]!.handle === last.handle) start -= 1;

  return {
    handle: last.handle,
    points: holder.points,
    split: holder.split,
    since: history[start]!.day,
    asOf: last.day,
    previousHandle: start > 0 ? history[start - 1]!.handle : null,
  };
}

/** The record immediately before `id`, or `null` when this is the first season. Used by the growth cut. */
export function previousSeason(state: ArenaSocialState, id: string): SeasonRecord | null {
  const index = state.seasons.findIndex((season) => season.id === id);
  return index > 0 ? state.seasons[index - 1]! : null;
}

/** The solo ladder for one season. Only players with points appear; a zero is not a rank. */
export function soloLadder(season: SeasonRecord | null): LadderRow[] {
  if (!season) return [];
  return withRanks(
    season.scores
      .filter((score) => score.points > 0)
      .map((score) => ({
        handle: score.handle,
        points: score.points,
        split: score.split,
        class: score.class,
        guild: score.guild,
      })),
  );
}

/**
 * The class ladders, each ranked inside its own class. Every repeatable class renders, even with no player in one.
 * A finite class (#645, today Cartographer) is excluded: it is an achievement, not a season ladder.
 */
export function classLadders(season: SeasonRecord | null): ClassLadder[] {
  const rows = soloLadder(season);
  return ARENA_CLASSES.filter((info) => !info.finite).map((info) => ({
    class: info.id,
    label: info.label,
    rows: rows
      .filter((row) => row.class === info.id)
      .map((row, index) => ({ ...row, rank: index + 1 })),
  }));
}

/**
 * A guild competes on the sum of its members' season points. The member's own rows stay on the solo and class
 * ladders: the guild is an aggregate, not a transfer.
 */
export function guildLadder(season: SeasonRecord | null): GuildRow[] {
  if (!season) return [];
  const byGuild = new Map<string, { points: number; split: Split; members: number }>();
  for (const score of season.scores) {
    if (!score.guild || score.points <= 0) continue;
    const entry = byGuild.get(score.guild) ?? { points: 0, split: emptySplit(), members: 0 };
    entry.points += score.points;
    entry.split = addSplit(entry.split, score.split);
    entry.members += 1;
    byGuild.set(score.guild, entry);
  }
  return [...byGuild.entries()]
    .sort((a, b) => b[1].points - a[1].points || a[0].localeCompare(b[0]))
    .map(([guild, entry], index) => ({
      rank: index + 1,
      guild,
      points: entry.points,
      split: entry.split,
      members: entry.members,
    }));
}

/**
 * #645: three volume leagues, each with its own board.
 *
 * The band is a function of the only score this layer holds — season points. No dollar figure, seller volume or
 * wallet is read to place a player. The bands are deliberately wide in the middle: Micro is where a newcomer can top
 * a board in their first days, Growth is where most players pass through, and Whale is the room the volume leaders
 * share instead of ending the season in week one.
 */
export type ArenaLeague = "micro" | "growth" | "whale";

export interface ArenaLeagueInfo {
  id: ArenaLeague;
  label: string;
  /** Inclusive lower bound; a player with fewer points is in no band. */
  minPoints: number;
  /** Inclusive upper bound; `null` means the band is open-ended. */
  maxPoints: number | null;
  note: string;
}

export const ARENA_LEAGUES: readonly ArenaLeagueInfo[] = [
  { id: "micro", label: "Micro", minPoints: 1, maxPoints: 99, note: "1–99 season points · the board a newcomer can top" },
  { id: "growth", label: "Growth", minPoints: 100, maxPoints: 999, note: "100–999 season points · the middle of the ladder" },
  { id: "whale", label: "Whale", minPoints: 1_000, maxPoints: null, note: "1,000+ season points · the volume leaders' room" },
] as const;

/** The band for a season point total, or `null`: a zero is not a rank and a shape that is not a count is not a band. */
export function leagueForPoints(points: number): ArenaLeague | null {
  if (!Number.isSafeInteger(points) || points < 1) return null;
  return (
    ARENA_LEAGUES.find(
      (league) => points >= league.minPoints && (league.maxPoints === null || points <= league.maxPoints),
    )?.id ?? null
  );
}

export type LeagueOrder = "volume" | "growth";

export interface LeagueLadder {
  league: ArenaLeague;
  label: string;
  minPoints: number;
  maxPoints: number | null;
  note: string;
  rows: LadderRow[];
}

function previousPoints(previous: SeasonRecord | null): Map<string, number> {
  const map = new Map<string, number>();
  if (!previous) return map;
  for (const score of previous.scores) map.set(score.handle, score.points);
  return map;
}

/**
 * Percentage change against the previous season, rounded to a whole percent. `null` means there is no previous
 * score to compare with — the UI prints `new` rather than inventing a percentage for a first season.
 */
export function growthPercent(points: number, previous: number | undefined): number | null {
  if (previous === undefined || previous <= 0) return null;
  return Math.round(((points - previous) / previous) * 100);
}

/**
 * The boards inside one season. Volume is the default order; growth is a secondary cut of the same table, not a
 * fourth league: it re-sorts the three boards and leaves their membership unchanged.
 */
export function leagueLadders(
  season: SeasonRecord | null,
  options: { previous?: SeasonRecord | null; order?: LeagueOrder } = {},
): LeagueLadder[] {
  const order = options.order ?? "volume";
  const previous = previousPoints(options.previous ?? null);
  const solo = soloLadder(season);

  return ARENA_LEAGUES.map((info) => {
    const members = solo.filter((row) => leagueForPoints(row.points) === info.id);
    const rows =
      order === "growth"
        ? members.map((row) => ({ ...row, growthPct: growthPercent(row.points, previous.get(row.handle)) }))
        : members;

    const ordered = [...rows].sort((a, b) => {
      if (order === "growth") {
        const ga = a.growthPct ?? null;
        const gb = b.growthPct ?? null;
        // A first season has no honest percentage, so it sorts after the players who do.
        if (ga === null && gb !== null) return 1;
        if (gb === null && ga !== null) return -1;
        if (ga !== null && gb !== null && ga !== gb) return gb - ga;
      }
      return b.points - a.points || a.handle.localeCompare(b.handle);
    });

    return {
      league: info.id,
      label: info.label,
      minPoints: info.minPoints,
      maxPoints: info.maxPoints,
      note: info.note,
      rows: ordered.map((row, index) => ({ ...row, rank: index + 1 })),
    };
  });
}

/**
 * #645: the finite discovery classes, as achievements rather than ranking columns.
 *
 * An achievement is earned by one finite event. It is not a season score: nothing here is recomputed from beacon
 * points, so `resetSeason()` cannot take a badge away. First Blood depends on the first attributed settlement for a
 * payee and Cartographer on a seller being mapped; both decay to zero as a ladder once the directory is indexed,
 * which is exactly why they are badges and not columns.
 */
export type ArenaAchievement = "first-blood" | "cartographer";

export interface ArenaAchievementInfo {
  id: ArenaAchievement;
  label: string;
  note: string;
  /** Every achievement here is finite: a one-off event, never a repeatable scoring task. */
  finite: true;
}

export const ARENA_ACHIEVEMENTS: readonly ArenaAchievementInfo[] = [
  {
    id: "first-blood",
    label: "First Blood",
    note: "Earned by the first attributed settlement for a payee. A one-off discovery, not a repeatable score.",
    finite: true,
  },
  {
    id: "cartographer",
    label: "Cartographer",
    note: "Earned by mapping a seller, its payee and the network it accepts. Finite: the directory only needs mapping once.",
    finite: true,
  },
] as const;

const ACHIEVEMENT_IDS = new Set<string>(ARENA_ACHIEVEMENTS.map((entry) => entry.id));

export function isArenaAchievement(value: unknown): value is ArenaAchievement {
  return typeof value === "string" && ACHIEVEMENT_IDS.has(value);
}

/** One earned badge. It is a record, not a score: nothing here is summed, ranked or reset. */
export interface AchievementAward {
  handle: string;
  achievement: ArenaAchievement;
  /** UTC `YYYY-MM-DD`, the day the finite event happened. */
  earnedOn: string;
  /** The finite event a reader can check. Points only; never a destination or an amount. */
  evidence: string;
}

export interface AchievementBadge {
  achievement: ArenaAchievement;
  label: string;
  note: string;
  awards: AchievementAward[];
}

/** The award registry as badges, oldest award first. Malformed awards are dropped, not guessed at. */
export function achievementBadges(awards: readonly AchievementAward[]): AchievementBadge[] {
  return ARENA_ACHIEVEMENTS.map((info) => ({
    achievement: info.id,
    label: info.label,
    note: info.note,
    awards: awards
      .filter(
        (award) =>
          award.achievement === info.id &&
          normaliseHandle(award.handle) !== null &&
          isValidDay(award.earnedOn) &&
          typeof award.evidence === "string" &&
          award.evidence.trim().length > 0,
      )
      .sort((a, b) => a.earnedOn.localeCompare(b.earnedOn) || a.handle.localeCompare(b.handle)),
  }));
}

/** The badges one handle has earned. This is what an inline badge beside a handle would render. */
export function achievementsFor(
  awards: readonly AchievementAward[],
  handle: string,
): ArenaAchievementInfo[] {
  const earned = new Set(
    awards
      .filter((award) => award.handle === handle && isArenaAchievement(award.achievement))
      .map((award) => award.achievement),
  );
  return ARENA_ACHIEVEMENTS.filter((achievement) => earned.has(achievement.id));
}

/** The UI prints this beside the badges. A badge is permanent; a ladder is not. */
export const ACHIEVEMENT_RULE =
  "An achievement is earned once and stays earned. A season reset opens a new ladder; it cannot take a badge away.";

/** The leagues' one-line rule, printed above the three boards. */
export const LEAGUE_RULE =
  "Three volume bands over season points: Micro, Growth and Whale. Each board ranks only its own band, so a newcomer is never measured against the leaders on day one.";

/**
 * All-time is a sum over every record, current and archived. The season selector changes a view; it does not
 * change this arithmetic, which is why a reset cannot move the all-time tab.
 */
export function allTimeLadder(state: ArenaSocialState): LadderRow[] {
  const totals = new Map<
    string,
    { points: number; split: Split; class: ArenaClass | null; guild: string | null }
  >();
  for (const season of state.seasons) {
    for (const score of season.scores) {
      const entry = totals.get(score.handle) ?? {
        points: 0,
        split: emptySplit(),
        class: null,
        guild: null,
      };
      entry.points += score.points;
      entry.split = addSplit(entry.split, score.split);
      // The most recent non-null class/guild wins; a later season may have assigned one the earlier did not.
      if (score.class) entry.class = score.class;
      if (score.guild) entry.guild = score.guild;
      totals.set(score.handle, entry);
    }
  }
  return withRanks(
    [...totals.entries()]
      .filter(([, entry]) => entry.points > 0)
      .map(([handle, entry]) => ({
        handle,
        points: entry.points,
        split: entry.split,
        class: entry.class,
        guild: entry.guild,
      })),
  );
}

/**
 * Close the current record and append the next one. No point is rewritten and no row is removed: the new season
 * starts empty, and `allTimeLadder` still sums the archived record. The achievement ledger is spread through
 * untouched, so a reset cannot take a badge away.
 */
export function resetSeason(state: ArenaSocialState, next: SeasonRecord): ArenaSocialState {
  if (state.seasons.some((season) => season.id === next.id)) {
    throw new Error(`season ${next.id} already exists`);
  }
  const last = state.seasons[state.seasons.length - 1];
  if (!last) return { ...state, seasons: [next] };
  const closed: SeasonRecord = { ...last, closed: true, endsOn: last.endsOn ?? dayBefore(next.startsOn) };
  // `...state` keeps `awards` — a reset appends a season and must not remove a badge.
  return { ...state, seasons: [...state.seasons.slice(0, -1), closed, next] };
}

function dayBefore(day: string): string {
  const at = Date.parse(`${day}T00:00:00.000Z`);
  if (Number.isNaN(at)) return day;
  return new Date(at - 86_400_000).toISOString().slice(0, 10);
}

/** A scored task. The `evidence` line is the event a claim has to point at; the reward is points. */
export interface ArenaBounty {
  id: string;
  title: string;
  class: ArenaClass;
  points: number;
  evidence: string;
}

/**
 * Fold-ins from existing rows. These are game rules, not a payout table: every entry pays points and nothing else.
 * A claim mechanism (a table + a verifiable-event checker) is still missing and named in the plan.
 */
export const ARENA_BOUNTIES: readonly ArenaBounty[] = [
  {
    id: "probe-a-seller",
    title: "Probe a seller and attach the answer",
    class: "prober",
    points: 50,
    evidence: "a probe result recorded against the seller host",
  },
  {
    id: "settle-a-call",
    title: "Make one settled x402 call",
    class: "settler",
    points: 25,
    evidence: "an events row with decision in (settled, pay) and a transaction hash",
  },
  {
    id: "map-a-payee",
    title: "Map a listed seller to its payee",
    class: "cartographer",
    points: 50,
    evidence: "a seller row that names a payee the probe can reach",
  },
  {
    id: "fix-a-listing",
    title: "Report a broken listing with evidence",
    class: "fixer",
    points: 75,
    evidence: "a listing URL and the response that shows it is broken",
  },
] as const;

/** The UI prints this beside the bounty catalogue and the ladders. */
export const SOCIAL_RULE =
  "Points are a score, not money. A bounty pays points, and this layer names no address and moves nothing.";

/**
 * #718: the join is open, and the rule is a sentence a stranger reads before typing a handle.
 *
 * The public entry is a server-signed opening action, not a client-signed daily beacon. It credits the stated points
 * once per handle per season, and the handle plus all-time rank are read back from the persisted rows on every load.
 * Keeping the rule here (rather than only in the route) is what lets the page render the same string the test asserts.
 */
export const OPENING_ACTION_POINTS = 10;

export const OPENING_RULE =
  "An opening entry earns 10 points once per handle per season, and the same handle and all-time rank persist across a reload and a season reset.";

/**
 * #1636: the server-signed daily play for a keyed agent. It is deliberately small: the arena scores
 * skill and settlement evidence elsewhere, and a program that could bank points per HTTP call would
 * make the ladder a throughput counter. One credited play per handle per UTC day, and every credited
 * row counts against the same five-entry per-key cap as a join.
 */
export const DAILY_PLAY_POINTS = 5;

/**
 * #1309: the sentence beside a seller row that cannot carry a point figure.
 *
 * A seller host is not a player handle. Season 1 points are earned by an opening entry (and scored tasks); no shipped
 * rule converts a settlement transfer into a point, so a seller row says that instead of printing an unknown-points label.
 */
export const SEASON_POINTS_NOTE = `Season 1 points: an opening entry earns ${OPENING_ACTION_POINTS} points once per handle per season; seller transfers are not converted into points.`;

export const JOIN_NOTICE = "Joining is open. Type a handle — no account or email is required.";
