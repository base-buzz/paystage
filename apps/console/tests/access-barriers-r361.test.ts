import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ACCESS_BARRIERS,
  ACCESS_BARRIER_NOTE,
  ACCESS_BARRIER_READ_AT,
  UNVERIFIED_BARRIERS,
} from "@/lib/access-barriers-r361";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = resolve(HERE, "../src/app/board-site/method/page.tsx");

/**
 * #1232 — the access-barrier register on /method. The scan behind it reached five sources and did not complete;
 * the test pins the row count, the settled row and the unverified set so a row cannot be dropped or quietly promoted.
 */
describe("the access-barrier register", () => {
  it("publishes one row per vertical, five of them", () => {
    expect(ACCESS_BARRIERS).toHaveLength(5);
    expect(new Set(ACCESS_BARRIERS.map((row) => row.vertical)).size).toBe(5);
    expect(new Set(ACCESS_BARRIERS.map((row) => row.id)).size).toBe(5);
  });

  it("settles PACER and leaves the other four unverified with the status that failed them", () => {
    const settled = ACCESS_BARRIERS.filter((row) => row.status === "settled").map((row) => row.id);
    expect(settled).toEqual(["pacer"]);
    expect([...UNVERIFIED_BARRIERS].sort()).toEqual(["dppa", "fcra-ecfr", "fcra-ftc", "nmvtis"]);
    for (const row of ACCESS_BARRIERS.filter((entry) => entry.status === "unverified")) {
      expect(row.finding.length, `${row.id} names what failed it`).toBeGreaterThan(0);
      expect(row.finding, `${row.id} names a status`).toMatch(/403|404|redirect/);
    }
  });

  it("dates every row and links its source", () => {
    expect(ACCESS_BARRIER_READ_AT).toBe("2026-12-14");
    for (const row of ACCESS_BARRIERS) {
      expect(row.sourceUrl, row.id).toMatch(/^https:\/\//);
      expect(row.dateRead, row.id).toBe(ACCESS_BARRIER_READ_AT);
    }
    expect(ACCESS_BARRIER_NOTE).toContain("706 of 1,140");
    expect(ACCESS_BARRIER_NOTE).toContain("different question");
  });

  it("renders from the register on /method rather than typing the rows into JSX", () => {
    const page = readFileSync(PAGE, "utf8");
    expect(page).toContain('from "@/lib/access-barriers-r361"');
    expect(page).toContain("ACCESS_BARRIERS.map(");
    expect(page).toContain("data-access-barrier-register");
    expect(page).toContain("data-barrier-status={row.status}");
    expect(page).not.toContain("$0.10 per page");
  });
});
