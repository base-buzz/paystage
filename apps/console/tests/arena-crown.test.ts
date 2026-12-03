import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaSocial } from "@/components/arena/ArenaSocialPanels";
import {
  CROWN_CONSIDERATION,
  CROWN_RULE,
  buildSeasonRecords,
  deriveCrown,
  soloLadder,
  type BeaconRow,
  type CrownHold,
  type SeasonWindow,
} from "@/lib/arena-social";

/**
 * #677: the crown is the top of the season ladder, derived from the settlement window on every read.
 *
 * These tests are the row's guard: there is no stored holder to grant, the date is the first day of the current run
 * at the top, a new top scorer displaces the holder on the next read, and no crown copy implies payment.
 */

const WINDOWS: readonly SeasonWindow[] = [
  { id: "season-1", name: "Season 1", startsOn: "2026-12-02", endsOn: null },
];

const TODAY = "2026-12-06";

function crownOf(rows: readonly BeaconRow[], today = TODAY): CrownHold | null {
  return deriveCrown(rows, { today, windows: WINDOWS });
}

describe("the crown is derived from the ladder, never stored", () => {
  it("names the top of the derived ladder, not a passed-in holder", () => {
    const rows: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 10 },
      { player: "grace", day: "2026-12-02", points: 30 },
      { player: "linus", day: "2026-12-03", points: 5 },
    ];

    const crown = crownOf(rows);
    expect(crown).toMatchObject({ handle: "grace", points: 30, since: "2026-12-02" });

    // The same rows the ladder reads, ranked by the same function: the crown cannot disagree with rank 1.
    const ladder = soloLadder(
      buildSeasonRecords(rows, [], WINDOWS).find((season) => season.id === "season-1") ?? null,
    );
    expect(crown?.handle).toBe(ladder[0]?.handle);
    expect(crown?.points).toBe(ladder[0]?.points);
  });

  it("derives the same seat from the same rows on every read", () => {
    const rows: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 10 },
      { player: "grace", day: "2026-12-03", points: 20 },
    ];
    expect(crownOf(rows)).toEqual(crownOf(rows));
  });

  it("has no holder when the window has recorded no settlement", () => {
    expect(crownOf([])).toBeNull();
    // A pre-season row is not a claim on this window's seat.
    expect(crownOf([{ player: "ada", day: "2026-12-01", points: 999 }])).toBeNull();
  });

  it("does not let a pre-season leader keep a seat the current window has not granted", () => {
    const crown = crownOf([
      { player: "ada", day: "2026-12-01", points: 999 },
      { player: "grace", day: "2026-12-02", points: 5 },
    ]);
    expect(crown).toMatchObject({ handle: "grace", points: 5, since: "2026-12-02" });
  });
});

describe("the date the seat was taken is the first day of the current run", () => {
  it("moves the date to the day a lead is retaken", () => {
    const rows: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 10 }, // ada leads
      { player: "ada", day: "2026-12-03", points: 10 }, // ada still leads
      { player: "grace", day: "2026-12-04", points: 50 }, // grace overtakes
      { player: "ada", day: "2026-12-05", points: 100 }, // ada retakes: 120 vs 50
    ];

    expect(crownOf(rows)).toMatchObject({
      handle: "ada",
      points: 120,
      since: "2026-12-05",
      asOf: "2026-12-05",
      previousHandle: "grace",
    });
  });

  it("keeps the date at the start of the run while the same holder keeps scoring", () => {
    const rows: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 10 },
      { player: "grace", day: "2026-12-02", points: 5 },
      { player: "ada", day: "2026-12-05", points: 10 },
    ];
    expect(crownOf(rows)).toMatchObject({ handle: "ada", since: "2026-12-02", asOf: "2026-12-05" });
  });

  it("does not use a future day, a malformed day or a negative point", () => {
    const rows: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 10 },
      { player: "grace", day: "2026-12-07", points: 999 }, // after today
      { player: "linus", day: "not-a-day", points: 999 },
      { player: "mira", day: "2026-12-03", points: -5 },
    ];
    expect(crownOf(rows)).toMatchObject({ handle: "ada", points: 10, since: "2026-12-02" });
  });
});

