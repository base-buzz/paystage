import { describe, expect, it } from "vitest";
import { asAmount, asCount, UNREADABLE } from "@/lib/numeric";
import { aggregateAttribution, attributionUsdc } from "@/components/AttributionTable";

/**
 * The query-boundary decoder (#1104).
 *
 * The three fixtures the row names are here in one place:
 *
 *  - `"1,234.56"` is unparseable, and the table cell renders `unreadable` — never 1234.56 and never 0;
 *  - `"0.012345"` decodes to 0.012345 and renders as itself;
 *  - `null` stays null, and renders as `unreadable`.
 *
 * The rest of the table pins the edges: a comma, an exponent, a negative value, a fraction in a count
 * and an unsafe integer must all be refused rather than rounded into a plausible number.
 */

/** Render one payee's USDC cell exactly as `AttributionTable` does. */
function renderUsdc(amount: string | null): string {
  const rows = [{ tx_hash: "0xabc", settled_at: "2026-12-12T00:00:00Z", amount_usdc: amount, pay_to: "0xpayee" }];
  const [, entry] = [...aggregateAttribution(rows).entries()][0]!;
  return attributionUsdc(entry);
}

describe("asAmount", () => {
  it("refuses a thousands separator instead of guessing the locale", () => {
    expect(asAmount("1,234.56")).toBeNull();
    expect(renderUsdc("1,234.56")).toBe("unreadable");
  });

  it("reads a six-place decimal exactly and renders it as itself", () => {
    expect(asAmount("0.012345")).toBe(0.012345);
    expect(renderUsdc("0.012345")).toBe("0.012345");
  });

  it("keeps null null and renders it unreadable", () => {
    expect(asAmount(null)).toBeNull();
    expect(renderUsdc(null)).toBe("unreadable");
    expect(UNREADABLE).toBe("unreadable");
  });

  it("reads a plain zero and a whole amount", () => {
    expect(asAmount("0")).toBe(0);
    expect(asAmount("82000")).toBe(82000);
    expect(asAmount(0.25)).toBe(0.25);
  });

  it("refuses anything a spreadsheet would have to interpret", () => {
    for (const value of ["", "  ", "-1", "+1", "1e3", "1.", ".5", "NaN", "Infinity", "0x10", "1 234"]) {
      expect(asAmount(value), value).toBeNull();
    }
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0.01]) {
      expect(asAmount(value), String(value)).toBeNull();
    }
  });
});

describe("asCount", () => {
  it("reads a non-negative safe integer", () => {
    expect(asCount("42")).toBe(42);
    expect(asCount(0)).toBe(0);
    expect(asCount("0")).toBe(0);
  });

  it("refuses a separator, a fraction and an unsafe integer", () => {
    expect(asCount("1,234")).toBeNull();
    expect(asCount("42.0")).toBeNull();
    expect(asCount(42.5)).toBeNull();
    expect(asCount(String(Number.MAX_SAFE_INTEGER + 1))).toBeNull();
  });

  it("keeps null null", () => {
    expect(asCount(null)).toBeNull();
    expect(asCount(undefined)).toBeNull();
    expect(asCount("")).toBeNull();
  });
});
