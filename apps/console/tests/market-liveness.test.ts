/**
 * #1354 / R381 — the liveness definition, its dated probe split, and the dead-count copy guard.
 *
 * The observatory capture's `live` field is a path probe at a listed path, dated by each host's
 * `checkedAt`. R381's root sweep of the same 5,635 hosts is a different probe: 945 root-dead, of
 * which 578 answered at their listed path and 699 did not answer at their listed path but answer
 * 200 at the root. A root 404 is not a dead provider.
 *
 * This file pins those figures and re-runs the rule the ops check owns: every "N … dead" sentence
 * on the liveness copy surfaces must name a probe (path or root) and a date, and no sentence may
 * call a root-404 host dead.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { MARKET_LIVENESS, marketLivenessSentences } from "@/lib/market-liveness";
import { deadPathCountSentence } from "@/lib/dead-path-probe";
import { coverageSentence } from "@/lib/page-path-liveness";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));

/** The five copy surfaces the ops check owns (#1354). */
const COPY_SURFACES = [
  "apps/console/src/components/board-site/MarketSections.tsx",
  "apps/console/src/lib/market-liveness.ts",
  "apps/console/src/lib/market-liveness.generated.json",
  "apps/console/src/lib/page-path-liveness.ts",
  "apps/console/src/lib/dead-path-probe.ts",
] as const;

/**
 * The probe/date rule, kept faithful to `/work/.wt/ops-run/bin/lib/market-liveness.mjs`
 * (`findDeadCountProblems` / `findRoot404DeadProblems`) so the paystage suite fails on the
 * same sentence the ops check fails on.
 */
