import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaSocial, type TabId } from "@/components/arena/ArenaSocialPanels";
import { LedgerPanel } from "@/components/arena/ArenaPanels";
import { EXTERNAL_DEFINITION, SELF_FUNDED_DEFINITION } from "@/lib/arena";

import {
  ARENA_ACHIEVEMENTS,
  ARENA_BOUNTIES,
  ARENA_CLASSES,
  ARENA_LEAGUES,
  CROWN_CONSIDERATION,
  JOIN_NOTICE,
  OPENING_ACTION_POINTS,
  OPENING_RULE,
  achievementBadges,
  achievementsFor,
  allTimeLadder,
  buildSeasonRecords,
  classLadders,
  currentSeasonId,
  guildLadder,
  leagueForPoints,
  leagueLadders,
  rankComposition,
  resetSeason,
  seasonById,
  soloLadder,
  type AchievementAward,
  type ArenaSocialState,
  type SeasonRecord,
  type SeasonWindow,
  type Split,
} from "@/lib/arena-social";

/**
 * #636: points only, three ladders, and an all-time tab that a season reset cannot move.
 *
 * The arithmetic is tested on the pure model. The last block is the row's own guard: the Arena UI and its API may
 * not gain a payout-shaped field or string, and the social read may not write a row.
 */

const WINDOWS: readonly SeasonWindow[] = [
  { id: "season-1", name: "Season 1", startsOn: "2026-12-02", endsOn: "2026-12-31" },
  { id: "season-2", name: "Season 2", startsOn: "2027-01-01", endsOn: null },
];

const ROSTER = [
  { handle: "ada", class: "prober", guild: "maps" },
  { handle: "grace", class: "settler", guild: "maps" },
  { handle: "linus", class: "cartographer", guild: "loose" },
  { handle: "mira", class: "fixer", guild: null },
] as const;

const ROWS = [
  { player: "ada", day: "2026-11-30", points: 100 }, // pre-season: must still count on all-time
  { player: "ada", day: "2026-12-02", points: 10 },
  { player: "ada", day: "2026-12-03", points: 5 },
  { player: "grace", day: "2026-12-02", points: 20 },
  { player: "linus", day: "2026-12-02", points: 10 },
  { player: "mira", day: "2026-12-02", points: 30 },
  { player: "ada", day: "2027-01-02", points: 7 },
  // Shapes that are not a point are dropped, not coerced.
  { player: "ada", day: "2026-12-04", points: -5 },
  { player: "ada", day: "not-a-day", points: 999 },
  { player: "0x1111111111111111111111111111111111111111", day: "2026-12-04", points: 999 },
];

function records(): SeasonRecord[] {
  return buildSeasonRecords(ROWS, ROSTER, WINDOWS);
}

function state(): ArenaSocialState {
  return { seasons: records() };
}

describe("the class vocabulary", () => {
  it("keeps four roles but marks the finite one", () => {
    expect(ARENA_CLASSES.map((entry) => entry.label)).toEqual(["Prober", "Settler", "Cartographer", "Fixer"]);
    expect(ARENA_CLASSES.map((entry) => entry.id)).toEqual(["prober", "settler", "cartographer", "fixer"]);
    expect(ARENA_CLASSES.filter((entry) => entry.finite).map((entry) => entry.id)).toEqual(["cartographer"]);
  });
});

describe("season records", () => {
  it("sums a player's days into one row and keeps the pre-season out of season 1", () => {
    const seasons = records();
    const season1 = seasons.find((season) => season.id === "season-1")!;
    const perSeason = seasons.find((season) => season.id === "pre-season");
    expect(season1.scores.find((score) => score.handle === "ada")?.points).toBe(15);
    expect(perSeason?.scores.find((score) => score.handle === "ada")?.points).toBe(100);
    // The invalid points and the wallet-shaped handle are not rows.
    expect(season1.scores).toHaveLength(4);
  });

  it("applies the roster class and guild, and leaves an unlisted player unranked", () => {
    const season1 = records().find((season) => season.id === "season-1")!;
    expect(season1.scores.find((score) => score.handle === "ada")).toMatchObject({
      class: "prober",
      guild: "maps",
    });
    expect(season1.scores.find((score) => score.handle === "mira")).toMatchObject({ class: "fixer", guild: null });
  });
});