describe("overtaking follows the settlement window, not a request", () => {
  it("displaces the holder on the next read when a new top scorer is recorded", () => {
    const before: BeaconRow[] = [
      { player: "ada", day: "2026-12-02", points: 20 },
      { player: "grace", day: "2026-12-02", points: 10 },
    ];
    expect(crownOf(before, "2026-12-02")).toMatchObject({ handle: "ada", since: "2026-12-02" });

    // The only change is one more recorded settlement day. No holder field was written and no request was made.
    const after: BeaconRow[] = [...before, { player: "grace", day: "2026-12-03", points: 30 }];
    expect(crownOf(after, "2026-12-03")).toMatchObject({
      handle: "grace",
      points: 40,
      since: "2026-12-03",
      previousHandle: "ada",
    });

    // The ladder the page already renders agrees: rank 1 changed too.
    const ladder = soloLadder(
      buildSeasonRecords(after, [], WINDOWS).find((season) => season.id === "season-1") ?? null,
    );
    expect(ladder[0]?.handle).toBe("grace");
  });

  it("carries the provenance split of the seat and never sums it differently from the points", () => {
    const crown = crownOf([
      { player: "ada", day: "2026-12-02", points: 30, provenance: "external" },
      { player: "ada", day: "2026-12-03", points: 10, provenance: "self-funded" },
      { player: "ada", day: "2026-12-04", points: 5 },
    ]);
    expect(crown).toMatchObject({
      handle: "ada",
      points: 45,
      split: { external: 30, selfFunded: 10, unknown: 5 },
    });
    expect(crown!.split.external + crown!.split.selfFunded + crown!.split.unknown).toBe(crown!.points);
  });
});

describe("the crown panel states the holder, the date and the consideration", () => {
  const CROWN: CrownHold = {
    handle: "grace",
    points: 40,
    split: { external: 40, selfFunded: 0, unknown: 0 },
    since: "2026-12-03",
    asOf: "2026-12-03",
    previousHandle: "ada",
  };

  function render(crown: CrownHold | null, unavailable = false): string {
    return renderToStaticMarkup(
      createElement(ArenaSocial, {
        seasons: buildSeasonRecords(
          [
            { player: "ada", day: "2026-12-02", points: 20 },
            { player: "grace", day: "2026-12-02", points: 10 },
            { player: "grace", day: "2026-12-03", points: 30 },
          ],
          [],
          WINDOWS,
        ),
        currentSeasonId: "season-1",
        unavailable,
        reason: unavailable ? "unreachable" : null,
        crown,
        initialTab: "solo",
      }),
    );
  }

  it("names the holder and the date they took the seat", () => {
    const html = render(CROWN);
    expect(html).toContain("data-arena-crown");
    expect(html).toContain('data-crown-holder="grace"');
    expect(html).toContain('data-crown-since="2026-12-03"');
    expect(html).toContain("grace");
    expect(html).toContain("holds the crown since");
    expect(html).toContain("2026-12-03");
    // The seat carries the same composition formatter as every other rank.
    expect(html).toContain("#1 · 40 pts · 100% external / 0% self-funded");
  });

  it("states the rule and that no money changes hands", () => {
    const html = render(CROWN);
    expect(html).toContain(CROWN_RULE);
    expect(html).toContain(CROWN_CONSIDERATION);
    expect(html).toContain("No money changes hands for the crown");
    expect(html).toContain("no prize, no fee, no purchase");
  });

  it("has no crown string that implies payment", () => {
    const html = render(CROWN);
    const start = html.indexOf("data-arena-crown");
    const end = html.indexOf("data-arena-join-notice");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    // The consideration line is a denial; read the rest of the crown copy without it.
    const crownCopy = html.slice(start, end).replace(CROWN_CONSIDERATION, "");
    expect(crownCopy).not.toMatch(
      /\b(payout|prize|fee|purchase|buy|price|payment|pay|paid|reward|deposit|stake|wager|withdraw)\b/i,
    );
  });

  it("says the crown is unreadable rather than empty when the window cannot be read", () => {
    const html = render(null, true);
    expect(html).toContain("The crown is unreadable");
    expect(html).not.toContain("No one holds the crown yet");
  });
});
