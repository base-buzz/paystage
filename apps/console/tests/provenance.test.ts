import { describe, expect, it } from "vitest";
import {
  emptyProvenanceCounts,
  isOwnProvenance,
  normalizeSource,
  PROVENANCE_LABELS,
} from "@/lib/provenance";

/**
 * The read half of the vocabulary migration.
 *
 * New rows store the four labels. Old rows keep their bytes for one release, and every aggregate must
 * read both onto the same names — otherwise a rename silently splits a count in two.
 */
describe("normalizeSource", () => {
  it("passes the four current labels through", () => {
    for (const label of PROVENANCE_LABELS) expect(normalizeSource(label)).toBe(label);
  });

  it.each([
    ["synthetic", "dev-loadgen"],
    ["test", "our-probe"],
    ["real", "unknown-agent"],
    ["free-tier", "unknown-agent"],
  ] as const)("maps the legacy value %s to %s", (raw, expected) => {
    expect(normalizeSource(raw)).toBe(expected);
  });

  it("is case- and whitespace-insensitive", () => {
    expect(normalizeSource("  OPERATOR-AGENT ")).toBe("operator-agent");
  });

  it("uses unknown-agent for a missing or unrecognised value", () => {
    expect(normalizeSource(null)).toBe("unknown-agent");
    expect(normalizeSource(undefined)).toBe("unknown-agent");
    expect(normalizeSource("")).toBe("unknown-agent");
    expect(normalizeSource("not-a-label")).toBe("unknown-agent");
  });
});

describe("the vocabulary", () => {
  it("names exactly the four labels rule 3 requires", () => {
    expect([...PROVENANCE_LABELS]).toEqual([
      "dev-loadgen",
      "our-probe",
      "operator-agent",
      "unknown-agent",
    ]);
  });

  it("treats only loadgen and probes as ours", () => {
    expect(isOwnProvenance("dev-loadgen")).toBe(true);
    expect(isOwnProvenance("our-probe")).toBe(true);
    expect(isOwnProvenance("operator-agent")).toBe(false);
    expect(isOwnProvenance("unknown-agent")).toBe(false);
  });

  it("starts every count at zero, so an aggregate cannot omit a label", () => {
    expect(emptyProvenanceCounts()).toEqual({
      "dev-loadgen": 0,
      "our-probe": 0,
      "operator-agent": 0,
      "unknown-agent": 0,
    });
  });
});