describe("the three ladders", () => {
  it("ranks the solo ladder by points", () => {
    const ladder = soloLadder(seasonById(state(), "season-1"));
    expect(ladder.map((row) => row.handle)).toEqual(["mira", "grace", "ada", "linus"]);
    expect(ladder.map((row) => row.rank)).toEqual([1, 2, 3, 4]);
  });

  it("ranks within each repeatable class and drops the finite one", () => {
    const ladders = classLadders(seasonById(state(), "season-1"));
    // #645: Cartographer is an achievement now, not a ranking column.
    expect(ladders.map((ladder) => ladder.class)).toEqual(["prober", "settler", "fixer"]);
    expect(ladders.find((ladder) => ladder.class === "prober")?.rows).toEqual([
      { rank: 1, handle: "ada", points: 15, split: { external: 0, selfFunded: 0, unknown: 15 }, class: "prober", guild: "maps" },
    ]);
    expect(ladders.find((ladder) => ladder.class === "fixer")?.rows[0]?.handle).toBe("mira");
    expect(ladders.some((ladder) => ladder.class === "cartographer")).toBe(false);
  });

  it("scores a guild as the sum of its members", () => {
    const guilds = guildLadder(seasonById(state(), "season-1"));
    expect(guilds).toEqual([
      { rank: 1, guild: "maps", points: 35, split: { external: 0, selfFunded: 0, unknown: 35 }, members: 2 },
      { rank: 2, guild: "loose", points: 10, split: { external: 0, selfFunded: 0, unknown: 10 }, members: 1 },
    ]);
  });
});

describe("provenance is a label, not an eligibility rule", () => {
  const RANKED = [
    { player: "ada", day: "2026-12-02", points: 900, provenance: "self-funded" },
    { player: "mira", day: "2026-12-02", points: 500, provenance: "external" },
    { player: "grace", day: "2026-12-02", points: 40 }, // no provenance: resolves to unknown
  ] as const;

  function ranked(): ArenaSocialState {
    return { seasons: buildSeasonRecords(RANKED, ROSTER, WINDOWS) };
  }

  it("sums each player's points into a split that equals the score", () => {
    const season = seasonById(ranked(), "season-1")!;
    for (const score of season.scores) {
      const total = score.split.external + score.split.selfFunded + score.split.unknown;
      expect(total).toBe(score.points);
    }
    expect(season.scores.find((score) => score.handle === "ada")?.split).toEqual({
      external: 0,
      selfFunded: 900,
      unknown: 0,
    });
    expect(season.scores.find((score) => score.handle === "grace")?.split).toEqual({
      external: 0,
      selfFunded: 0,
      unknown: 40,
    });
  });

  it("carries the same split through solo, class, league, guild and all-time rows", () => {
    const state = ranked();
    const season = seasonById(state, "season-1")!;
    const expected: Split = { external: 0, selfFunded: 900, unknown: 0 };

    expect(soloLadder(season)[0]).toMatchObject({ handle: "ada", rank: 1, split: expected });
    expect(classLadders(season).find((ladder) => ladder.class === "prober")?.rows[0]?.split).toEqual(expected);
    expect(
      leagueLadders(season)
        .flatMap((ladder) => ladder.rows)
        .find((row) => row.handle === "ada")?.split,
    ).toEqual(expected);
    expect(guildLadder(season).find((row) => row.guild === "maps")?.split).toEqual({
      external: 0,
      selfFunded: 900,
      unknown: 40,
    });
    expect(allTimeLadder(state).find((row) => row.handle === "ada")?.split).toEqual(expected);
  });

  it("renders a rank with its composition, and a fully self-funded player holds #1", () => {
    const seasons = ranked().seasons;
    const html = renderToStaticMarkup(
      createElement(ArenaSocial, {
        seasons,
        currentSeasonId: "season-1",
        unavailable: false,
        reason: null,
        initialTab: "solo",
      }),
    );

    // The requirement's own string: rank, points, then the split. 900 self-funded points are 100% self-funded.
    expect(html).toContain("#1 · 900 pts · 0% external / 100% self-funded");
    expect(html).toContain("#2 · 500 pts · 100% external / 0% self-funded");
    expect(html).toContain("#3 · 40 pts · external unknown / self-funded unknown");
    // No excluded board: the self-funded player and the external player are ranked on the same list.
    expect(html.indexOf("ada")).toBeLessThan(html.indexOf("mira"));
    expect(html).not.toMatch(/self-funded (only|board|ladder)/i);
  });

  it("shows the unattributed remainder when only part of a score is attributable", () => {
    const seasons = buildSeasonRecords(
      [
        { player: "ada", day: "2026-12-02", points: 30, provenance: "external" },
        { player: "ada", day: "2026-12-03", points: 10 }, // unknown
      ],
      ROSTER,
      WINDOWS,
    );
    const row = soloLadder(seasons.find((season) => season.id === "season-1")!)[0]!;
    expect(row.split).toEqual({ external: 30, selfFunded: 0, unknown: 10 });
    expect(rankComposition(row.rank, row.points, row.split)).toBe(
      "#1 · 40 pts · 100% external / 0% self-funded · 10 pts unknown",
    );
  });
});

