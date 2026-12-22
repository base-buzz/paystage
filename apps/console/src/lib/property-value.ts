import "server-only";

import {
  PROPERTIES,
  readLoopClosedRows,
  type CountBasis,
  type LoopClosedRows,
} from "@/lib/properties-query";
import {
  readConversionCounts,
  type ConversionCountsResult,
  type ConversionWindow,
} from "@/lib/property-conversions";

/**
 * The effort-vs-conversion scatter (#1000): is the work going to the properties that convert?
 *
 * The row's own done-when names the two axes, and they come from two different stores, so this
 * module exists to join them once rather than in the component:
 *
 *   - **x, effort** = rows closed in the last 30 days. The generated index (`PROPERTIES`) names the
 *     properties, but it carries no closure dates, so the count is the loop API's `closed_30d`
 *     (the same read `/properties` uses, with its exact/proxy/mixed basis carried into the caption).
 *   - **y, conversion** = the property's named number, from `events` rows where
 *     `decision = conversion` (the #1008 writer). The read is the existing windowed one.
 *
 * **A missing value is `null`, never `0`.** A property the loop did not report has no effort, and a
 * property with no conversion row has no recorded conversion: the two are drawn hollow in their own
 * lane, never at the origin, because a point at (0, 0) would claim both were measured and both were
 * zero. A measured zero still counts as measured: a property the loop reports with `closed_30d: 0`
 * and a conversion row of value 0 is solid at the axis.
 *
 * The failure mode is the admin's usual one: if either source cannot be read, no point is invented
 * and the state names the missing source. Half a scatter is not a scatter.
 */

/** One property's point. `solid` means both axes are measured; `hollow` names which one is not. */
export interface EffortConversionPoint {
  property: string;
  /** Rows closed in the 30-day window, or `null` when the loop API did not report this property. */
  rowsClosed: number | null;
  /** Recorded conversions in the conversion window, or `null` when none was recorded. */
  conversions: number | null;
  /** Sum of the recorded conversion values; a count of one is not one conversion of value ten. */
  conversionValue: number | null;
  state: "solid" | "hollow";
  /** Why a hollow point is hollow. `null` on a solid one. */
  unknownReason: string | null;
}

export interface EffortConversionMissing {
  source: string;
  reason: string;
}

export type EffortConversionData =
  | {
      state: "measured";
      readAt: string;
      rowsAsOf: string;
      rowsBasis: CountBasis;
      conversionsWindow: ConversionWindow;
      conversionsSince: string;
      conversionsUntil: string;
      points: EffortConversionPoint[];
      /** Names both sources and the 30-day window; printed under the chart. */
      caption: string;
    }
  | { state: "unavailable"; readAt: string; missing: EffortConversionMissing[] };

/**
 * Why an axis is missing, worded for this panel only. The `now` tab already prints the loop API's and
 * the events table's absence in their own banners; repeating those exact sentences here would be the
 * fourth copy of one fact, so each reason says what the *effort read* could not do instead.
 */
const LOOP_REASON: Record<Exclude<LoopClosedRows["state"], "measured">, string> = {
  not_configured: "the effort read has no loop API URL or token",
  unreachable: "the loop API did not answer the effort read",
  no_item_rows: "the loop API reports no per-property rows, so no closure can be attributed",
};

const CONVERSION_REASON: Record<Exclude<ConversionCountsResult, { ok: true }>["reason"], string> = {
  not_configured: "the conversion read has no events table configured",
  forbidden: "the events read was refused (401/403)",
  unreachable: "the events table did not answer the conversion read",
  too_large: "the conversion read exceeded its row cap",
};

export const EFFORT_WINDOW_DAYS = 30;

/**
 * Join the two reads into points. Pure: the network reads are the caller's, so a test can hand in
 * any pair of results without a socket.
 */
export function assembleEffortConversion(input: {
  properties: readonly { domain: string }[];
  rows: LoopClosedRows;
  conversions: ConversionCountsResult;
  readAt: string;
}): EffortConversionData {
  const missing: EffortConversionMissing[] = [];
  if (input.rows.state !== "measured") {
    missing.push({ source: "Loop API · /telemetry", reason: LOOP_REASON[input.rows.state] });
  }
  if (!input.conversions.ok) {
    missing.push({ source: "Supabase · events (decision = conversion)", reason: CONVERSION_REASON[input.conversions.reason] });
  }
  if (missing.length > 0 || input.rows.state !== "measured" || !input.conversions.ok) {
    return { state: "unavailable", readAt: input.readAt, missing };
  }

  const rows = input.rows;
  const conversions = input.conversions;
  const points: EffortConversionPoint[] = input.properties.map((property) => {
    const closed = rows.closed[property.domain];
    const conversion = conversions.counts.find((entry) => entry.property === property.domain);
    const rowsClosed = closed ? closed.count : null;
    const conversionsCount = conversion ? conversion.count : null;
    const unknownReason =
      rowsClosed === null
        ? "the loop API did not report this property"
        : conversionsCount === null
          ? "no conversion recorded in the window"
          : null;
    return {
      property: property.domain,
      rowsClosed,
      conversions: conversionsCount,
      conversionValue: conversion ? conversion.value : null,
      state: unknownReason === null ? "solid" : "hollow",
      unknownReason,
    };
  });

  return {
    state: "measured",
    readAt: input.readAt,
    rowsAsOf: rows.generatedAt,
    rowsBasis: rows.basis,
    conversionsWindow: conversions.window,
    conversionsSince: conversions.since,
    conversionsUntil: conversions.until,
    points,
    caption: captionFor(rows.basis, conversions.window),
  };
}

/** The one sentence under the chart. Both sources, both windows, and what a hollow point means. */
export function captionFor(basis: CountBasis, window: ConversionWindow): string {
  const basisNote =
    basis === "exact"
      ? "counted from loop.items.property"
      : basis === "mixed"
        ? "property matches plus title matches for rows with no property"
        : "a title match, because these rows carry no property";
  return (
    `x: rows closed in the last ${EFFORT_WINDOW_DAYS} days, from the loop API's closed_30d (${basisNote}). ` +
    `y: conversions, from events rows where decision = conversion (${window} window, named by the read below). ` +
    "A hollow point is an unknown value, drawn in its own lane and never at 0."
  );
}

/**
 * The live read: the same two functions `/properties` and `/api/property/conversion` already use,
 * joined here so the page and the API route cannot drift into two definitions of the scatter.
 */
export async function readEffortConversion(
  options: {
    now?: Date;
    env?: { url?: string; key?: string };
    fetchImpl?: typeof fetch;
  } = {},
): Promise<EffortConversionData> {
  const readAt = (options.now ?? new Date()).toISOString();
  const [rows, conversions] = await Promise.all([
    readLoopClosedRows(),
    readConversionCounts({
      window: "week",
      ...(options.now ? { now: options.now } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    }),
  ]);
  return assembleEffortConversion({ properties: PROPERTIES, rows, conversions, readAt });
}
