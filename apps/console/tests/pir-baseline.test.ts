import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CLOSURE_PIR_BASELINE } from "@/lib/closure-pir-baseline";

/**
 * #936: the page's `pre-rule` label and the check's grandfather baseline must be the same set.
 *
 * The page runs in a Worker and cannot read `scripts/` at request time, so the baseline is generated into
 * `src/lib/closure-pir-baseline.ts`. A generated copy is only safe if drift is a failing test: without this, a
 * lowered baseline would leave the page labelling a row pre-rule that the check now refuses, which is exactly the
 * false "reviewed" reading the row exists to prevent.
 */
describe("the page's grandfather set", () => {
  it("is exactly the check's baseline, id for id", () => {
    const source = new URL("../../../scripts/lib/closure-pir-baseline.json", import.meta.url);
    const baseline = JSON.parse(readFileSync(source, "utf8")) as { rows: string[] };
    const expected = [...new Set(baseline.rows.map(Number))].sort((a, b) => a - b);
    expect([...CLOSURE_PIR_BASELINE].sort((a, b) => a - b)).toEqual(expected);
  });

  it("is not empty, so an empty generated file cannot silently label everything a finding", () => {
    expect(CLOSURE_PIR_BASELINE.size).toBeGreaterThan(0);
  });
});
