import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import backlogMirror from "@/lib/backlog.generated.json";
import { deriveLoopCounts, loopCountsLine } from "@/lib/loop-counts";
import { GET as llmsTxt } from "@/app/llms.txt/route";
import { GET as llmsFull } from "@/app/llms-full.txt/route";

/**
 * #952: `/llms.txt` and `/llms-full.txt` state the open-row count and the loop's closed count, both derived from the
 * committed backlog mirror and dated with the mirror's own `generatedAt` — never typed and never stamped with the
 * build clock. The failure this guards is a page that keeps claiming a number long after the number changed.
 */
const ROOT = join(import.meta.dirname, "..");
const MAPS = [
  { route: "src/app/llms.txt/route.ts", name: "/llms.txt", get: llmsTxt },
  { route: "src/app/llms-full.txt/route.ts", name: "/llms-full.txt", get: llmsFull },
];

describe("backlog counts in the llms maps", () => {
  it("derives open and closed from the mirror's rows, dated from the mirror, not the clock", () => {
    const counts = deriveLoopCounts(backlogMirror);
    const rows = backlogMirror.items;
    // An independent recount, so a bug in the module's filter cannot pass by checking itself.
    expect(counts.openRows).toBe(rows.filter((row) => row.done === false).length);
    expect(counts.closedRows).toBe(rows.filter((row) => row.done === true).length);
    expect(counts.openRows + counts.closedRows).toBe(rows.length);
    expect(counts.asOf).toBe(backlogMirror.generatedAt.slice(0, 10));
    // The mirror's own summary block must agree with the rows it summarises.
    expect(counts.openRows).toBe(backlogMirror.counts.open);
    expect(counts.closedRows).toBe(backlogMirror.counts.done);
  });

  it("renders the same derived line, with its date, in both maps", async () => {
    const expected = loopCountsLine(deriveLoopCounts(backlogMirror));
    expect(expected).toMatch(/^open rows: \d+ · closed: \d+ · derived \d{4}-\d{2}-\d{2} /);

    for (const map of MAPS) {
      const body = await map.get().text();
      expect(body, `${map.name} does not carry the derived counts`).toContain(expected);
      // The date is the mirror's, not today's.
      expect(body).not.toContain(`derived ${new Date().toISOString().slice(0, 10)}`);
    }
  });

  it("has no typed count in either route: the line is an interpolation over the derivation", () => {
    for (const map of MAPS) {
      const source = readFileSync(join(ROOT, map.route), "utf8");
      expect(source, `${map.route} does not import the derivation`).toContain("@/lib/loop-counts");
      const line = /## Backlog status\n\n([^\n]+)/.exec(source)?.[1] ?? "";
      expect(line, `${map.route} has no backlog status line`).not.toBe("");
      // Reverting to a typed figure leaves digits here; the rendered line must be built from the derivation.
      expect(line).toContain("${loopCountsLine(counts)}");
      expect(line).not.toMatch(/\b\d+\b/);
    }
  });

  it("counts a changed mirror rather than a constant", () => {
    const half = backlogMirror.items.length >> 1;
    const changed = deriveLoopCounts({
      generatedAt: "2026-01-02T00:00:00.000Z",
      source: "fixture.md",
      items: backlogMirror.items.map((row, i) => ({ done: i < half })),
    });
    expect(changed.openRows).toBe(backlogMirror.items.length - half);
    expect(changed.closedRows).toBe(half);
    expect(changed.asOf).toBe("2026-01-02");
    expect(changed.source).toBe("fixture.md");
  });

  it("refuses an undated or unclassified mirror instead of guessing", () => {
    expect(() => deriveLoopCounts({ items: [{ done: true }], generatedAt: null })).toThrow(/generatedAt/);
    expect(() => deriveLoopCounts({ items: [], generatedAt: "2026-01-02" })).toThrow(/no items/);
    expect(() => deriveLoopCounts({ items: [{}, { done: true }], generatedAt: "2026-01-02" })).toThrow(/done flag/);
  });
});
