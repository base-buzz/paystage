import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CoinsPanel } from "@/components/arena/ArenaPanels";
import { SellersColumn } from "@/components/deck/SellersColumn";
import {
  ARENA_CAPTURE_WINDOW_NOTE,
  ARENA_WINDOW_COMPARISON,
  captureFor,
  captureWindowNote,
  formatDelta,
  formatGroupMedian,
  type ArenaCard,
} from "@/lib/arena";
import capture from "@/lib/arena-capture.generated.json";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const GENERATOR = join(ROOT, "scripts/gen-arena-capture.mjs");

type CaptureEntry = {
  transfers7d: number;
  previousTransfers7d: number;
  deltaPct: number | null;
  windowStatus: "window-ended-unchanged" | "window-moved" | "window-unknown";
  sharedWindow: boolean;
  windowEndedFrom: string | null;
  windowEndedTo: string | null;
  windowReason: string | null;
};

const byHost = capture.byHost as Record<string, CaptureEntry>;

/**
 * #1123 / R329: a difference across two different checkedAt windows is a period change, not growth.
 *
 * The test fails in two places: on the committed artefact (any numeric deltaPct attached to a host whose
 * captures do not share a checkedAt window is red), and on a fixture pair with a moved window (the generator
 * must emit deltaPct: null and the two groups with their own medians).
 */
