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
import {
  STALE_AFTER_DAYS,
  STALE_COHORT_EVIDENCE,
  liveFlag,
  liveFlagLabel,
  liveFlagSentence,
  livenessLabel,
  livenessVerdict,
  staleCohortSentence,
  staleCohortShort,
} from "@/lib/observatory-freshness";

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

interface FixtureProbe {
  status?: number | null;
  failed?: boolean | null;
}

interface LivenessCase {
  name: string;
  live: boolean;
  checkedAt: string;
  lastCheck?: { httpStatus: number };
  probe?: FixtureProbe;
  expect: { state: string; checkState?: string; down?: boolean; downReason?: string | null };
}

interface R878Numbers {
  readOn: string;
  snapshotAt: string;
  snapshot: string;
  probeAt: string;
  source: string;
  rows: number;
  liveTrue: number;
  liveTrueStaleOver7d: number;
  allRowsStaleOver7d: number;
  ageBucketsDays: { "7-13": number; "28-34": number };
  sample: number;
  answering: number;
  status: { "2xx/3xx": number; "4xx": number; "5xx": number; error: number };
  down: number;
}

interface R882Cohort {
  id: string;
  label: string;
  checkedFrom: string;
  checkedTo: string;
  hosts: number;
  sample: number;
  down: number;
}

interface R882Numbers {
  readOn: string;
  readOnNote: string;
  snapshotAt: string;
  probeAt: string;
  source: string;
  cohorts: R882Cohort[];
  cohortSamples: {
    host: string;
    live: boolean;
    checkedAt: string;
    readOn: string;
    lastCheck: { httpStatus: number };
    probe?: FixtureProbe;
    expectLabel: string;
  }[];
}

