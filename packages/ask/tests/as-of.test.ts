/**
 * #1863 / R850 — the ask carries one date: `as_of`, and #2022 / R855 — that date is an
 * ISO-8601 date in UTC (`YYYY-MM-DD`), with a datetime accepted and truncated to its UTC date.
 *
 * The fixtures are the point of the row: a payload with `fetched_at` alone, or `generated_at` alone,
 * is **not counted as having a date**. Metadata may ride along beside `as_of`, but it never fills the
 * slot, and the legacy `presentedAt` name normalises into the same slot rather than becoming a
 * second date. Non-dates such as `rolling_probes` and `2024` are refused, and a normalised value
 * names the raw shape it came from.
 */
import { describe, expect, it } from "vitest";
import {
  AS_OF_DATE_PATTERN,
  AS_OF_FIELD,
  AS_OF_METADATA_FIELDS,
  AS_OF_RAW_SHAPES,
  asOfDate,
  asOfOf,
  asOfOr,
  hasAsOf,
  metadataDates,
  normaliseAsOf,
  parseAsOf,
  parseAsk,
  type AskInput,
} from "../src/index.js";
import { normalizeBrowserAsk } from "../src/browser.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");
const FETCHED_AT = "2026-12-14T08:52:11.000Z";
const GENERATED_AT = "2026-12-14T09:00:00.000Z";

const BASE: AskInput = {
  askId: "ask_one_date",
  seller: { host: "api.example.com" },
  resource: { method: "GET", url: "https://api.example.com/v1/price" },
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: "stablecoin",
};

