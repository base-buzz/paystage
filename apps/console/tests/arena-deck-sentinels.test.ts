import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ArenaDeck } from "@/components/deck/ArenaDeck";
import { DeckSocial } from "@/components/deck/DeckSocial";
import type { ArenaLedger } from "@/lib/arena";
import { OPENING_RULE, type SeasonRecord } from "@/lib/arena-social";

/**
 * #1335 — the live-page reader expects the social layer's sentinels on the402pump.fun/arena.
 *
 * The deck rebuild (#1151) dropped the social section from the page while the reader, the classes, the all-time
 * ladder and the join control stayed in the tree. These cases pin the rendered HTML a stranger (and
 * `check-live-pages.mjs`, which strips tags and scripts) actually receives, not just the component's exports.
 */
const NOW = Date.parse("2026-12-15T07:00:00Z");

const LEDGER: ArenaLedger = {
  settlements: 0,
  grossUsd: 0,
  externalUsd: 0,
  selfFundedUsd: 0,
  unknownUsd: 0,
  tape: [],
};

const SEASON: SeasonRecord = {
  id: "season-1",
  name: "Season 1",
  startsOn: "2026-12-02",
  endsOn: null,
  closed: false,
  scores: [
    {
      handle: "ada",
      points: 30,
      split: { external: 30, selfFunded: 0, unknown: 0 },
      class: "prober",
      guild: null,
    },
  ],
};

/** The same text extraction `check-live-pages.mjs` uses: scripts and styles removed, tags stripped. */
function visibleText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the live-page sentinels are in the rendered arena HTML", () => {
  it("renders Prober and All-time in the default deck shell", () => {
    const html = renderToStaticMarkup(
      createElement(ArenaDeck, { ledger: LEDGER, now: NOW, unavailable: false }),
    );
    const text = visibleText(html);
    expect(text.toLowerCase()).toContain("prober");
    expect(text.toLowerCase()).toContain("all-time");
  });

  it("keeps the social ladders, achievements and join control reachable on Rewards", () => {
    const html = renderToStaticMarkup(
      createElement(DeckSocial, {
        seasons: [SEASON],
        currentSeasonId: "season-1",
        unavailable: false,
        reason: null,
        crown: null,
        awards: [],
      }),
    );
    expect(html).toContain("Prober");
    expect(html).toContain("All-time");
    expect(html).toContain("ada");
    expect(html).toContain("30 pts");
  });

  it("answers the #join anchor in the default view", () => {
    const html = renderToStaticMarkup(
      createElement(ArenaDeck, { ledger: LEDGER, now: NOW, unavailable: false }),
    );
    expect(html).toContain('id="join"');
    expect(html).toContain(OPENING_RULE);
  });

  it("wires the Rewards tab and passes the social read through the page", () => {
    const leaderboard = readFileSync(new URL("../src/components/deck/LeaderboardColumn.tsx", import.meta.url), "utf8");
    const page = readFileSync(new URL("../src/app/arena/page.tsx", import.meta.url), "utf8");
    expect(leaderboard).toContain('data-deck-panel="rewards"');
    expect(leaderboard).toContain("DeckSocial");
    expect(page).toContain("readArenaSocial");
    expect(page).toContain("currentSeasonId");
  });
});