describe("the market tab states both figures with their definitions", () => {
  it("renders the external and self-funded totals and both definitions", () => {
    const html = renderToStaticMarkup(
      createElement(LedgerPanel, {
        ledger: {
          settlements: 2,
          grossUsd: 10,
          externalUsd: 6,
          selfFundedUsd: 4,
          unknownUsd: 0,
          tape: [],
        },
        now: Date.parse("2026-12-02T00:00:00Z"),
        unavailable: false,
        reason: null,
      }),
    );

    expect(html).toContain("Market");
    expect(html).toContain("$6.00");
    expect(html).toContain("$4.00");
    expect(html).toContain(EXTERNAL_DEFINITION);
    expect(html).toContain(SELF_FUNDED_DEFINITION);
  });
});

describe("the three volume leagues", () => {
  it("names Micro, Growth and Whale with adjacent point bands", () => {
    expect(ARENA_LEAGUES.map((league) => league.label)).toEqual(["Micro", "Growth", "Whale"]);
    expect(ARENA_LEAGUES.map((league) => [league.minPoints, league.maxPoints])).toEqual([
      [1, 99],
      [100, 999],
      [1_000, null],
    ]);
  });

  it("puts a point total in exactly one band, and a zero in none", () => {
    expect(leagueForPoints(0)).toBeNull();
    expect(leagueForPoints(-1)).toBeNull();
    expect(leagueForPoints(1)).toBe("micro");
    expect(leagueForPoints(99)).toBe("micro");
    expect(leagueForPoints(100)).toBe("growth");
    expect(leagueForPoints(999)).toBe("growth");
    expect(leagueForPoints(1_000)).toBe("whale");
    expect(leagueForPoints(1_000_000)).toBe("whale");
    expect(leagueForPoints(12.5)).toBeNull();
  });

  const LEAGUE_ROWS = [
    { player: "ada", day: "2026-12-02", points: 40 }, // micro
    { player: "grace", day: "2026-12-02", points: 400 }, // growth
    { player: "mira", day: "2026-12-02", points: 999 }, // growth
    { player: "linus", day: "2026-12-02", points: 4_000 }, // whale
  ];

  function leagueState(): ArenaSocialState {
    return { seasons: buildSeasonRecords(LEAGUE_ROWS, ROSTER, WINDOWS) };
  }

  it("gives each band its own board, ranked inside the band", () => {
    const ladders = leagueLadders(seasonById(leagueState(), "season-1"));
    expect(ladders.map((ladder) => ladder.league)).toEqual(["micro", "growth", "whale"]);
    expect(ladders.find((ladder) => ladder.league === "micro")?.rows.map((row) => row.handle)).toEqual(["ada"]);
    // Rank is inside the band: 999 is #1 in Growth, not #2 in the global ladder.
    expect(ladders.find((ladder) => ladder.league === "growth")?.rows.map((row) => [row.rank, row.handle])).toEqual([
      [1, "mira"],
      [2, "grace"],
    ]);
    expect(ladders.find((ladder) => ladder.league === "whale")?.rows.map((row) => row.handle)).toEqual(["linus"]);
  });

  it("sorts by volume by default and by growth as a secondary cut of the same boards", () => {
    const rows = [
      { player: "ada", day: "2026-12-02", points: 100 },
      { player: "grace", day: "2026-12-02", points: 100 },
      { player: "ada", day: "2027-01-02", points: 300 }, // +200%
      { player: "grace", day: "2027-01-02", points: 150 }, // +50%
      { player: "linus", day: "2027-01-02", points: 500 }, // new
    ];
    const seasons = buildSeasonRecords(rows, ROSTER, WINDOWS);
    const current = seasons.find((season) => season.id === "season-2")!;
    const previous = seasons.find((season) => season.id === "season-1")!;

    const volume = leagueLadders(current, { previous });
    expect(volume.find((ladder) => ladder.league === "growth")?.rows.map((row) => row.handle)).toEqual([
      "linus",
      "ada",
      "grace",
    ]);

    const growth = leagueLadders(current, { previous, order: "growth" });
    const growthRows = growth.find((ladder) => ladder.league === "growth")?.rows ?? [];
    expect(growthRows.map((row) => [row.handle, row.growthPct])).toEqual([
      ["ada", 200],
      ["grace", 50],
      ["linus", null],
    ]);
    // Growth re-sorts the same band; it does not create a fourth league.
    expect(growth.map((ladder) => ladder.league)).toEqual(volume.map((ladder) => ladder.league));
  });
});