describe("#1863 — as_of is the one date", () => {
  it("names as_of as the field and keeps fetched/generated as metadata only", () => {
    expect(AS_OF_FIELD).toBe("as_of");
    for (const field of ["fetched_at", "fetchedAt", "generated_at", "generatedAt"]) {
      expect(AS_OF_METADATA_FIELDS).toContain(field);
    }
    expect(AS_OF_METADATA_FIELDS).not.toContain("as_of");
  });

  it("reads a calendar date and truncates an ISO datetime to its UTC date, naming the raw shape", () => {
    expect(AS_OF_DATE_PATTERN.test("2026-12-01")).toBe(true);
    expect(AS_OF_DATE_PATTERN.test("2026-12-01T00:00:00Z")).toBe(false);
    expect([...AS_OF_RAW_SHAPES]).toEqual(["date", "iso-datetime-utc", "iso-datetime-offset"]);

    expect(parseAsOf("2026-12-01")).toBe("2026-12-01");
    expect(parseAsOf("2026-12-01T00:00:00Z")).toBe("2026-12-01");
    expect(parseAsOf("2026-12-01T23:59:59.999Z")).toBe("2026-12-01");
    expect(asOfDate("2026-12-01T05:00:00Z")).toBe("2026-12-01");
    // An offset datetime converts to its UTC instant first.
    expect(parseAsOf("2026-12-01T00:30:00+13:00")).toBe("2026-11-30");
    expect(parseAsOf("2026-12-01T23:30:00-05:00")).toBe("2026-12-02");

    expect(normaliseAsOf("2026-12-01")).toEqual({ value: "2026-12-01", rawShape: "date", raw: "2026-12-01" });
    expect(normaliseAsOf("2026-11-20T00:00:00.000Z")).toEqual({
      value: "2026-11-20",
      rawShape: "iso-datetime-utc",
      raw: "2026-11-20T00:00:00.000Z",
    });
    expect(normaliseAsOf("2026-11-03T12:00:00+00:00")).toEqual({
      value: "2026-11-03",
      rawShape: "iso-datetime-offset",
      raw: "2026-11-03T12:00:00+00:00",
    });

    for (const bad of [
      undefined,
      null,
      "",
      "yesterday",
      "12/01/2026",
      20261201,
      {},
      "rolling_probes",
      "2024",
      "1791884931",
      "2026-13-01",
      "2026-02-30",
    ]) {
      expect(parseAsOf(bad), JSON.stringify(bad)).toBeNull();
      expect(normaliseAsOf(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("does not count fetched_at or generated_at alone as having a date", () => {
    const fetchedOnly = { source: "x", fetched_at: FETCHED_AT };
    const generatedOnly = { source: "x", generatedAt: GENERATED_AT };
    for (const payload of [fetchedOnly, generatedOnly]) {
      expect(hasAsOf(payload)).toBe(false);
      expect(asOfOf(payload)).toBeNull();
    }
    // The metadata is still readable and labelled as what it is.
    expect(metadataDates(fetchedOnly)).toEqual({ fetched_at: FETCHED_AT });
    expect(metadataDates(generatedOnly)).toEqual({ generatedAt: GENERATED_AT });
    // A caller with no record date falls back to its own clock, never to the metadata.
    expect(asOfOr(fetchedOnly, "page-clock")).toBe("page-clock");
  });

  it("counts a payload with as_of, and keeps metadata beside it without replacing it", () => {
    const payload = { as_of: "2026-12-01", fetched_at: FETCHED_AT, generated_at: GENERATED_AT };
    expect(hasAsOf(payload)).toBe(true);
    expect(asOfOf(payload)).toBe("2026-12-01");
    expect(asOfOr(payload, "page-clock")).toBe("2026-12-01");
    expect(metadataDates(payload)).toEqual({ fetched_at: FETCHED_AT, generated_at: GENERATED_AT });
  });

  it("puts as_of on a parsed ask, and normalises the legacy presentedAt into it", () => {
    const ask = parseAsk({ ...BASE, as_of: "2026-12-01" }, { now: NOW });
    expect(ask.as_of).toBe("2026-12-01");
    expect(ask).not.toHaveProperty("presentedAt");
    const legacy = parseAsk({ ...BASE, presentedAt: FETCHED_AT }, { now: NOW });
    expect(legacy.as_of).toBe("2026-12-14");
    expect(legacy).not.toHaveProperty("presentedAt");
  });

  it("ignores fetchedAt/generatedAt when no as_of is supplied, using now instead", () => {
    const ask = parseAsk({ ...BASE, fetchedAt: FETCHED_AT, generatedAt: GENERATED_AT }, { now: NOW });
    expect(ask.as_of).toBe("2026-12-14");
  });

  it("truncates a datetime as_of to its UTC date before publishing it", () => {
    const ask = parseAsk({ ...BASE, as_of: "2026-12-01T15:30:00-05:00" }, { now: NOW });
    expect(ask.as_of).toBe("2026-12-01");
    expect(ask.as_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const browser = normalizeBrowserAsk({ ...BASE, as_of: "2026-12-01T15:30:00-05:00" }, { now: NOW });
    expect(browser.as_of).toBe("2026-12-01");
  });

  it("anchors a derived grant expiry to as_of, not to a metadata time", () => {
    const ask = parseAsk({ ...BASE, as_of: "2026-12-01", fetchedAt: FETCHED_AT }, { now: NOW });
    expect(ask.grant.expiresAt).toBe("2026-12-02T00:00:00.000Z");
  });

  it("still refuses an unreadable as_of rather than substituting a metadata date", () => {
    expect(() => parseAsk({ ...BASE, as_of: "not a date", fetchedAt: FETCHED_AT }, { now: NOW })).toThrow(/as_of/);
  });

  it("keeps the browser copy on the same one-date rule", () => {
    const browser = normalizeBrowserAsk({ ...BASE, as_of: "2026-12-01" }, { now: NOW });
    expect(browser.as_of).toBe("2026-12-01");
    expect(browser).not.toHaveProperty("presentedAt");
    const legacy = normalizeBrowserAsk({ ...BASE, presentedAt: FETCHED_AT }, { now: NOW });
    expect(legacy.as_of).toBe("2026-12-14");
    const metadataOnly = normalizeBrowserAsk({ ...BASE, fetchedAt: FETCHED_AT, generatedAt: GENERATED_AT }, { now: NOW });
    expect(metadataOnly.as_of).toBe("2026-12-14");
  });
});
