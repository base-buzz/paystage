import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BoardCategories } from "@/components/board-site/BoardCategories";
import { MarketTable } from "@/components/board-site/MarketSections";
import { deriveMarket } from "@/lib/board-model";
import { CATEGORY_CAPTURE } from "@/lib/board-categories";
import type { MarketSeller } from "@/lib/listings";
import { findUnsafeSentences } from "@/lib/observatory-copy";
import { STALE_AFTER_DAYS, liveFlag, liveFlagLabel, liveFlagSentence } from "@/lib/observatory-freshness";

/**
 * #1912 / R819 — the observatory's live flag is the answer to its last check, never a prediction.
 *
 * On 12-19 four hosts that were down read live:true / uptime72h:100 because their checkedAt was
 * 11-20 or 12-07, and five live:false hosts answered 200/403 on 12-22. The flag is shown only
 * beside the age of the check that produced it; a check older than 7 days is marked "stale check".
 */
interface FixtureRow {
  host: string;
  live: boolean;
  uptime72h: number;
  checkedAt: string;
  lastCheck: { httpStatus: number; note: string };
  downOnSnapshot: boolean;
  probeStatus: number;
}

interface Fixture {
  schema: string;
  snapshotAt: string;
  probeAt: string;
  liveTrueStale: FixtureRow[];
  liveFalseCounterExamples: FixtureRow[];
  badCopy: { name: string; copy: string }[];
  goodCopy: { name: string; copy: string }[];
}

const FIXTURE = JSON.parse(
  readFileSync(new URL("../../../scripts/fixtures/liveness-check-age-2026-12-19.json", import.meta.url), "utf8"),
) as Fixture;

const CAPTURE = FIXTURE.snapshotAt;
const NOW = Date.parse(`${CAPTURE}T12:00:00Z`);

function seller(row: FixtureRow, index: number): MarketSeller {
  return {
    host: row.host,
    name: null,
    settlements7d: 10 + index,
    payers7d: 3,
    income7dUsd: 100,
    networks: ["eip155:8453"],
    base: true,
    live: row.live,
    checkedAt: row.checkedAt,
    provenance: ["observatory"],
    payees: [],
  };
}

function rowMarkup(html: string, host: string): string {
  return html.match(new RegExp(`<tr[^>]*data-row-key="${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[\\s\\S]*?</tr>`))?.[0] ?? "";
}

describe("the live flag is aged against its check (#1912 / R819)", () => {
  it("flags the four 12-19 live:true / uptime 100 hosts as stale", () => {
    expect(FIXTURE.liveTrueStale).toHaveLength(4);
    for (const row of FIXTURE.liveTrueStale) {
      expect(row.live).toBe(true);
      expect(row.uptime72h).toBe(100);
      expect(row.downOnSnapshot).toBe(true);
      const flag = liveFlag(row.live, row.checkedAt, CAPTURE);
      expect(flag.state).toBe("stale");
      expect(flag.staleLive).toBe(true);
      expect(flag.ageDays).not.toBeNull();
      expect(flag.ageDays!).toBeGreaterThan(STALE_AFTER_DAYS);
      expect(liveFlagLabel(flag)).toContain("stale check");
      expect(liveFlagLabel(flag)).not.toMatch(/predict/i);
    }
    const dates = new Set(FIXTURE.liveTrueStale.map((row) => liveFlag(row.live, row.checkedAt, CAPTURE).checkedOn));
    expect(dates.has("2026-11-20")).toBe(true);
    expect(dates.has("2026-12-07")).toBe(true);
  });

  it("keeps the five live:false hosts as the counter-example that answers 200/403", () => {
    expect(FIXTURE.liveFalseCounterExamples).toHaveLength(5);
    for (const row of FIXTURE.liveFalseCounterExamples) {
      expect(row.live).toBe(false);
      expect(row.uptime72h).toBe(0);
      expect([200, 403]).toContain(row.probeStatus);
      const flag = liveFlag(row.live, row.checkedAt, CAPTURE);
      expect(flag.state).toBe("stale");
      expect(flag.staleLive).toBe(false);
      expect(liveFlagLabel(flag)).toContain("live:false");
    }
  });

  it("uses the 7-day rule, and a check date is never silently fresh", () => {
    expect(liveFlag(true, "2026-12-12", "2026-12-19").state).toBe("checked");
    expect(liveFlag(true, "2026-12-11", "2026-12-19").state).toBe("stale");
    expect(liveFlag(true, null, CAPTURE)).toMatchObject({ state: "undated", ageDays: null });
    expect(liveFlagLabel(liveFlag(true, null, CAPTURE))).toContain("cannot be aged");
    expect(liveFlag(null, "2026-12-18", CAPTURE)).toMatchObject({ state: "unflagged", live: null });
  });
});

describe("the live-flag sentence never calls the flag predictive (#1912)", () => {
  it("counts the stale rows and passes the #776 copy guard", () => {
    const flags = [...FIXTURE.liveTrueStale, ...FIXTURE.liveFalseCounterExamples].map((row) =>
      liveFlag(row.live, row.checkedAt, CAPTURE),
    );
    const sentence = liveFlagSentence(flags, CAPTURE);
    expect(sentence).toContain("9 listings carry one");
    expect(sentence).toContain("9 of them have a check older than 7 days");
    expect(sentence).toContain("4 of those read live:true");
    expect(sentence).toContain("not a prediction");
    expect(sentence.toLowerCase()).not.toContain("uptime72h");
    expect(findUnsafeSentences(sentence)).toEqual([]);
  });
});

describe("the market table prints the flag beside its check age (#1912)", () => {
  it("renders the four 12-19 live:true hosts with a stale check, date and age", () => {
    const rows = [...FIXTURE.liveTrueStale, ...FIXTURE.liveFalseCounterExamples];
    const view = deriveMarket(rows.map(seller), [], NOW);
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view, captureDate: CAPTURE }));
    for (const row of FIXTURE.liveTrueStale) {
      const tr = rowMarkup(html, row.host);
      expect(tr).toContain('data-live-flag="true"');
      expect(tr).toContain('data-check-state="stale"');
      expect(tr).toContain('data-stale-check="true"');
      expect(tr).toContain("stale check");
      expect(tr).toMatch(/last checked \d{4}-\d{2}-\d{2}/);
      expect(tr).toMatch(/\d+d old/);
    }
    for (const row of FIXTURE.liveFalseCounterExamples) {
      const tr = rowMarkup(html, row.host);
      expect(tr).toContain('data-live-flag="false"');
      expect(tr).toMatch(/last checked \d{4}-\d{2}-\d{2}/);
    }
    expect(html).not.toMatch(/uptime72h/i);
    expect(html).toContain("not a prediction");
  });
});

describe("the category rows print the flag beside its check age (#1912)", () => {
  it("shows the observatory check date and the stale-check badge for an old live flag", () => {
    const html = renderToStaticMarkup(createElement(BoardCategories));
    expect(html).toContain(`data-checked-at="2026-12-07"`);
    expect(html).toContain("last checked 2026-12-07");
    expect(html).toContain('data-stale-check="true"');
    expect(html).toContain("stale check");
    expect(html).toContain(`${CATEGORY_CAPTURE.at}`);
    expect(html).not.toMatch(/uptime72h/i);
  });
});