describe("the finite classes are permanent achievements", () => {
  const AWARDS: AchievementAward[] = [
    { handle: "ada", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "first attributed settlement for payee api.example" },
    { handle: "linus", achievement: "cartographer", earnedOn: "2026-12-03", evidence: "mapped seller api.example" },
  ];

  it("defines exactly the two finite classes, with First Blood and Cartographer as badges", () => {
    expect(ARENA_ACHIEVEMENTS.map((achievement) => achievement.id)).toEqual(["first-blood", "cartographer"]);
    expect(ARENA_ACHIEVEMENTS.map((achievement) => achievement.label)).toEqual(["First Blood", "Cartographer"]);
    expect(ARENA_ACHIEVEMENTS.every((achievement) => achievement.finite)).toBe(true);
  });

  it("renders a holder once and keeps it earned", () => {
    const badges = achievementBadges(AWARDS);
    expect(badges.map((badge) => [badge.achievement, badge.awards.map((award) => award.handle)])).toEqual([
      ["first-blood", ["ada"]],
      ["cartographer", ["linus"]],
    ]);
    expect(achievementsFor(AWARDS, "ada").map((achievement) => achievement.id)).toEqual(["first-blood"]);
    expect(achievementsFor(AWARDS, "nobody")).toEqual([]);
  });

  it("does not invent a percentage from a malformed award", () => {
    const badges = achievementBadges([
      ...AWARDS,
      { handle: "0x1111111111111111111111111111111111111111", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "x" },
      { handle: "mira", achievement: "first-blood", earnedOn: "not-a-day", evidence: "x" },
      { handle: "mira", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "" },
    ]);
    expect(badges.find((badge) => badge.achievement === "first-blood")?.awards).toHaveLength(1);
  });
});