interface Fixture {
  schema: string;
  snapshotAt: string;
  probeAt: string;
  liveTrueStale: FixtureRow[];
  liveFalseCounterExamples: FixtureRow[];
  badCopy: { name: string; copy: string }[];
  goodCopy: { name: string; copy: string }[];
  r878: R878Numbers;
  r882: R882Numbers;
  ageAsRiskCopy: { name: string; copy: string }[];
  ageInformationalCopy: { name: string; copy: string }[];
  staleLive30d: {
    host: string;
    live: boolean;
    checkedAt: string;
    readOn: string;
    lastCheck: { httpStatus: number };
    probe?: FixtureProbe;
    expectLabel: string;
  };
  livenessCases: LivenessCase[];
  staleAsDownCopy: { name: string; copy: string }[];
  staleLiveCopy: { name: string; copy: string }[];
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

/** The visible text of a fragment, with tags and attributes removed (a `data-down-reason` is not a claim). */
function textOf(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function marketSeller(overrides: Partial<MarketSeller> = {}): MarketSeller {
  return {
    host: "stale-30d.example",
    name: null,
    settlements7d: 10,
    payers7d: 3,
    income7dUsd: 100,
    networks: ["eip155:8453"],
    base: true,
    live: true,
    checkedAt: "2026-11-23T12:00:00.000Z",
    provenance: ["observatory"],
    payees: [],
    ...overrides,
  };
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

/* #1916 / R878 — a stale check is a confidence marker, never a down state. */

describe("R878's stale-live numbers are fixture facts (#1916)", () => {
  it("carries the 12-19 counts, the 96% sample and the 2026-12-23 read date", () => {
    const r878 = FIXTURE.r878;
    expect(r878.readOn).toBe("2026-12-23");
    expect(r878.snapshotAt).toBe("2026-12-19");
    expect(r878.liveTrue).toBe(4353);
    expect(r878.liveTrueStaleOver7d).toBe(4353);
    expect(r878.allRowsStaleOver7d).toBe(4883);
    expect(r878.ageBucketsDays["28-34"]).toBe(3029);
    expect(r878.ageBucketsDays["7-13"]).toBe(1324);
    expect(r878.ageBucketsDays["28-34"] + r878.ageBucketsDays["7-13"]).toBe(r878.liveTrueStaleOver7d);
    expect(r878.sample).toBe(100);
    expect(r878.answering).toBe(96);
    expect(r878.answering / r878.sample).toBe(0.96);
    expect(r878.status["2xx/3xx"] + r878.status["4xx"]).toBe(r878.answering);
    expect(r878.status["5xx"]).toBe(1);
    expect(r878.status.error).toBe(3);
    expect(r878.down).toBe(r878.status["5xx"] + r878.status.error);
  });
});

describe("only a failed probe or a 5xx last check makes a row down (#1916)", () => {
  it("keeps a 30-day stale live:true check live with its age", () => {
    const fixture = FIXTURE.staleLive30d;
    const verdict = livenessVerdict(
      fixture.live,
      fixture.checkedAt,
      fixture.readOn,
      fixture.lastCheck,
      fixture.probe,
    );
    expect(fixture.live).toBe(true);
    expect(verdict.state).toBe("live");
    expect(verdict.down).toBe(false);
    expect(verdict.flag.state).toBe("stale");
    expect(verdict.ageDays).toBe(30);
    expect(livenessLabel(verdict)).toBe("live (checked 30d ago)");
    expect(livenessLabel(verdict)).not.toMatch(/\b(?:down|dead)\b/i);
  });

  it("keeps a stale live check with a 2xx/3xx/4xx last answer live", () => {
    for (const httpStatus of [200, 302, 403, 404]) {
      const verdict = livenessVerdict(
        true,
        "2026-11-23T12:00:00.000Z",
        "2026-12-23",
        { httpStatus },
        { status: httpStatus },
      );
      expect(verdict.state, `last check ${httpStatus}`).toBe("live");
      expect(verdict.flag.state).toBe("stale");
      expect(verdict.down).toBe(false);
    }
  });

  it("makes a live:false row with a 5xx last check down, and a failed probe down", () => {
    const last5xx = livenessVerdict(
      false,
      "2026-11-23T12:00:00.000Z",
      "2026-12-23",
      { httpStatus: 502 },
      { status: 200 },
    );
    expect(last5xx.state).toBe("down");
    expect(last5xx.downReason).toBe("last-check-5xx");
    expect(livenessLabel(last5xx)).toBe("down (last check 5xx)");

    const probeFailed = livenessVerdict(
      true,
      "2026-11-23T12:00:00.000Z",
      "2026-12-23",
      { httpStatus: 402 },
      { failed: true },
    );
    expect(probeFailed.state).toBe("down");
    expect(probeFailed.downReason).toBe("probe-failed");
    expect(livenessLabel(probeFailed)).toBe("down (probe failed)");

    const probe5xx = livenessVerdict(
      true,
      "2026-11-23T12:00:00.000Z",
      "2026-12-23",
      { httpStatus: 402 },
      { status: 503 },
    );
    expect(probe5xx.state).toBe("down");
    expect(probe5xx.downReason).toBe("probe-failed");
  });

  it("agrees with every liveness case in the fixture", () => {
    for (const testCase of FIXTURE.livenessCases) {
      const verdict = livenessVerdict(
        testCase.live,
        testCase.checkedAt,
        FIXTURE.r878.readOn,
        testCase.lastCheck,
        testCase.probe,
      );
      for (const [key, expected] of Object.entries(testCase.expect)) {
        expect(verdict[key as keyof typeof verdict], `${testCase.name}: ${key}`).toEqual(expected);
      }
    }
  });
});

describe("the market table renders the stale case as live-with-age, never down/dead (#1916)", () => {
  it("shows live (checked 30d ago) for a live:true 30-day-old check", () => {
    const rows = [marketSeller({ host: "stale-30d.example" })];
    const view = deriveMarket(rows, [], Date.parse("2026-12-23T12:00:00Z"));
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view, captureDate: "2026-12-23" }));
    const tr = rowMarkup(html, "stale-30d.example");
    expect(tr).toContain("live (checked 30d ago)");
    expect(tr).toContain('data-stale-check="true"');
    expect(tr).toContain('data-liveness-state="live"');
    expect(textOf(tr)).not.toMatch(/\b(?:down|dead)\b/i);
  });

  it("renders down only for a 5xx last check or a failed probe", () => {
    const rows = [
      marketSeller({
        host: "last-5xx.example",
        live: false,
        checkedAt: "2026-11-23T12:00:00.000Z",
        lastCheck: { httpStatus: 502, note: "HTTP 502 instead of 402" },
        probe: { status: 200, failed: false },
      }),
      marketSeller({
        host: "probe-failed.example",
        live: true,
        checkedAt: "2026-11-23T12:00:00.000Z",
        lastCheck: { httpStatus: 402, note: "valid x402 v2 terms" },
        probe: { status: null, failed: true },
      }),
    ];
    const view = deriveMarket(rows, [], Date.parse("2026-12-23T12:00:00Z"));
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view, captureDate: "2026-12-23" }));
    const last5xx = rowMarkup(html, "last-5xx.example");
    expect(last5xx).toContain("down (last check 5xx)");
    expect(last5xx).toContain('data-liveness-state="down"');
    expect(last5xx).toContain('data-down-reason="last-check-5xx"');
    expect(last5xx).not.toContain("live (checked");
    const probeFailed = rowMarkup(html, "probe-failed.example");
    expect(probeFailed).toContain("down (probe failed)");
    expect(probeFailed).toContain('data-liveness-state="down"');
    expect(probeFailed).toContain('data-down-reason="probe-failed"');
    expect(probeFailed).not.toContain("live (checked");
  });
});