describe("no growth figure is derived across differing checkedAt windows", () => {
  it("never attaches a numeric deltaPct to a host without a shared checkedAt window", () => {
    const entries = Object.entries(byHost);
    expect(entries.length).toBeGreaterThan(0);
    const violations = entries.filter(
      ([, entry]) =>
        entry.deltaPct !== null &&
        (!entry.sharedWindow || entry.windowStatus !== "window-ended-unchanged" || entry.windowEndedFrom !== entry.windowEndedTo),
    );
    expect(violations.map(([host]) => host)).toEqual([]);
    for (const [, entry] of entries) {
      if (!entry.sharedWindow) expect(entry.deltaPct).toBeNull();
    }
  });

  it("prints both window groups with their medians and populations", () => {
    const unchanged = ARENA_WINDOW_COMPARISON.groups["window-ended-unchanged"];
    const moved = ARENA_WINDOW_COMPARISON.groups["window-moved"];
    expect(unchanged.label).toBe("window-ended-unchanged");
    expect(moved.label).toBe("window-moved");
    expect(unchanged.medianPopulation).toBe(unchanged.n);
    expect(moved.medianPopulation).toBe(moved.n);
    expect(ARENA_CAPTURE_WINDOW_NOTE).toContain("window-ended-unchanged");
    expect(ARENA_CAPTURE_WINDOW_NOTE).toContain("window-moved");
    expect(ARENA_CAPTURE_WINDOW_NOTE).toContain(formatGroupMedian(unchanged));
    expect(ARENA_CAPTURE_WINDOW_NOTE).toContain(formatGroupMedian(moved));
    // The capture is a mixture of windows, so the moved group has real members and the page says so.
    expect(ARENA_WINDOW_COMPARISON.differs).toBe(true);
    expect(moved.n).toBeGreaterThan(0);
    expect(moved.medianChangePct).not.toBeNull();

    const card: ArenaCard = {
      rank: 1,
      host: "seller.example",
      settlements7d: 10,
      payers7d: 1,
      heat: null,
      split: { external: 1, selfFunded: 0, unknown: 0 },
      deltaPct: null,
    };
    const html = renderToStaticMarkup(
      createElement(CoinsPanel, { cards: [card], now: Date.parse("2026-12-14T00:00:00Z"), unavailable: false }),
    );
    expect(html).toContain("window-ended-unchanged");
    expect(html).toContain("window-moved");
    expect(html).toContain(formatGroupMedian(unchanged));
    expect(html).toContain(formatGroupMedian(moved));

    // The deck page itself prints the same two groups beside its Sellers column (#1123).
    const deckHtml = renderToStaticMarkup(createElement(SellersColumn));
    expect(deckHtml).toContain("window-ended-unchanged");
    expect(deckHtml).toContain("window-moved");
    expect(deckHtml).toContain(formatGroupMedian(unchanged));
    expect(deckHtml).toContain(formatGroupMedian(moved));
  });

  it("keeps the counts for a moved window but withholds the change", () => {
    const movedHost = Object.entries(byHost).find(([, entry]) => entry.windowStatus === "window-moved")?.[0];
    expect(movedHost).toBeTruthy();
    const entry = captureFor(movedHost ?? null);
    expect(entry).not.toBeNull();
    expect(entry?.transfers7d).toBeGreaterThan(0);
    expect(entry?.deltaPct).toBeNull();
    expect(captureWindowNote(entry)).toMatch(/period change, not growth/);

    const sharedHost = Object.entries(byHost).find(([, entry]) => entry.sharedWindow && entry.deltaPct !== null)?.[0];
    expect(sharedHost).toBeTruthy();
    expect(captureWindowNote(captureFor(sharedHost ?? null))).toBeNull();
  });

  it("fails a growth figure derived across differing windows (fixture: window-ended-unchanged vs window-moved)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arena-capture-window-"));
    try {
      const baseline = join(dir, "baseline.json");
      const current = join(dir, "current.json");
      const out = join(dir, "out.json");
      const row = (host: string, transfers7d: number, checkedAt: string | null) => ({ host, transfers7d, checkedAt });
      writeFileSync(
        baseline,
        JSON.stringify({
          listings: [
            row("h-unchanged", 100, "2026-11-20T00:00:00Z"),
            row("h-unchanged2", 200, "2026-11-20T01:00:00Z"),
            row("h-moved", 100, "2026-11-20T00:00:00Z"),
            row("h-moved2", 100, "2026-11-20T00:00:00Z"),
            row("h-unknown", 100, null),
          ],
        }),
      );
      writeFileSync(
        current,
        JSON.stringify([
          row("h-unchanged", 50, "2026-11-20T02:00:00Z"),
          row("h-unchanged2", 200, "2026-11-20T03:00:00Z"),
          row("h-moved", 219, "2026-12-07T00:00:00Z"),
          row("h-moved2", 200, "2026-12-07T00:00:00Z"),
          row("h-unknown", 500, "2026-12-07T00:00:00Z"),
        ]),
      );

      execFileSync(
        process.execPath,
        [GENERATOR, "--baseline", baseline, "--current", current, "--from", "2026-11-20", "--to", "2026-12-07", "--out", out],
        { encoding: "utf8" },
      );
      const generated = JSON.parse(readFileSync(out, "utf8")) as {
        byHost: Record<string, CaptureEntry>;
        windowGroups: Record<string, { label: string; n: number; medianChangePct: number | null }>;
        windowComparison: { differs: boolean; windowUnknown: { n: number } };
      };
      const rows = generated.byHost;

      // The two same-window hosts keep their signed change and form the unchanged group.
      expect(rows["h-unchanged"].deltaPct).toBe(-50);
      expect(rows["h-unchanged"].sharedWindow).toBe(true);
      expect(rows["h-unchanged2"].deltaPct).toBe(0);
      expect(generated.windowGroups["window-ended-unchanged"]).toMatchObject({
        label: "window-ended-unchanged",
        n: 2,
        medianChangePct: -25,
      });

      // The window-moved hosts have a different checkedAt date: counts kept, deltaPct withheld, only a group median.
      expect(rows["h-moved"].sharedWindow).toBe(false);
      expect(rows["h-moved"].windowStatus).toBe("window-moved");
      expect(rows["h-moved"].deltaPct).toBeNull();
      expect(rows["h-moved2"].deltaPct).toBeNull();
      expect(generated.windowGroups["window-moved"]).toMatchObject({
        label: "window-moved",
        n: 2,
        medianChangePct: 109.5,
      });

      // An unreadable checkedAt is not compared and has no median change.
      expect(rows["h-unknown"].deltaPct).toBeNull();
      expect(rows["h-unknown"].windowStatus).toBe("window-unknown");
      expect(generated.windowComparison.windowUnknown.n).toBe(1);
      expect(generated.windowComparison.differs).toBe(true);

      // The assertion that fails if a growth figure is derived across differing windows.
      for (const [, entry] of Object.entries(rows)) {
        if (!entry.sharedWindow) expect(entry.deltaPct).toBeNull();
        if (entry.deltaPct !== null) {
          expect(entry.sharedWindow).toBe(true);
          expect(entry.windowEndedFrom).toBe(entry.windowEndedTo);
        }
      }
      // A moved host's percentage is never printed as "+119%" on the card/standing path.
      expect(formatDelta(119)).toBe("+119.0%");
      const movedList = Object.values(rows).filter((entry) => !entry.sharedWindow);
      expect(movedList.every((entry) => entry.deltaPct === null)).toBe(true);

      // The guard itself throws if a caller tries to derive a growth figure across differing windows.
      const guard = (await import(new URL("../../../scripts/lib/arena-capture.mjs", import.meta.url).href)) as {
        growthPct: (a: { checkedAt: string; transfers7d: number }, b: { checkedAt: string; transfers7d: number }) => unknown;
        assertSharedWindow: (state: { shared: boolean; status: string }) => unknown;
      };
      expect(() =>
        guard.growthPct(
          { transfers7d: 100, checkedAt: "2026-11-20T00:00:00Z" },
          { transfers7d: 219, checkedAt: "2026-12-07T00:00:00Z" },
        ),
      ).toThrow(/differing checkedAt windows/);
      expect(() => guard.assertSharedWindow({ shared: false, status: "window-moved" })).toThrow(
        /differing checkedAt windows/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