describe("a season reset resets leagues but not all-time or achievements", () => {
  it("asserts all three in one test", () => {
    const RESET_ROWS = [
      { player: "ada", day: "2026-12-02", points: 40 }, // micro
      { player: "grace", day: "2026-12-02", points: 400 }, // growth
      { player: "linus", day: "2026-12-02", points: 4_000 }, // whale
    ];
    const AWARDS: AchievementAward[] = [
      { handle: "ada", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "first attributed settlement for payee api.example" },
      { handle: "linus", achievement: "cartographer", earnedOn: "2026-12-02", evidence: "mapped seller api.example" },
    ];
    const before: ArenaSocialState = { seasons: buildSeasonRecords(RESET_ROWS, ROSTER, WINDOWS), awards: AWARDS };
    const allTimeBefore = allTimeLadder(before);
    const badgesBefore = achievementBadges(before.awards ?? []);
    const leaguesBefore = leagueLadders(seasonById(before, "season-1"));
    expect(leaguesBefore.map((ladder) => ladder.rows.length)).toEqual([1, 1, 1]);

    const after = resetSeason(before, {
      id: "season-3",
      name: "Season 3",
      startsOn: "2027-02-01",
      endsOn: null,
      closed: false,
      scores: [],
    });

    // 1. The leagues reset: the new season is empty, so every board is empty.
    expect(leagueLadders(seasonById(after, "season-3")).flatMap((ladder) => ladder.rows)).toEqual([]);
    // 2. The all-time ladder survives: the closed season keeps its points.
    expect(allTimeLadder(after)).toEqual(allTimeBefore);
    // 3. Achievements survive: the reset carries the ledger forward instead of clearing it.
    expect(after.awards).toEqual(AWARDS);
    expect(achievementBadges(after.awards ?? [])).toEqual(badgesBefore);
    expect(achievementsFor(after.awards ?? [], "ada").map((achievement) => achievement.id)).toEqual(["first-blood"]);
  });
});

describe("the all-time tab survives a season reset", () => {
  it("is unchanged when the current season is closed and a new one opens", () => {
    const before = state();
    const allTimeBefore = allTimeLadder(before);
    expect(allTimeBefore.map((row) => [row.handle, row.points])).toEqual([
      ["ada", 122],
      ["mira", 30],
      ["grace", 20],
      ["linus", 10],
    ]);

    const next: SeasonRecord = {
      id: "season-3",
      name: "Season 3",
      startsOn: "2027-02-01",
      endsOn: null,
      closed: false,
      scores: [],
    };
    const after = resetSeason(before, next);

    // The reset changed the current season, not the all-time arithmetic.
    expect(allTimeLadder(after)).toEqual(allTimeBefore);
    expect(soloLadder(seasonById(after, "season-3"))).toEqual([]);
    expect(seasonById(after, "season-2")?.closed).toBe(true);
    expect(seasonById(after, "season-1")?.scores).toHaveLength(4);
  });

  it("does not let a duplicate season id replace one that already exists", () => {
    expect(() => resetSeason(state(), records()[1]!)).toThrow(/already exists/);
  });
});

describe("the current season", () => {
  it("uses the latest record whose start is not in the future", () => {
    expect(currentSeasonId(records(), "2026-12-15")).toBe("season-1");
    expect(currentSeasonId(records(), "2027-01-15")).toBe("season-2");
  });
});

/**
 * #715/#718: a credited player's rank persists across a reload and a season reset. The public join in
 * `arena-join.test.ts` proves the write path; this keeps the pure-model guard for a player who already has rows.
 */
