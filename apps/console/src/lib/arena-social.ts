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
 */

export type ArenaClass = "prober" | "settler" | "cartographer" | "fixer";

export interface ArenaClassInfo {
  id: ArenaClass;
  label: string;
  /** The ladder a player can lead without spending anything. */
  note: string;
}

export const ARENA_CLASSES: readonly ArenaClassInfo[] = [
  { id: "prober", label: "Prober", note: "probes a seller and records what the endpoint answers" },
  { id: "settler", label: "Settler", note: "makes a real x402 payment and leaves the receipt" },
  { id: "cartographer", label: "Cartographer", note: "maps a seller, its payee and the network it accepts" },
  { id: "fixer", label: "Fixer", note: "finds a broken listing or claim and records the evidence" },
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
}

export interface PlayerSeasonScore {
  handle: string;
  points: number;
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
}

export interface LadderRow {
  rank: number;
  handle: string;
  points: number;
  class: ArenaClass | null;
  guild: string | null;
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
  const points = new Map<string, number>();
  const seenPreSeason = { value: false };

  for (const row of rows) {
    const handle = normaliseHandle(row.player);
    const pointsValue = normalisePoints(row.points);
    if (!handle || pointsValue === null || !isValidDay(row.day)) continue;
    const seasonId = seasonIdForDay(row.day, ordered);
    if (seasonId === PRE_SEASON_ID) seenPreSeason.value = true;
    const key = `${seasonId}\n${handle}`;
    points.set(key, (points.get(key) ?? 0) + pointsValue);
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
  for (const [key, value] of points) {
    const [seasonId, handle] = key.split("\n");
    const record = byId.get(seasonId!);
    if (!record) continue;
    const entry = byHandle.get(handle!);
    record.scores.push({
      handle: handle!,
      points: value,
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

/** The solo ladder for one season. Only players with points appear; a zero is not a rank. */
export function soloLadder(season: SeasonRecord | null): LadderRow[] {
  if (!season) return [];
  return withRanks(
    season.scores
      .filter((score) => score.points > 0)
      .map((score) => ({ handle: score.handle, points: score.points, class: score.class, guild: score.guild })),
  );
}

/** The class ladders, each ranked inside its own class. All four classes render, even with no player in one. */
export function classLadders(season: SeasonRecord | null): ClassLadder[] {
  const rows = soloLadder(season);
  return ARENA_CLASSES.map((info) => ({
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
  const byGuild = new Map<string, { points: number; members: number }>();
  for (const score of season.scores) {
    if (!score.guild || score.points <= 0) continue;
    const entry = byGuild.get(score.guild) ?? { points: 0, members: 0 };
    entry.points += score.points;
    entry.members += 1;
    byGuild.set(score.guild, entry);
  }
  return [...byGuild.entries()]
    .sort((a, b) => b[1].points - a[1].points || a[0].localeCompare(b[0]))
    .map(([guild, entry], index) => ({ rank: index + 1, guild, points: entry.points, members: entry.members }));
}

/**
 * All-time is a sum over every record, current and archived. The season selector changes a view; it does not
 * change this arithmetic, which is why a reset cannot move the all-time tab.
 */
export function allTimeLadder(state: ArenaSocialState): LadderRow[] {
  const totals = new Map<string, { points: number; class: ArenaClass | null; guild: string | null }>();
  for (const season of state.seasons) {
    for (const score of season.scores) {
      const entry = totals.get(score.handle) ?? { points: 0, class: null, guild: null };
      entry.points += score.points;
      // The most recent non-null class/guild wins; a later season may have assigned one the earlier did not.
      if (score.class) entry.class = score.class;
      if (score.guild) entry.guild = score.guild;
      totals.set(score.handle, entry);
    }
  }
  return withRanks(
    [...totals.entries()]
      .filter(([, entry]) => entry.points > 0)
      .map(([handle, entry]) => ({ handle, points: entry.points, class: entry.class, guild: entry.guild })),
  );
}

/**
 * Close the current record and append the next one. No point is rewritten and no row is removed: the new season
 * starts empty, and `allTimeLadder` still sums the archived record.
 */
export function resetSeason(state: ArenaSocialState, next: SeasonRecord): ArenaSocialState {
  if (state.seasons.some((season) => season.id === next.id)) {
    throw new Error(`season ${next.id} already exists`);
  }
  const last = state.seasons[state.seasons.length - 1];
  if (!last) return { seasons: [next] };
  const closed: SeasonRecord = { ...last, closed: true, endsOn: last.endsOn ?? dayBefore(next.startsOn) };
  return { seasons: [...state.seasons.slice(0, -1), closed, next] };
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
 * #715: the join state, stated rather than implied. There is no public write path: `POST /api/arena/beacon` needs a
 * signed packet and no shipped service signs one, and `arena-roster.ts` is a committed registry with no route.
 * The page says this plainly instead of showing a form that cannot complete.
 */
export const JOIN_NOTICE =
  "Joining is not open yet. There is no form on this page that creates a player: points are credited only by a signed daily beacon, and the service that signs one is not shipped. You can read the ladders; you cannot enter one yet.";
