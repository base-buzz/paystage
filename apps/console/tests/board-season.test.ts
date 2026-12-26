/**
 * Season 1 (#633), pinned without a browser.
 *
 * Three rules are the ones a countdown surface gets wrong: the window is computed from the **stored** start rather
 * than a constant, the top ten is the **board's own** ordered rows (a second sort is a second leaderboard), and the
 * featured slot is only called confirmed when the committed data says so.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import {
  deriveBoard,
  deriveSeason,
  formatLongCountdown,
  topN,
  type BoardRow,
  type SeasonConfig,
  type Seller,
  type Settlement,
} from "@/lib/board-model";
import { SEASON, parseSeason } from "@/lib/season";

const DAY = 86_400_000;
const START = Date.parse("2026-12-02T00:00:00Z");
const END = START + 7 * DAY;

const CONFIG: SeasonConfig = {
  id: "season-1",
  name: "Season 1",
  startsOn: "2026-12-02T00:00:00Z",
  lengthDays: 7,
  prize: "the featured slot and a month of listing priority",
  featured: null,
};

function row(rank: number, host: string): BoardRow {
  return {
    rank,
    host,
    category: "data",
    route: "/x",
    priceBand: "$0.01",
    settlements: 20 - rank,
    buyers: 2,
    usd: (20 - rank) * 0.01,
    lastAt: START,
    lastTx: `0x${String(rank).padStart(64, "0")}`,
    status: "verified",
    verifiedOn: "2026-12-01",
    heat: null,
    listings: 1,
    payees: [`0x${String(rank).padStart(40, "0")}`],
  };
}

const ROWS = Array.from({ length: 12 }, (_, index) => row(index + 1, `seller-${index + 1}.test`));

describe("topN slices an order, it never re-sorts", () => {
  it("returns the first n items unchanged", () => {
    expect(topN([5, 4, 3, 2, 1], 3)).toEqual([5, 4, 3]);
    expect(topN(ROWS, 2).map((entry) => entry.host)).toEqual(["seller-1.test", "seller-2.test"]);
  });

  it("returns nothing for n <= 0 or a non-finite n, rather than a surprising slice", () => {
    expect(topN([1, 2, 3], 0)).toEqual([]);
    expect(topN([1, 2, 3], -1)).toEqual([]);
    expect(topN([1, 2, 3], Number.NaN)).toEqual([]);
  });

  it("does not mutate the input", () => {
    const input = [3, 1, 2];
    expect(topN(input, 2)).toEqual([3, 1]);
    expect(input).toEqual([3, 1, 2]);
  });
});

describe("the season window is derived from the stored start date", () => {
  it("is upcoming before the start, with a countdown to the start", () => {
    const season = deriveSeason(CONFIG, ROWS, START - 3_600_000);
    expect(season.status).toBe("upcoming");
    expect(season.remainingMs).toBe(3_600_000);
    expect(season.endsAt).toBe(END);
    expect(season.winner).toBeNull();
  });

  it("is live inside the seven days, with the time left to the close", () => {
    const season = deriveSeason(CONFIG, ROWS, START + 2 * DAY);
    expect(season.status).toBe("live");
    expect(season.remainingMs).toBe(5 * DAY);
    expect(season.elapsedMs).toBe(2 * DAY);
    expect(formatLongCountdown(season.remainingMs)).toBe("5d 00h 00m 00s");
  });

  it("ends exactly at start + lengthDays, and not a millisecond before", () => {
    expect(deriveSeason(CONFIG, ROWS, END - 1).status).toBe("live");
    expect(deriveSeason(CONFIG, ROWS, END).status).toBe("ended");
    expect(deriveSeason(CONFIG, ROWS, END).remainingMs).toBe(0);
  });

  it("moves when the stored start moves — season 2 is a data edit", () => {
    const later: SeasonConfig = { ...CONFIG, id: "season-2", name: "Season 2", startsOn: "2026-12-09T00:00:00Z" };
    expect(deriveSeason(CONFIG, ROWS, END + 1).status).toBe("ended");
    expect(deriveSeason(later, ROWS, END + 1).status).toBe("live");
  });
});

describe("the top ten is the board's ranking, not a second one", () => {
  it("is exactly the first ten board rows, in the board's order and with its ranks", () => {
    const season = deriveSeason(CONFIG, ROWS, START + DAY);
    expect(season.topTen).toHaveLength(10);
    expect(season.topTen.map((entry) => entry.host)).toEqual(ROWS.slice(0, 10).map((entry) => entry.host));
    expect(season.topTen.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(season.topTen[0]?.settlements).toBe(ROWS[0]?.settlements);
  });

  it("is short rather than padded when fewer sellers settled", () => {
    expect(deriveSeason(CONFIG, ROWS.slice(0, 3), START + DAY).topTen).toHaveLength(3);
  });

  it("agrees with the rows `deriveBoard` puts on the page", () => {
    const payee = (index: number) => `0x${String(index).padStart(40, "0")}`;
    const sellers: Seller[] = [1, 2, 3].map((index) => ({
      host: `board-${index}.test`,
      category: "data",
      payees: [payee(index)],
      prices: [0.01],
      priceMin: 0.01,
      priceMax: 0.01,
      routes: 1,
      route: "/x",
      verifiedOn: "2026-12-01",
      probeStatus: "verified",
      mpp: null,
    }));
    const settlements: Settlement[] = [3, 2, 1].map((index) => ({
      tx: `0x${String(index).padStart(64, "0")}`,
      at: START + DAY - index * 60_000,
      payee: payee(index),
      payer: null,
      amountUsd: 0.01,
      provenance: "unknown-agent",
    }));
    const board = deriveBoard(settlements, sellers, START + DAY, false, CONFIG);
    expect(board.season?.topTen.map((entry) => entry.host)).toEqual(board.rows.slice(0, 10).map((entry) => entry.host));
    expect(board.season?.topTen).toEqual(
      board.rows.slice(0, 10).map((entry) => ({
        rank: entry.rank,
        host: entry.host,
        settlements: entry.settlements,
        usd: entry.usd,
        lastTx: entry.lastTx,
      })),
    );
  });
});

describe("the featured slot at the close", () => {
  it("shows the board's #1 as a provisional winner until the close is written", () => {
    const season = deriveSeason(CONFIG, ROWS, END + 1);
    expect(season.winner?.host).toBe("seller-1.test");
    expect(season.featured).toEqual({ seasonId: "season-1", host: "seller-1.test", setOn: "", confirmed: false });
    expect(season.featuredPending).toBe(true);
  });

  it("confirms a featured slot committed for this season", () => {
    const committed: SeasonConfig = {
      ...CONFIG,
      featured: { seasonId: "season-1", host: "seller-1.test", setOn: "2026-12-09" },
    };
    const season = deriveSeason(committed, ROWS, END + 1);
    expect(season.featured?.host).toBe("seller-1.test");
    expect(season.featured?.confirmed).toBe(true);
    expect(season.featuredPending).toBe(false);
  });

  it("does not let a previous season's slot confirm this one's close", () => {
    const stale: SeasonConfig = {
      ...CONFIG,
      featured: { seasonId: "season-0", host: "old-winner.test", setOn: "2026-11-01" },
    };
    const season = deriveSeason(stale, ROWS, END + 1);
    expect(season.featured?.host).toBe("seller-1.test");
    expect(season.featured?.confirmed).toBe(false);
    expect(season.featuredPending).toBe(true);
  });

  it("keeps the previous holder during the next race", () => {
    const stale: SeasonConfig = {
      ...CONFIG,
      featured: { seasonId: "season-0", host: "old-winner.test", setOn: "2026-11-01" },
    };
    expect(deriveSeason(stale, ROWS, START + DAY).featured?.host).toBe("old-winner.test");
  });

  it("names no winner when the season closed with nothing ranked", () => {
    const season = deriveSeason(CONFIG, [], END + 1);
    expect(season.winner).toBeNull();
    expect(season.featured).toBeNull();
    expect(season.featuredPending).toBe(false);
  });
});

describe("season.json is data, and it is parsed rather than trusted", () => {
  it("accepts the committed file and gives it a real seven-day window", () => {
    expect(SEASON.id).toBe("season-1");
    expect(SEASON.lengthDays).toBe(7);
    expect(Number.isFinite(Date.parse(SEASON.startsOn))).toBe(true);
    expect(deriveSeason(SEASON, ROWS, Date.parse("2026-12-08T00:00:00Z")).status).toBe("live");
  });

  it("rejects an unreadable start instant instead of rendering NaN", () => {
    expect(() => parseSeason({ ...CONFIG, startsOn: "not a date" })).toThrow(/startsOn/);
  });

  it("rejects a missing field and a bad featured slot", () => {
    const { name: _name, ...missing } = CONFIG;
    expect(() => parseSeason(missing)).toThrow(/name/);
    expect(() => parseSeason({ ...CONFIG, featured: { seasonId: "season-1", host: "" } })).toThrow(/featured\.host/);
  });
});

describe("the season card renders the derived state, not a client clock", () => {
  it("prints the countdown, the top ten and the featured slot from the same render", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { SeasonCard } = await import("@/components/board-site/BoardSections");
    const board = deriveBoard([], [], START + 2 * DAY, false, CONFIG);
    const view = { ...board, season: deriveSeason(CONFIG, ROWS, START + 2 * DAY) };
    const html = renderToStaticMarkup(SeasonCard({ board: view }) as never);
    expect(html).toContain("Season 1");
    expect(html).toContain("5d 00h 00m 00s");
    expect(html).toContain("seller-1.test");
    expect(html).toContain("Featured slot");
    expect(html).toContain("No cash and no payout");
  });
});

describe("the countdown is one formatted sample", () => {
  it("keeps days for a seven-day race and seconds for the refresh", () => {
    expect(formatLongCountdown(7 * DAY)).toBe("7d 00h 00m 00s");
    expect(formatLongCountdown(3_600_000 + 60_000 + 1_000)).toBe("01h 01m 01s");
    expect(formatLongCountdown(0)).toBe("00h 00m 00s");
    expect(formatLongCountdown(-5_000)).toBe("00h 00m 00s");
  });
});

describe("the board header carries no season block (#1158)", () => {
  it("does not render SeasonCard on either board surface — the game keeps its own host", () => {
    for (const relative of ["../src/app/board-site/page.tsx", "../src/app/board/page.tsx"]) {
      const source = readFileSync(new URL(relative, import.meta.url), "utf8");
      expect(source).not.toMatch(/\bSeasonCard\b/);
      expect(source).not.toMatch(/\bboard-season\b/);
    }
  });
});