const PROBE_NAMED = [
  /\bpath\s+probe\b/i,
  /\bprobed\s+(?:at\s+)?(?:a\s+|the\s+|each\s+)?listed\s+path\b/i,
  /\blisted\s+path\b/i,
  /\broot\s+probe\b/i,
  /\broot\s+sweep\b/i,
  /\b(?:at|from|on)\s+(?:the\s+|a\s+|each\s+)?(?:host\s+)?root\b/i,
  /\bhost\s+root\b/i,
  /\broot[- ]dead\b/i,
  /\bpath[- ]dead\b/i,
  /https?:\/\/<host>\//i,
  /probe\s*[:=]\s*["']?(?:path|root)["']?/i,
];

const DATE_NAMED = [
  /\b(?:19|20)\d{2}-\d{2}-\d{2}\b/,
  /\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(?:19|20)\d{2}\b/i,
  /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+(?:19|20)\d{2}\b/i,
];

const COUNT = String.raw`(?<![\w.-])\d[\d,]*(?![\w-])`;
const DEAD_COUNT_RES = [
  new RegExp(`${COUNT}\\s+(?:(?:[A-Za-z][\\w-]*|not|are|were|is|was|be|been)\\s+){0,3}(?:root-|path-)?dead\\b`, "i"),
  new RegExp(`\\b(?:root-|path-)?dead\\b(?:\\s+count)?[\\s:=-]{1,3}${COUNT}`, "i"),
  new RegExp(`\\bdead\\b[^.;|]{0,40}?\\b(?:of|at|is|are|were|was|count)\\b[^.;|]{0,20}?${COUNT}`, "i"),
];

function normalize(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function sentences(text: string): string[] {
  return normalize(text)
    .split(/(?<=[.!?])\s+/)
    .flatMap((part) => part.split(/\n+/))
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function deadCountProblems(text: string): { sentence: string; missing: string[] }[] {
  const problems: { sentence: string; missing: string[] }[] = [];
  for (const sentence of sentences(text)) {
    const counted = sentence.replace(
      /\b(?:is|are|was|were|be|been)?\s*(?:not|never)\s+(?:a\s+)?(?:counted\s+)?dead(?:\s+(?:provider|providers|host|hosts))?\b/gi,
      "safe",
    );
    if (!DEAD_COUNT_RES.some((re) => re.test(counted))) continue;
    const missing: string[] = [];
    if (!PROBE_NAMED.some((re) => re.test(sentence))) missing.push("probe (path or root)");
    if (!DATE_NAMED.some((re) => re.test(sentence))) missing.push("date");
    if (missing.length > 0) problems.push({ sentence, missing });
  }
  return problems;
}

function root404DeadProblems(text: string): string[] {
  const problems: string[] = [];
  for (const sentence of sentences(text)) {
    const root404 = /\broot(?:\s+|[- ])(?:(?:answer(?:s|ed)?|return(?:s|ed)?|is|was)\s+)?404\b|\b404\s+at\s+(?:the\s+)?root\b/i.test(sentence);
    const dead = /\b(?:dead|dead providers?|dead hosts?)\b/i.test(sentence);
    const negated =
      /\bnot\s+(?:a\s+)?dead\b|\bnever\s+(?:a\s+)?dead\b|\b(?:not|never)\s+counted\s+dead\b|\bis\s+not\s+dead\b|\b0\s+(?:are\s+)?(?:counted\s+)?dead\b/i.test(
        sentence,
      );
    if (root404 && dead && !negated) problems.push(sentence);
  }
  return problems;
}

const readSurface = (relative: string): string => readFileSync(resolve(REPO_ROOT, relative), "utf8");

describe("#1354 the liveness definition carries the root-vs-path split", () => {
  it("pins 945 root-dead / 578 live-but-root-dead / 699 not-live-but-root-alive on the 5,635 capture", () => {
    expect(MARKET_LIVENESS.pathProbe.total).toBe(5635);
    expect(MARKET_LIVENESS.rootSweep.rootDead).toBe(945);
    expect(MARKET_LIVENESS.crossTab.liveButRootDead).toBe(578);
    expect(MARKET_LIVENESS.crossTab.notLiveButRootAlive).toBe(699);
    expect(MARKET_LIVENESS.crossTab.disagreement).toBe(1277);
    expect(MARKET_LIVENESS.pathProbe.live).toBe(4569);
    expect(MARKET_LIVENESS.pathProbe.notLive).toBe(1066);
    // the cross-tab closes and the root sweep never replaces the path probe
    expect(MARKET_LIVENESS.crossTab.rootDead + MARKET_LIVENESS.crossTab.rootAlive).toBe(5635);
    expect(MARKET_LIVENESS.crossTab.liveButRootDead + MARKET_LIVENESS.crossTab.notLiveButRootDead).toBe(945);
    expect(MARKET_LIVENESS.crossTab.liveButRootDead + MARKET_LIVENESS.crossTab.notLiveButRootAlive).toBe(1277);
    expect(MARKET_LIVENESS.rootSweep.probe).toBe("root");
    expect(MARKET_LIVENESS.pathProbe.probe).toBe("path");
  });

  it("says a liveness/dead count is a path probe at a listed path, dated, with the root a separate probe", () => {
    const definition = MARKET_LIVENESS.definition;
    expect(definition).toMatch(/path probe/i);
    expect(definition).toMatch(/listed path/i);
    expect(definition).toMatch(/dated/i);
    expect(definition).toMatch(/root/i);
    expect(definition).toMatch(/never replaces|separate probe/i);
    expect(definition).toMatch(/root 404 is not a dead provider/i);

    const copy = marketLivenessSentences().join(" ");
    expect(copy).toMatch(/path probe at a listed path/i);
    expect(copy).toMatch(/2026-11-20 through 2026-12-08/);
    expect(copy).toMatch(/945 hosts are root-dead/);
    expect(copy).toMatch(/578 that answered at their listed path/);
    expect(copy).toMatch(/699 that did not answer at their listed path but answer 200 at the root/);
  });

  it("queues the 1,066 not-live hosts for a dated path re-check rather than a root probe", () => {
    expect(MARKET_LIVENESS.recheckQueue.count).toBe(1066);
    expect(MARKET_LIVENESS.recheckQueue.probe).toBe("path");
    expect(MARKET_LIVENESS.recheckQueue.probeAt).toBe("a listed path");
    expect(MARKET_LIVENESS.recheckQueue.replacedByRootProbe).toBe(false);
    expect(MARKET_LIVENESS.copy.queue).toMatch(/1,066 not-live hosts are queued for a dated path re-check/i);
    expect(MARKET_LIVENESS.copy.queue).toMatch(/rather than replaced by a root probe/i);
  });

  it("the dead-path and page-path sentences name their probe and date", () => {
    const dead = deadPathCountSentence();
    expect(dead).toMatch(/2026-12-06/);
    expect(dead).toMatch(/listed path/i);
    expect(dead).toMatch(/dead at that listed path/i);
    const page = coverageSentence();
    expect(page).toMatch(/path probe at each listed path/i);
    expect(page).toMatch(/2026-12-05/);
  });

  it("fails when a dead count names neither a probe nor a date, and passes on the shipped copy", () => {
    expect(deadCountProblems("Of the 370 hosts, 173 are dead.")).toEqual([
      { sentence: "Of the 370 hosts, 173 are dead.", missing: ["probe (path or root)", "date"] },
    ]);
    expect(deadCountProblems("On 2026-12-16 a root sweep found 945 root-dead hosts.")).toEqual([]);
    expect(deadCountProblems("A path probe at a listed path on 2026-12-06 found 173 dead.")).toEqual([]);

    const violations: string[] = [];
    for (const relative of COPY_SURFACES) {
      const text = readSurface(relative);
      for (const problem of deadCountProblems(text)) {
        violations.push(`${relative}: "${problem.sentence}" — dead count names no ${problem.missing.join(" or ")}`);
      }
      for (const sentence of root404DeadProblems(text)) {
        violations.push(`${relative}: "${sentence}" — calls root-404 hosts dead; a root 404 is not a dead provider`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("never calls the root-dead count 'not live'", () => {
    // the path-probe not-live count is 1,066; the root-dead count is 945 and is a different probe
    expect(MARKET_LIVENESS.copy.rootSweep).toMatch(/different probe at https:\/\/<host>\//);
    expect(MARKET_LIVENESS.copy.rootSweep).toMatch(/root-dead/);
    expect(MARKET_LIVENESS.copy.rootSweep).not.toMatch(/are not live/);
    expect(MARKET_LIVENESS.copy.liveness).toMatch(/1,066.*did not/);
  });
});
