/**
 * #1033 — the runtime half of the `PopulationFigure` guard.
 *
 * `check-lab-denominators` proves statically that `/lab` renders population counts through the figure shape.
 * This file proves the other half: a payee count labelled `hostnames` throws instead of printing a host count
 * that is really a payee count, and the correct figure formats through the one renderer.
 */
import { describe, expect, it } from "vitest";
import { formatPopulation, populationFigure } from "@/lib/population-figure";

describe("PopulationFigure", () => {
  it("formats a correct payee figure from its count", () => {
    const figure = populationFigure({
      count: 1394,
      population: "payees",
      source: { file: "census.generated.json", field: "supply.payees" },
      date: "2026-12-05",
    });
    expect(figure.population).toBe("payees");
    expect(formatPopulation(figure)).toBe("1,394");
  });

  it("refuses a payee count typed as hostnames (payees typed as hosts)", () => {
    expect(() =>
      populationFigure({
        count: 1394,
        population: "hostnames",
        source: { file: "census.generated.json", field: "supply.payees" },
        date: "2026-12-05",
      }),
    ).toThrow(/labelled hostnames but the field is not a hostnames field/);
  });
});
