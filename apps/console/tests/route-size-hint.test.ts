import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RouteLeaderboard } from "@/components/board-site/RouteLeaderboard";
import {
  ROUTE_LEADERBOARD,
  SIZE_HINT_MEANING,
  sizeHintLabel,
  type LeaderboardRoute,
} from "@/lib/route-leaderboard";

function text(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

const ALL_ROWS: LeaderboardRoute[] = [
  ...ROUTE_LEADERBOARD.rows.clean,
  ...ROUTE_LEADERBOARD.rows.flagged,
  ...ROUTE_LEADERBOARD.rows.malformed,
];

describe("#1301 advertised size hints on the route view", () => {
  it("carries a parsed size hint with its unit for routes that state one, and null for routes that do not", () => {
    const seeded = ALL_ROWS.find((row) => row.sizeHint?.text === "first ~48 items");
    expect(seeded).toBeDefined();
    expect(seeded!.sizeHint).toEqual({ text: "first ~48 items", number: 48, unit: "items" });
    expect(seeded!.host).toBe("api.shopsocial-api.workers.dev");

    const withHints = ALL_ROWS.filter((row) => row.sizeHint !== null);
    const withoutHints = ALL_ROWS.filter((row) => row.sizeHint === null);
    expect(withHints.length).toBeGreaterThan(0);
    expect(withoutHints.length).toBeGreaterThan(0);
    for (const row of withHints) {
      expect(typeof row.sizeHint!.text).toBe("string");
      expect(Number.isFinite(row.sizeHint!.number)).toBe(true);
      expect(row.sizeHint!.text.toLowerCase()).toContain(row.sizeHint!.unit.toLowerCase());
    }

    const hinted = ROUTE_LEADERBOARD.rows.sizeHints;
    expect(hinted.length).toBe(98);
    expect(hinted.find((row) => row.host === "agent-search.centorprat.workers.dev" && row.path === "/research")?.sizeHint).toEqual({
      text: "8 pages",
      number: 8,
      unit: "pages",
    });
    expect(hinted.find((row) => row.host === "apexfaucet.xyz" && row.path === "/api/x402/site-extract-lite")?.sizeHint).toEqual({
      text: "up to 5 pages",
      number: 5,
      unit: "pages",
    });
    expect(hinted.find((row) => row.path.endsWith("social_youtube_shorts"))?.sizeHint).toEqual({
      text: "first ~48 items",
      number: 48,
      unit: "items",
    });
    expect(hinted.some((row) => row.host === "x402helper.xyz" && row.sizeHint?.text === "up to 100 records")).toBe(true);
  });

  it("labels the field advertised and every row with its text or not stated", () => {
    expect(sizeHintLabel({ sizeHint: { text: "up to 100 results", number: 100, unit: "results" } })).toBe(
      "advertised: up to 100 results",
    );
    expect(sizeHintLabel({ sizeHint: null })).toBe("not stated");

    const markup = renderToStaticMarkup(createElement(RouteLeaderboard));
    const copy = text(markup);
    expect(markup).toContain("Advertised size hint");
    expect(markup).toContain('data-route-table="hints"');
    expect(copy).toContain("advertised: 8 pages");
    expect(copy).toContain("advertised: up to 5 pages");
    expect(copy).toContain("advertised: first ~48 items");
    expect(copy).toContain("not stated");
    expect(copy).toContain("Size hints are prose, not measurements.");
    expect(copy).toContain(SIZE_HINT_MEANING);
    expect(copy).toContain("not a measured payload size");
    expect(markup).toContain("data-size-hint-note");
  });

  it("keeps the hint in a host-filtered view and never invents a hint for a description without one", () => {
    const markup = renderToStaticMarkup(
      createElement(RouteLeaderboard, { search: { origin: "api.shopsocial-api.workers.dev" } }),
    );
    const copy = text(markup);
    expect(copy).toContain("advertised: first ~48 items");
    expect(copy).toContain("advertised: up to 10 pages");
    expect(copy).toContain("not stated");
    expect(copy).toContain("Size hints are prose, not measurements.");
    const source = ALL_ROWS.find((row) => row.host === "api.shopsocial-api.workers.dev" && row.sizeHint === null);
    expect(source).toBeDefined();
  });
});