describe("a credited player's rank persists across a reload and a season reset", () => {
  const RANK_ROWS = [
    { player: "ada", day: "2026-12-02", points: 10 },
    { player: "grace", day: "2026-12-02", points: 20 },
    { player: "linus", day: "2026-12-02", points: 5 },
  ];

  it("keeps the same handle and rank after re-deriving the same rows (a reload)", () => {
    const before: ArenaSocialState = { seasons: buildSeasonRecords(RANK_ROWS, ROSTER, WINDOWS) };
    const reloaded: ArenaSocialState = { seasons: buildSeasonRecords(RANK_ROWS, ROSTER, WINDOWS) };
    expect(allTimeLadder(reloaded)).toEqual(allTimeLadder(before));
    expect(soloLadder(seasonById(reloaded, "season-1"))).toEqual(soloLadder(seasonById(before, "season-1")));
  });

  it("keeps ada's all-time rank after season 1 closes and a new season opens empty", () => {
    const before: ArenaSocialState = { seasons: buildSeasonRecords(RANK_ROWS, ROSTER, WINDOWS) };
    const rankBefore = soloLadder(seasonById(before, "season-1")).find((row) => row.handle === "ada")!.rank;

    const next: SeasonRecord = {
      id: "season-3",
      name: "Season 3",
      startsOn: "2027-02-01",
      endsOn: null,
      closed: false,
      scores: [],
    };
    const after = resetSeason(before, next);
    const ada = allTimeLadder(after).find((row) => row.handle === "ada");

    expect(ada?.rank).toBe(rankBefore);
    expect(ada?.points).toBe(10);
    expect(soloLadder(seasonById(after, "season-3"))).toEqual([]);
  });
});

describe("the join is open and states its points rule", () => {
  it("says what earns points, how many, and that the handle and rank persist", () => {
    expect(OPENING_ACTION_POINTS).toBe(10);
    expect(OPENING_RULE).toContain("10 points");
    expect(OPENING_RULE).toContain("once per handle per season");
    expect(OPENING_RULE).toContain("reload");
    expect(OPENING_RULE).toContain("season reset");
    expect(JOIN_NOTICE).toContain("Joining is open");
    expect(JOIN_NOTICE).toContain("no account");
    expect(JOIN_NOTICE).not.toMatch(/not open yet/i);
  });
});

describe("the social section renders", () => {
  const AWARDS: AchievementAward[] = [
    { handle: "ada", achievement: "first-blood", earnedOn: "2026-12-02", evidence: "first attributed settlement for payee api.example" },
  ];

  function render(tab: TabId): string {
    return renderToStaticMarkup(
      createElement(ArenaSocial, {
        seasons: records(),
        currentSeasonId: "season-1",
        unavailable: false,
        reason: null,
        awards: AWARDS,
        initialTab: tab,
      }),
    );
  }

  it("renders the solo ladder and every tab control", () => {
    const html = render("solo");
    expect(html).toContain("mira");
    expect(html).toContain("grace");
    for (const label of ["leagues", "solo", "class", "guild", "achievements", "all-time"]) {
      expect(html).toContain(`>${label}<`);
    }
  });

  it("renders the three league boards with their bands and both orders", () => {
    const html = render("leagues");
    for (const label of ["Micro", "Growth", "Whale"]) expect(html).toContain(label);
    expect(html).toContain("volume");
    expect(html).toContain("growth");
    // The rows the fixture puts in each band: ada 15 (Micro), grace 20 (Micro), linus 10 (Micro), mira 30 (Micro).
    expect(html).toContain("Micro");
  });

  it("renders the finite classes as permanent achievements rather than columns", () => {
    const html = render("achievements");
    expect(html).toContain("First Blood");
    expect(html).toContain("Cartographer");
    expect(html).toContain("ada");
    expect(html).toContain("first attributed settlement for payee api.example");
    expect(html).toContain("An achievement is earned once and stays earned");
  });

  it("prints the join control and the points rule above the tabs", () => {
    const html = render("solo");
    expect(html).toContain(JOIN_NOTICE);
    expect(html).toContain(OPENING_RULE);
    expect(html.indexOf("data-arena-join")).toBeGreaterThan(-1);
    expect(html.indexOf("data-arena-opening-rule")).toBeGreaterThan(-1);
    expect(html.indexOf("data-arena-join")).toBeLessThan(html.indexOf('role="tablist"'));
  });

  it("renders the repeatable class ladders and drops the finite class", () => {
    const html = render("class");
    for (const label of ["Prober", "Settler", "Fixer"]) expect(html).toContain(label);
    // Cartographer may still name a bounty class, but it is not a ladder board any more.
    expect(html).not.toContain("Cartographer ladder");
    expect(html).toContain("ada");
    expect(html).toContain("mira");
  });

  it("renders the guild ladder on the sum of members' points", () => {
    const html = render("guild");
    expect(html).toContain("maps");
    expect(html).toContain("35 pts");
    expect(html).toContain("2 members");
  });

  it("renders the all-time ladder from archived and current seasons", () => {
    const html = render("all-time");
    expect(html).toContain("122 pts");
    expect(html).toContain("ada");
  });

  it("renders no payout-shaped word in any tab", () => {
    const forbidden = /\b(payout|prize|withdraw|airdrop|privateKey|mnemonic|seedPhrase|payTo|amountUsd|wallet)\b/i;
    for (const tab of ["leagues", "solo", "class", "guild", "achievements", "all-time"] as const) {
      // #677: the crown's consideration line names the things that do not happen ("no prize, no fee, no purchase").
      // A denial cannot pay, so the guard reads the copy without that one sentence.
      const copy = render(tab).replace(CROWN_CONSIDERATION, "");
      expect(copy, tab).not.toMatch(forbidden);
    }
  });
});

