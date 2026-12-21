import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MergeHealthPanel } from "@/components/admin/tabs/MergeHealthPanel";
import { MachineView } from "@/components/admin/tabs/MachineTab";
import { fixtureMachine, fixtureMergeHealth, fixtureOldestClaim } from "@/lib/admin-fixtures";
import {
  REQUIRED_BASE_REF,
  assertMergeFigureBaseRef,
  assertMergeHealthRecord,
  classifyMergeLane,
  mergeDistribution,
  soleBlockerRows,
  type MergeHealthRecord,
} from "@/lib/merge-health";

describe("merge health records carry origin/main and the abandoned split", () => {
  it("the fixture re-derives: 92 lanes, 33 empty, 59 non-empty, 55 conflicted, 22 abandoned", () => {
    const record = assertMergeHealthRecord(fixtureMergeHealth());
    expect(record.base.ref).toBe(REQUIRED_BASE_REF);
    expect(record.laneCount).toBe(92);
    expect(record.buckets).toMatchObject({
      clean: 4,
      one: 12,
      few: 21,
      abandoned: 22,
      empty: 33,
      populated: 59,
      conflicted: 55,
      mergeWork: 37,
    });
    expect(record.buckets.mergeWork + record.buckets.abandoned).toBe(record.buckets.populated);
  });

  it("a lane conflicted on more than ten files is abandoned, not merge work", () => {
    expect(classifyMergeLane({ ahead: 1, conflicts: 0, abandonedAbove: 10 })).toBe("clean");
    expect(classifyMergeLane({ ahead: 1, conflicts: 1, abandonedAbove: 10 })).toBe("one");
    expect(classifyMergeLane({ ahead: 1, conflicts: 10, abandonedAbove: 10 })).toBe("few");
    expect(classifyMergeLane({ ahead: 1, conflicts: 11, abandonedAbove: 10 })).toBe("abandoned");

    const record = fixtureMergeHealth();
    const lane = record.lanes.find((row) => row.classification === "abandoned")!;
    expect(lane.conflictCount).toBeGreaterThan(10);
    const mislabelled: MergeHealthRecord = {
      ...record,
      lanes: record.lanes.map((row) => (row.lane === lane.lane ? { ...row, classification: "few" } : row)),
    };
    expect(() => assertMergeHealthRecord(mislabelled)).toThrow(/expected "abandoned"/);
  });

  it("refuses a missing, local-main or malformed base ref", () => {
    const record = fixtureMergeHealth();
    expect(() => assertMergeHealthRecord({ ...record, base: { ...record.base, ref: "main" } })).toThrow(/origin\/main/);
    expect(() => assertMergeHealthRecord({ ...record, base: { ...record.base, ref: "" } })).toThrow(/origin\/main/);
    expect(() => assertMergeHealthRecord({ ...record, base: { ...record.base, sha: "abc123" } })).toThrow(/40-character/);
    expect(() => assertMergeHealthRecord({ ...record, base: undefined })).toThrow(/missing/);
  });

  it("refuses a merge figure without its base ref", () => {
    expect(() => assertMergeFigureBaseRef(undefined)).toThrow(/origin\/main/);
    expect(() => assertMergeFigureBaseRef("main")).toThrow(/origin\/main/);
    expect(() => assertMergeFigureBaseRef("origin/main")).not.toThrow();
    const bad = { ...fixtureMergeHealth(), base: { ...fixtureMergeHealth().base, ref: "main" } };
    expect(() =>
      renderToStaticMarkup(createElement(MergeHealthPanel, { merge: bad, oldestClaim: fixtureOldestClaim() })),
    ).toThrow(/origin\/main/);
  });

  it("the sole-blocker table is sorted by lanes freed, with incidence only as the secondary column", () => {
    const record = fixtureMergeHealth();
    const rows = soleBlockerRows(record);
    expect(rows.length).toBeGreaterThan(0);
    for (let index = 1; index < rows.length; index++) {
      expect(rows[index - 1].soleBlockers).toBeGreaterThanOrEqual(rows[index].soleBlockers);
      if (rows[index - 1].soleBlockers === rows[index].soleBlockers) {
        expect(rows[index - 1].incidence).toBeGreaterThanOrEqual(rows[index].incidence);
      }
    }
    expect(rows[0]).toMatchObject({ file: "docs/research-backlog.md", soleBlockers: 9 });
    expect(rows.map((row) => row.file)).toContain("docs/state/host-queue.md");
    expect(rows.map((row) => row.file)).toContain("docs/backlog.md");
  });

  it("the distribution labels abandoned separately from merge work", () => {
    const distribution = mergeDistribution(fixtureMergeHealth());
    expect(distribution.map((item) => item.key)).toEqual(["clean", "one", "few", "abandoned"]);
    expect(distribution.find((item) => item.key === "abandoned")).toMatchObject({
      count: 22,
      label: "abandoned >10",
    });
    expect(distribution.find((item) => item.key === "abandoned")?.note).toContain("not merge work");
  });
});

describe("the Machine surface shows the four numbers, the sole blockers and the oldest claim", () => {
  const markup = renderToStaticMarkup(createElement(MachineView, { data: fixtureMachine() }));

  it("renders the four lane counts and the split", () => {
    expect(markup).toContain('data-merge-figure="merge-lanes-total"');
    expect(markup).toContain('data-merge-figure="merge-lanes-empty"');
    expect(markup).toContain('data-merge-figure="merge-lanes-nonempty"');
    expect(markup).toContain('data-merge-figure="merge-lanes-conflicted"');
    expect(markup).toContain('data-value="92"');
    expect(markup).toContain('data-value="33"');
    expect(markup).toContain('data-value="59"');
    expect(markup).toContain('data-value="55"');
    expect(markup).toContain('data-merge-bucket="abandoned"');
    expect(markup).toContain("abandoned &gt;10");
    expect(markup).toContain("not merge work");
  });

  it("renders the sole-blocker table and the oldest claim", () => {
    expect(markup).toContain('data-panel="machine-sole-blockers"');
    expect(markup).toContain('data-sole-blocker-file="docs/research-backlog.md"');
    expect(markup).toContain('data-sole-blockers="9"');
    expect(markup).toContain('data-panel="machine-oldest-claim"');
    expect(markup).toContain('data-merge-figure="merge-oldest-claim"');
    expect(markup).toContain('data-value="1648m"');
    expect(markup).toContain("10 claimed");
  });

  it("every merge figure and sole-blocker row names origin/main, never local main", () => {
    const figures = markup.match(/<div[^>]*data-merge-figure="[^"]*"[^>]*>/g) ?? [];
    expect(figures.length).toBeGreaterThanOrEqual(5);
    for (const tag of figures) expect(tag).toContain('data-base-ref="origin/main"');
    const rows = markup.match(/<tr[^>]*data-sole-blocker-file="[^"]*"[^>]*>/g) ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const tag of rows) expect(tag).toContain('data-base-ref="origin/main"');
    expect(markup).toContain("origin/main@ea4fd2710677");
    expect(markup).not.toContain("base main@");
  });

  it("an oldest-claim source that answered without merge_health says so and draws no figure", () => {
    const data = {
      ...fixtureMachine(),
      oldestClaim: {
        state: "not_reported" as const,
        asOf: "2026-12-14T08:55:00.000Z",
        claimed: null,
        live: null,
        stale: null,
        cap: null,
        oldestMinutes: null,
      },
    };
    const notReported = renderToStaticMarkup(createElement(MachineView, { data }));
    expect(notReported).toContain("oldest claim was not reported");
    expect(notReported).not.toContain('data-merge-figure="merge-oldest-claim"');
  });
});