describe("the category rows use the same stale-confidence rule (#1916)", () => {
  it("renders the stale live rows as live (checked Nd ago), not down", () => {
    const html = renderToStaticMarkup(createElement(BoardCategories));
    expect(html).toMatch(/live \(checked \d+d ago\)/);
    expect(html).toContain('data-liveness-state="live"');
    expect(html).toContain('data-stale-check="true"');
    expect(html).not.toContain('data-liveness-state="down"');
    expect(html).not.toContain('data-down-reason="last-check-5xx"');
    expect(html).not.toContain('data-down-reason="probe-failed"');
  });
});

/* #1923 / R882 — check age is informational, not a risk score. */

describe("both stale cohorts measured 3 of 100 down, so age is not a ranking (#1923)", () => {
  it("carries the two cohorts and the 2026-12-23 read date in the fixture", () => {
    const r882 = FIXTURE.r882;
    expect(r882.readOn).toBe("2026-12-23");
    expect(r882.readOnNote).toMatch(/R878/);
    expect(r882.snapshotAt).toBe("2026-12-19");
    expect(r882.cohorts).toHaveLength(2);
    const newer = r882.cohorts.find((cohort) => cohort.label === "12-07/08")!;
    const older = r882.cohorts.find((cohort) => cohort.label === "11-20")!;
    expect(newer).toMatchObject({ checkedFrom: "2026-12-07", checkedTo: "2026-12-08", hosts: 1324, sample: 100, down: 3 });
    expect(older).toMatchObject({ checkedFrom: "2026-11-20", checkedTo: "2026-11-20", hosts: 3029, sample: 100, down: 3 });
    expect(newer.down / newer.sample).toBe(older.down / older.sample);
    expect(newer.hosts + older.hosts).toBe(FIXTURE.r878.liveTrueStaleOver7d);
  });

  it("pins the page's cohort evidence to the fixture, read 2026-12-23", () => {
    expect(STALE_COHORT_EVIDENCE.readOn).toBe(FIXTURE.r882.readOn);
    expect(STALE_COHORT_EVIDENCE.snapshotAt).toBe(FIXTURE.r882.snapshotAt);
    expect(STALE_COHORT_EVIDENCE.probeAt).toBe(FIXTURE.r882.probeAt);
    expect(
      STALE_COHORT_EVIDENCE.cohorts.map((cohort) => [
        cohort.label,
        cohort.checkedFrom,
        cohort.checkedTo,
        cohort.hosts,
        cohort.sample,
        cohort.down,
      ]),
    ).toEqual(
      FIXTURE.r882.cohorts.map((cohort) => [
        cohort.label,
        cohort.checkedFrom,
        cohort.checkedTo,
        cohort.hosts,
        cohort.sample,
        cohort.down,
      ]),
    );
  });

  it("says check age is informational, not a risk score, and names both cohorts", () => {
    const sentence = staleCohortSentence();
    expect(sentence).toContain("Check age is informational, not a risk score");
    expect(sentence).toContain("the 12-07/08 cohort (1,324 hosts");
    expect(sentence).toContain("the 11-20 cohort (3,029 hosts");
    expect(sentence).toContain("3 of 100 down");
    expect(sentence.toLowerCase()).not.toMatch(/riskier|likelier|more likely/);
    expect(findUnsafeSentences(sentence)).toEqual([]);
    const short = staleCohortShort();
    expect(short).toContain("informational, not a risk score");
    expect(short).toContain("12-07/08 and 11-20");
    expect(short).toContain("each measured 3 of 100 down");
  });

  it("renders both stale cohorts as live (checked Nd ago), with the same copy and no age ordering", () => {
    const rows = [
      marketSeller({ host: "cohort-11-20.example", checkedAt: "2026-11-20T05:32:01.873Z", settlements7d: 10 }),
      marketSeller({ host: "cohort-12-07.example", checkedAt: "2026-12-07T21:16:40.555Z", settlements7d: 40 }),
      marketSeller({ host: "fresh.example", checkedAt: "2026-12-20T00:00:00.000Z", settlements7d: 99 }),
    ];
    const view = deriveMarket(rows, [], Date.parse("2026-12-23T12:00:00Z"));
    const html = renderToStaticMarkup(createElement(MarketTable, { market: view, captureDate: "2026-12-23" }));
    const older = rowMarkup(html, "cohort-11-20.example");
    const newer = rowMarkup(html, "cohort-12-07.example");
    expect(newer).toContain("live (checked 16d ago)");
    expect(older).toContain("live (checked 33d ago)");
    for (const tr of [newer, older]) {
      expect(tr).toContain('data-live-flag="true"');
      expect(tr).toContain('data-check-state="stale"');
      expect(tr).toContain('data-stale-check="true"');
      expect(tr).toContain('data-liveness-state="live"');
      expect(textOf(tr)).not.toMatch(/\b(?:down|dead)\b/i);
    }
    expect(html).toContain("data-check-age-not-risk");
    expect(html).toContain("informational, not a risk score");
    expect(html).toContain("the 12-07/08 cohort (1,324 hosts");
    expect(html).toContain("the 11-20 cohort (3,029 hosts");
    // The table orders by reported transfers, never by the check date: the freshest row
    // (99 settlements) leads and the oldest check (10 settlements) trails.
    expect(html.indexOf('data-row-key="fresh.example"')).toBeLessThan(html.indexOf('data-row-key="cohort-12-07.example"'));
    expect(html.indexOf('data-row-key="cohort-12-07.example"')).toBeLessThan(html.indexOf('data-row-key="cohort-11-20.example"'));
  });

  it("prints the same informational copy on the category rows", () => {
    const html = renderToStaticMarkup(createElement(BoardCategories));
    expect(html).toContain("data-check-age-not-risk");
    expect(html).toContain("informational, not a risk score");
    expect(html).toContain("the 12-07/08 cohort (1,324 hosts");
    expect(html).toContain("the 11-20 cohort (3,029 hosts");
    expect(html).toMatch(/live \(checked \d+d ago\)/);
  });

  it("the fixture's age-as-risk copy cases are distinct from the approved sentence", () => {
    expect(FIXTURE.ageAsRiskCopy.length).toBeGreaterThan(0);
    for (const bad of FIXTURE.ageAsRiskCopy) {
      expect(bad.copy.toLowerCase()).toMatch(/riskier|likelier|likely|filter|rank|risk score|down rate/);
    }
    expect(FIXTURE.ageInformationalCopy.some((good) => good.copy.includes("informational, not a risk score"))).toBe(true);
    expect(findUnsafeSentences(staleCohortSentence())).toEqual([]);
  });
});
