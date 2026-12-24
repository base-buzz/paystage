import {
  emptyProvenanceCounts,
  normalizeSource,
  type ProvenanceLabel,
} from "./provenance";

/**
 * Per-channel counts for `/lab` (#326, #1152).
 *
 * The unit is an event row, not a person: one row is one call. `channel: null` is its own row, labelled "unknown
 * channel" by the panel, and the count of those rows is stated in words too. A share that hides its unknown row is
 * exactly what this item exists to prevent — the total must include the calls that cannot be attributed.
 *
 * The rows are already filtered to labels that do not claim this project. Their `source` is carried so the panel can
 * print the provenance breakdown beside the channel total instead of describing the filter in prose.
 */

export type ChannelRow = { channel: string | null; source?: string | null; ts?: string | null };

export type ChannelCount = {
  /** The stored channel, or null for the unknown row. */
  channel: string | null;
  /** How many events in the window carried this channel (null = carried none). */
  count: number;
};

export type ChannelCounts = {
  /** Known channels, highest count first; ties by channel name. The null row is NOT included here. */
  channels: ChannelCount[];
  /** Events with no channel: absent or invalid `?channel=` (or legacy `?from=`). */
  unknown: number;
  /** Every event in the window, including unknown. */
  total: number;
  /** How many rows carried each provenance label. The total is their sum. */
  provenance: Record<ProvenanceLabel, number>;
};

/** A channel is only a channel if it is a non-empty string; anything else is the unknown row. */
function keyOf(row: ChannelRow): string | null {
  return typeof row.channel === "string" && row.channel.length > 0 ? row.channel : null;
}

/**
 * One UTC day of channel counts (#1152). The same rule as the aggregate: unknown is a count in the day's total, not
 * dropped and not labelled a channel. A row with no usable timestamp goes into the `unknown` day rather than
 * disappearing, so the by-day rows always account for every event the aggregate counted.
 */
export type ChannelDayBucket = {
  /** UTC day in YYYY-MM-DD form, or "unknown" when the row carried no usable timestamp. */
  day: string;
  /** Known channels that day, highest count first; ties by name. Unknown is NOT in this list. */
  channels: ChannelCount[];
  /** Events that day with no channel. */
  unknown: number;
  /** Every event that day, including unknown. */
  total: number;
};

/** The UTC day (YYYY-MM-DD) of an ISO timestamp; anything else is the "unknown" bucket. */
export function dayOf(ts: string | null | undefined): string {
  if (typeof ts === "string") {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(ts.trim());
    if (match) return match[1];
  }
  return "unknown";
}

export function groupByChannel(rows: ChannelRow[]): ChannelCounts {
  const counts = new Map<string, number>();
  const provenance = emptyProvenanceCounts();
  let unknown = 0;

  for (const row of rows) {
    provenance[normalizeSource(row.source)] += 1;
    const key = keyOf(row);
    if (key === null) {
      unknown += 1;
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const channels = [...counts.entries()]
    .map(([channel, count]) => ({ channel, count }))
    .sort((a, b) => b.count - a.count || (a.channel ?? "").localeCompare(b.channel ?? ""));

  return { channels, unknown, total: rows.length, provenance };
}

/**
 * Group the same rows by UTC day, newest day first, with the unknown day last.
 *
 * Days with no events are absent rather than zero: the panel says a missing day is not a zero, because a day that was
 * never read must not look like a quiet channel.
 */
export function groupChannelsByDay(rows: ChannelRow[]): ChannelDayBucket[] {
  const byDay = new Map<string, ChannelRow[]>();
  for (const row of rows) {
    const day = dayOf(row.ts);
    const bucket = byDay.get(day);
    if (bucket) bucket.push(row);
    else byDay.set(day, [row]);
  }
  return [...byDay.entries()]
    .map(([day, dayRows]) => {
      const counts = groupByChannel(dayRows);
      return { day, channels: counts.channels, unknown: counts.unknown, total: counts.total };
    })
    .sort((a, b) => {
      if (a.day === "unknown") return 1;
      if (b.day === "unknown") return -1;
      return b.day.localeCompare(a.day);
    });
}

/** "N of M events in this window had no channel (unknown)." Keeps the unknown row visible in prose too. */
export function unknownSentence(counts: ChannelCounts): string {
  const share = counts.total === 0 ? "0" : String(Math.round((counts.unknown / counts.total) * 100));
  return `${counts.unknown.toLocaleString("en-US")} of ${counts.total.toLocaleString("en-US")} events in this window had no channel (${share}%) — unknown is its own row, not "direct".`;
}
