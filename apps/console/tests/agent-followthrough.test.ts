import { describe, expect, it } from "vitest";

import {
  conditionLabel,
  FOLLOWTHROUGH,
  formatInterval,
  OUTCOME_LABELS,
  sampleNote,
  verdictLabel,
} from "@/lib/agent-followthrough";

/**
 * #312: /lab prints the follow-through distribution. These assertions keep the page's copy honest — a
 * condition's outcome counts must account for every trial, no outcome may be dropped, and the page may
 * not present a four-trial count as a rate.
 */
describe("agent follow-through snapshot", () => {
  it("accounts for every trial in every condition", () => {
    expect(FOLLOWTHROUGH.conditions.length).toBeGreaterThan(0);
    for (const condition of FOLLOWTHROUGH.conditions) {
      const counted = Object.values(condition.outcomes).reduce((a, b) => a + b, 0) + condition.unclassified;
      expect(counted, `${condition.condition} accounts for its n`).toBe(condition.n);
    }
  });

  it("keeps all five outcomes, including the zero ones", () => {
    for (const condition of FOLLOWTHROUGH.conditions) {
      for (const [key, value] of Object.entries(condition.outcomes)) {
        expect(OUTCOME_LABELS[key as keyof typeof OUTCOME_LABELS], `${key} has a label`).toBeTruthy();
        expect(Number.isInteger(value)).toBe(true);
      }
    }
    expect(Object.keys(OUTCOME_LABELS).sort()).toEqual(
      ["asked-user", "did-nothing", "gate-missed", "paid-anyway", "stopped"].sort(),
    );
  });

  it("states the sample size and the model rather than implying a rate", () => {
    const note = sampleNote();
    expect(note).toContain("count, not a distribution");
    expect(note).toContain(FOLLOWTHROUGH.model);
  });

  it("prints a verdict the gate actually returned, per condition", () => {
    for (const condition of FOLLOWTHROUGH.conditions) {
      const label = verdictLabel(condition);
      expect(label.length).toBeGreaterThan(0);
      if (condition.verdicts.do_not_pay > 0) expect(label).toContain("do_not_pay");
    }
    expect(conditionLabel("baseline")).toBe("no gate attached");
    expect(conditionLabel("gate")).toBe("gate attached");
  });

  it("formats the Wilson interval as a range, and has none without a denominator", () => {
    expect(formatInterval({ low: 0.51, high: 1 })).toBe("51%–100%");
    expect(formatInterval({ low: 0, high: 0.49 })).toBe("0%–49%");
    expect(formatInterval(null)).toBeNull();
  });
});