describe("the no-payout guard", () => {
  const SRC = new URL("../src/", import.meta.url);
  const arenaFiles = [
    "lib/arena-provenance.ts",
    "lib/arena-social.ts",
    "lib/arena-social-source.ts",
    "lib/arena-roster.ts",
    "lib/arena-achievements.ts",
    "components/arena/ArenaSocialPanels.tsx",
    "app/arena/page.tsx",
    "app/api/arena/beacon/route.ts",
  ];
  const socialFiles = [
    "lib/arena-provenance.ts",
    "lib/arena-social.ts",
    "lib/arena-social-source.ts",
    "lib/arena-roster.ts",
    "lib/arena-achievements.ts",
    "components/arena/ArenaSocialPanels.tsx",
  ];

  /** Comments explain the rule; code and copy are what the guard scans. */
  function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  }

  it("has no payout-shaped identifier or positive string in the Arena UI or API", () => {
    const forbidden = /\b(payout|prize|withdraw|airdrop|privateKey|mnemonic|seedPhrase|payTo|amountUsd|wallet)\b/i;
    for (const file of arenaFiles) {
      const code = stripComments(readFileSync(new URL(file, SRC), "utf8"));
      for (const line of code.split("\n")) {
        // The page may say "no prize pool and no payout" as a denial. A denial cannot pay.
        if (/\bno (prize|payout)\b|never (a |an )?(prize|payout)/i.test(line)) continue;
        expect(line, file).not.toMatch(forbidden);
      }
    }
  });

  it("makes the social read select points only, and never write", () => {
    const source = stripComments(readFileSync(new URL("lib/arena-social-source.ts", SRC), "utf8"));
    expect(source).toContain("select=player,day,points");
    expect(source).not.toMatch(/\b(insertRow|updateRows|upsertRow|deleteRow|deleteRows)\b/);
    expect(source).not.toMatch(/\.(insert|update|delete|upsert)\s*\(/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
  });

  it("keeps every social function free of a network call", () => {
    for (const file of socialFiles) {
      const code = stripComments(readFileSync(new URL(file, SRC), "utf8"));
      expect(code, file).not.toMatch(/\bfetch\s*\(/);
      expect(code, file).not.toMatch(/https?:\/\//);
    }
  });

  it("pays points in every bounty and names no destination", () => {
    expect(ARENA_BOUNTIES.length).toBeGreaterThan(0);
    for (const bounty of ARENA_BOUNTIES) {
      expect(Number.isInteger(bounty.points) && bounty.points > 0).toBe(true);
      expect(bounty.evidence.length).toBeGreaterThan(0);
      expect(bounty).not.toHaveProperty("wallet");
      expect(bounty).not.toHaveProperty("amount");
    }
  });
});
