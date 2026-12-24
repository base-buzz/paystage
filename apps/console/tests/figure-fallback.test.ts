import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Figure } from "@/components/Figure";
import { FIGURE_COPY, figureView, reasonText } from "@/lib/figure-fallback";

/**
 * #1066 / R283 — a missing window is a missing definition, and one rule replaces six phrasings.
 *
 * These are the falsifier cases from the row's done-when, one per rule:
 *  - a missing control suppresses the figure;
 *  - a window-dependent count with no window renders no count and the reason;
 *  - a window-independent count renders the count plus "window unknown, no derived cut";
 *  - a derived figure with any missing input renders the reason;
 *  - zero renders as `0` and is never "unavailable".
 */

describe("figureView applies the four rules", () => {
  it("1 · suppresses the figure when its control failed, even though a value is present", () => {
    const view = figureView({
      value: 1234,
      reason: { kind: "control-failed" },
      window: "7 days",
    });
    expect(view.value).toBeNull();
    expect(view.reason).toBe(FIGURE_COPY.controlFailed);
  });

  it("2 · a window-dependent count with no window renders no count, only the reason", () => {
    const view = figureView({ value: 4321, window: null });
    expect(view.value).toBeNull();
    expect(view.reason).toBe(FIGURE_COPY.windowUnknown);
  });

  it("2 · the reason the caller supplies wins over the default wording", () => {
    const view = figureView({
      value: 4321,
      window: null,
      reason: { kind: "no-window", text: "window unknown — the figure is not defined without it" },
    });
    expect(view.value).toBeNull();
    expect(view.reason).toBe("window unknown — the figure is not defined without it");
  });

  it("3 · a window-independent count renders the count plus 'window unknown, no derived cut'", () => {
    const view = figureView({ value: 1234, window: "independent" });
    expect(view.value).toBe("1,234");
    expect(view.reason).toBeNull();
    expect(view.note).toBe(FIGURE_COPY.noDerivedCut);
  });

  it("4 · a derived figure with a missing input renders the reason, never a partial cut", () => {
    const missingWindow = figureView({ value: 50, derived: true, window: null });
    expect(missingWindow.value).toBeNull();
    expect(missingWindow.reason).toBe(FIGURE_COPY.windowUnknown);

    const missingInput = figureView({ value: null, derived: true, window: "7 days" });
    expect(missingInput.value).toBeNull();
    expect(missingInput.reason).toBe(FIGURE_COPY.noMeasurement);

    const failedControl = figureView({
      value: 50,
      derived: true,
      window: "7 days",
      reason: { kind: "control-failed" },
    });
    expect(failedControl.value).toBeNull();
  });

  it("zero is a measurement: it renders as 0 with a known window", () => {
    const view = figureView({ value: 0, window: "7 days" });
    expect(view.value).toBe("0");
    expect(view.reason).toBeNull();
  });

  it("zero is never turned into 'unavailable' by any branch", () => {
    for (const input of [
      { value: 0, window: "7 days" },
      { value: 0, window: "independent" },
      { value: 0, window: "7 days", derived: true },
    ]) {
      const view = figureView(input);
      expect(view.value).toBe("0");
      expect(view.reason).toBeNull();
    }
  });

  it("a missing value is a reason, never a zero", () => {
    const view = figureView({ value: null, window: "7 days" });
    expect(view.value).toBeNull();
    expect(view.reason).toBe(FIGURE_COPY.noMeasurement);
  });

  it("an unreadable input keeps its own reason rather than borrowing 'never run'", () => {
    const view = figureView({ value: null, window: "7 days", reason: { kind: "unreadable" } });
    expect(view.reason).toBe(FIGURE_COPY.unreadable);
    expect(view.reason).not.toBe(FIGURE_COPY.neverRun);
  });

  it("a ratio is not suppressed merely because no window label arrived", () => {
    const view = figureView({ value: 0.42, kind: "ratio", window: null, format: (v) => `${(v * 100).toFixed(1)}%` });
    expect(view.value).toBe("42.0%");
  });
});

describe("one copy per condition", () => {
  it("every reason kind has exactly one canonical sentence", () => {
    const kinds = [
      "control-failed",
      "unreadable",
      "not-measured",
      "never-run",
      "no-rows",
      "no-window",
      "no-comparable-day",
      "history-unavailable",
    ] as const;
    const texts = kinds.map((kind) => reasonText({ kind }));
    expect(texts.every((text) => text !== null && text !== "")).toBe(true);
    /* Distinct conditions read differently; the same condition never has two sentences. */
    expect(new Set(texts).size).toBe(kinds.length);
  });
});

describe("the Figure component renders the view", () => {
  it("prints a number for a present value and the reason for a missing one", () => {
    const present = renderToStaticMarkup(
      createElement(Figure, { value: 12, window: "7 days", figureId: "fixture.present" }),
    );
    expect(present).toContain('data-figure-state="value"');
    expect(present).toContain("12");

    const missing = renderToStaticMarkup(
      createElement(Figure, { value: null, window: "7 days", figureId: "fixture.missing" }),
    );
    expect(missing).toContain('data-figure-state="reason"');
    expect(missing).toContain(FIGURE_COPY.noMeasurement);
    /* No value node at all: a missing value never renders as a number, zero included. */
    expect(missing).not.toContain("data-figure-value");
  });
});
