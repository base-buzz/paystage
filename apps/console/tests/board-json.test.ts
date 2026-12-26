import { describe, expect, it } from "vitest";

import { GET as getBoardJson } from "@/app/board.json/route";
import { GET as getBoardSchema } from "@/app/board.schema.json/route";
import { GET as getBoardSiteLlms } from "@/app/board-site/llms.txt/route";
import {
  BOARD_JSON_METRIC,
  BOARD_JSON_SCHEMA_ID,
  BOARD_JSON_SCHEMA_URL,
  BOARD_JSON_SOURCE_NAME,
  BOARD_JSON_UNIT,
  boardJsonPayload,
  boardJsonProvenanceProblems,
} from "@/lib/board-json";
import { RANKING_CAPTURE_DATE } from "@/lib/market-rankings";

/**
 * `/board.json` is the ranking contract, mirroring `/directory.json` (#1096).
 *
 * The guard the row asks for is the provenance one: every row must carry a non-null `capturedAt` and `source`,
 * so a figure without provenance fails the build rather than shipping. The negative fixture proves the guard
 * can fail; the live payload proves the shipped rows pass it.
 */
describe("/board.json", () => {
  it("serves the documented envelope and the exact payload helper", async () => {
    const response = getBoardJson();
    expect(response.headers.get("content-type")).toContain("application/json");
    const payload = await response.json();
    expect(payload).toEqual(JSON.parse(JSON.stringify(boardJsonPayload())));
    expect(payload.schema).toBe(BOARD_JSON_SCHEMA_ID);
    expect(payload.schema).toBe("x402-board/v1");
    expect(payload.metric).toBe(BOARD_JSON_METRIC);
    expect(payload.capturedAt).toBe(RANKING_CAPTURE_DATE);
    expect(payload.$schema).toBe(BOARD_JSON_SCHEMA_URL);
    expect(payload.source.name).toBe(BOARD_JSON_SOURCE_NAME);
    expect(payload.source.capturedOn).toBe(RANKING_CAPTURE_DATE);
    expect(payload.rows.length).toBeGreaterThan(0);
  });

  it("gives every row a non-null capturedAt and source — a figure without provenance cannot ship", async () => {
    const payload = await getBoardJson().json();
    expect(boardJsonProvenanceProblems(payload.rows)).toEqual([]);
    for (const row of payload.rows) {
      expect(typeof row.capturedAt).toBe("string");
      expect(row.capturedAt.trim()).not.toBe("");
      expect(row.capturedAt).toBe(RANKING_CAPTURE_DATE);
      expect(typeof row.source).toBe("string");
      expect(row.source.trim()).not.toBe("");
      expect(row.source).toBe(BOARD_JSON_SOURCE_NAME);
      expect(row.unit).toBe(BOARD_JSON_UNIT);
      expect(typeof row.host).toBe("string");
      expect(row.host.trim()).not.toBe("");
      expect(Number.isFinite(row.value)).toBe(true);
      expect(row.value).toBeGreaterThan(0);
      expect(row.payee === null || (typeof row.payee === "string" && row.payee.trim() !== "")).toBe(true);
    }
  });

  it("fails the provenance guard on a row with a null or empty source or capturedAt", () => {
    const good = { host: "alpha.test", capturedAt: "2026-12-06", source: "x402 Observatory" };
    expect(boardJsonProvenanceProblems([good])).toEqual([]);
    expect(boardJsonProvenanceProblems([{ ...good, capturedAt: null }])).toEqual([
      "row 1 (alpha.test): capturedAt is null or empty",
    ]);
    expect(boardJsonProvenanceProblems([{ ...good, source: null }])).toEqual([
      "row 1 (alpha.test): source is null or empty",
    ]);
    expect(boardJsonProvenanceProblems([{ ...good, capturedAt: "" }, { ...good, source: "   " }])).toHaveLength(2);
  });

  it("is ordered by value descending and mirrors the page's transfers ranking", async () => {
    const payload = await getBoardJson().json();
    let previous = Infinity;
    for (const row of payload.rows) {
      expect(row.value).toBeLessThanOrEqual(previous);
      previous = row.value;
    }
    const uniqueHosts = new Set(payload.rows.map((row: { host: string }) => row.host));
    expect(uniqueHosts.size).toBe(payload.rows.length);
  });

  it("publishes a JSON Schema that owns the envelope and requires provenance on every row", async () => {
    const response = getBoardSchema();
    expect(response.headers.get("content-type")).toContain("application/schema+json");
    const schema = await response.json();
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(BOARD_JSON_SCHEMA_URL);
    expect(schema.$id).toBe(boardJsonPayload().$schema);
    expect(schema.properties.schema.const).toBe(BOARD_JSON_SCHEMA_ID);
    expect(schema.properties.metric.const).toBe(BOARD_JSON_METRIC);
    expect(schema.properties.source.properties.name.const).toBe(BOARD_JSON_SOURCE_NAME);
    expect(schema.required).toEqual(expect.arrayContaining(["schema", "capturedAt", "metric", "rows"]));
    const row = schema.properties.rows.items;
    expect(row.required).toEqual(expect.arrayContaining(["host", "payee", "value", "unit", "source", "capturedAt"]));
    expect(row.properties.source.minLength).toBeGreaterThanOrEqual(1);
    expect(row.properties.capturedAt.format).toBe("date");
  });

  it("names the endpoint and its schema in 402board's llms.txt", async () => {
    const text = await getBoardSiteLlms().text();
    expect(text).toContain("https://402board.com/board.json");
    expect(text).toContain("https://402board.com/board.schema.json");
    expect(text).toContain("x402-board/v1");
  });
});
