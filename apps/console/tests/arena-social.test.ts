import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaSocial, type TabId } from "@/components/arena/ArenaSocialPanels";

import {
  ARENA_BOUNTIES,
  ARENA_CLASSES,
  JOIN_NOTICE,
  allTimeLadder,
  buildSeasonRecords,
  classLadders,
  currentSeasonId,
  guildLadder,
  resetSeason,
  seasonById,
  soloLadder,
  type ArenaSocialState,
  type SeasonRecord,
  type SeasonWindow,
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
  it("is the row's four classes and nothing else", () => {
    expect(ARENA_CLASSES.map((entry) => entry.label)).toEqual(["Prober", "Settler", "Cartographer", "Fixer"]);
    expect(ARENA_CLASSES.map((entry) => entry.id)).toEqual(["prober", "settler", "cartographer", "fixer"]);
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

  it("ranks within each class, and shows all four classes", () => {
    const ladders = classLadders(seasonById(state(), "season-1"));
    expect(ladders.map((ladder) => ladder.class)).toEqual(["prober", "settler", "cartographer", "fixer"]);
    expect(ladders.find((ladder) => ladder.class === "prober")?.rows).toEqual([
      { rank: 1, handle: "ada", points: 15, class: "prober", guild: "maps" },
    ]);
    expect(ladders.find((ladder) => ladder.class === "fixer")?.rows[0]?.handle).toBe("mira");
  });

  it("scores a guild as the sum of its members", () => {
    const guilds = guildLadder(seasonById(state(), "season-1"));
    expect(guilds).toEqual([
      { rank: 1, guild: "maps", points: 35, members: 2 },
      { rank: 2, guild: "loose", points: 10, members: 1 },
    ]);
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
 * #715: the row asks for a rank that survives a reload and a season reset. The join itself is not shipped (the social
 * section says so), so this proves the model for a player who *does* have credited beacon points: the same handle and
 * the same rank after re-deriving, and after the current season closes and a new one opens empty.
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

describe("the join is stated, not implied", () => {
  it("says plainly that joining is not open yet", () => {
    expect(JOIN_NOTICE).toContain("Joining is not open yet");
    expect(JOIN_NOTICE).toContain("signed daily beacon");
    expect(JOIN_NOTICE).toContain("cannot enter one yet");
  });
});

describe("the social section renders", () => {
  function render(tab: TabId): string {
    return renderToStaticMarkup(
      createElement(ArenaSocial, {
        seasons: records(),
        currentSeasonId: "season-1",
        unavailable: false,
        reason: null,
        initialTab: tab,
      }),
    );
  }

  it("renders the solo ladder and every tab control", () => {
    const html = render("solo");
    expect(html).toContain("mira");
    expect(html).toContain("grace");
    for (const label of ["solo", "class", "guild", "all-time"]) expect(html).toContain(`>${label}<`);
  });

  it("prints the join notice above the tabs", () => {
    const html = render("solo");
    expect(html).toContain(JOIN_NOTICE);
    expect(html.indexOf("data-arena-join-notice")).toBeGreaterThan(-1);
    expect(html.indexOf("data-arena-join-notice")).toBeLessThan(html.indexOf('role="tablist"'));
  });

  it("renders all four class ladders with their rows", () => {
    const html = render("class");
    for (const label of ["Prober", "Settler", "Cartographer", "Fixer"]) expect(html).toContain(label);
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
    for (const tab of ["solo", "class", "guild", "all-time"] as const) {
      expect(render(tab), tab).not.toMatch(forbidden);
    }
  });
});

describe("the no-payout guard", () => {
  const SRC = new URL("../src/", import.meta.url);
  const arenaFiles = [
    "lib/arena-social.ts",
    "lib/arena-social-source.ts",
    "lib/arena-roster.ts",
    "components/arena/ArenaSocialPanels.tsx",
    "app/arena/page.tsx",
    "app/api/arena/beacon/route.ts",
  ];
  const socialFiles = [
    "lib/arena-social.ts",
    "lib/arena-social-source.ts",
    "lib/arena-roster.ts",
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
