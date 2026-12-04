/**
 * The pipeline's rules (#632), pinned where they can be checked without a browser.
 *
 * Two of them are the ones a poll gets wrong: **an unchanged window renders nothing** (a card that re-animates on every tick is a timer pretending to be data), and
 * **the strip never implies fresher data than it has** (the age label is derived from the capture time, not from the moment of the poll).
 */
import { describe, expect, it } from "vitest";

import { ageLabelFor } from "../src/components/board-site/BoardLivePipeline";

describe("the pipeline's age label", () => {
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

  it("says just now under two minutes", () => {
    expect(ageLabelFor(at(0))).toBe("captured just now");
  });

  it("counts minutes, then hours, then days", () => {
    expect(ageLabelFor(at(30))).toBe("captured 30 min ago");
    expect(ageLabelFor(at(5 * 60))).toBe("captured 5h ago");
    expect(ageLabelFor(at(72 * 60))).toBe("captured 3d ago");
  });

  it("never claims freshness it cannot derive", () => {
    expect(ageLabelFor("not a date")).toBe("capture time unknown");
  });
});
