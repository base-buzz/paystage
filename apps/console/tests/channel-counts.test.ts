import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { dayOf, groupByChannel, groupChannelsByDay, unknownSentence } from "@/lib/channel-counts";
import { emptyProvenanceCounts } from "@/lib/provenance";
import { ChannelAttributionPanel } from "@/components/ChannelAttributionPanel";

/**
 * `/lab` channel grouping (#326).
 *
 * The null row is the point: a listing table that reports only known channels can make a 2% "direct" share look like
 * the whole story. These cases fail if unknown is dropped, merged, or labelled a channel.
 */
describe("groupByChannel", () => {
  it("groups counts per channel, highest first", () => {
    const counts = groupByChannel([
      { channel: "glama" },
      { channel: "glama" },
      { channel: "mcp.so" },
      { channel: "npm" },
    ]);
    expect(counts.channels).toEqual([
      { channel: "glama", count: 2 },
      { channel: "mcp.so", count: 1 },
      { channel: "npm", count: 1 },
    ]);
    expect(counts.unknown).toBe(0);
    expect(counts.total).toBe(4);
    // No source on these rows: an unlabelled call is `unknown-agent`, not "not ours".
    expect(counts.provenance).toEqual({ ...emptyProvenanceCounts(), "unknown-agent": 4 });
  });

  it("keeps null as its own row, never as a channel and never dropped from the total", () => {
    const counts = groupByChannel([
      { channel: "glama" },
      { channel: null },
      { channel: null },
      { channel: null },
      { channel: "glama" },
    ]);
    expect(counts.channels).toEqual([{ channel: "glama", count: 2 }]);
    expect(counts.unknown).toBe(3);
    expect(counts.total).toBe(5);
    expect(counts.channels.map((row) => row.channel)).not.toContain(null);
    expect(counts.channels.map((row) => row.channel)).not.toContain("direct");
  });

  it("counts an empty string as unknown rather than a nameless channel", () => {
    const counts = groupByChannel([{ channel: "" }, { channel: "glama" }]);
    expect(counts.channels).toEqual([{ channel: "glama", count: 1 }]);
    expect(counts.unknown).toBe(1);
  });

  it("returns a zero total for an empty window", () => {
    expect(groupByChannel([])).toEqual({
      channels: [],
      unknown: 0,
      total: 0,
      provenance: emptyProvenanceCounts(),
    });
  });

  it("states the unknown count and share in words", () => {
    const sentence = unknownSentence(groupByChannel([{ channel: null }, { channel: null }, { channel: "glama" }, { channel: "glama" }]));
    expect(sentence).toContain("2 of 4 events");
    expect(sentence).toContain("no channel");
    expect(sentence).toContain("own row");
  });
});

describe("groupChannelsByDay", () => {
  it("groups calls by channel by UTC day, newest first, keeping unknown in each day's total", () => {
    const buckets = groupChannelsByDay([
      { channel: "glama", ts: "2026-12-13T23:59:59Z" },
      { channel: null, ts: "2026-12-13T12:00:00Z" },
      { channel: "glama", ts: "2026-12-14T01:00:00Z" },
      { channel: "npm", ts: "2026-12-14T02:00:00Z" },
      { channel: "", ts: "2026-12-14T03:00:00Z" },
    ]);
    expect(buckets.map((b) => b.day)).toEqual(["2026-12-14", "2026-12-13"]);
    expect(buckets[0]).toEqual({
      day: "2026-12-14",
      channels: [
        { channel: "glama", count: 1 },
        { channel: "npm", count: 1 },
      ],
      unknown: 1,
      total: 3,
    });
    expect(buckets[1]).toEqual({
      day: "2026-12-13",
      channels: [{ channel: "glama", count: 1 }],
      unknown: 1,
      total: 2,
    });
    expect(buckets.flatMap((b) => b.channels.map((c) => c.channel))).not.toContain(null);
    expect(buckets.flatMap((b) => b.channels.map((c) => c.channel))).not.toContain("direct");
  });

  it("keeps a row with no usable timestamp as the unknown day rather than dropping it", () => {
    expect(dayOf("2026-12-14T03:00:00.000Z")).toBe("2026-12-14");
    expect(dayOf(null)).toBe("unknown");
    expect(dayOf("")).toBe("unknown");
    expect(dayOf("not-a-date")).toBe("unknown");
    const buckets = groupChannelsByDay([
      { channel: "glama", ts: "2026-12-14T01:00:00Z" },
      { channel: null },
      { channel: "npm", ts: "garbage" },
    ]);
    expect(buckets.map((b) => b.day)).toEqual(["2026-12-14", "unknown"]);
    expect(buckets[1]).toEqual({
      day: "unknown",
      channels: [{ channel: "npm", count: 1 }],
      unknown: 1,
      total: 2,
    });
  });

  it("returns no day buckets for an empty window — absent, not a row of zeros", () => {
    expect(groupChannelsByDay([])).toEqual([]);
  });
});

describe("ChannelAttributionPanel", () => {
  it("renders the unknown row and its count, not just the known channels", () => {
    const counts = groupByChannel([
      { channel: "glama" },
      { channel: "glama" },
      { channel: null },
      { channel: null },
    ]);
    const html = renderToStaticMarkup(
      createElement(ChannelAttributionPanel, {
        counts,
        reason: null,
        windowLabel: "the last 7 days",
      }),
    );
    expect(html).toContain("unknown channel");
    expect(html).toContain("2 of 4 events");
    expect(html).toContain("glama");
    expect(html).not.toContain(">direct<");
    // The count is printed with its provenance breakdown, using the four names — not "external".
    expect(html).toContain("Included by provenance:");
    expect(html).toContain("unknown-agent 4");
  });

  it("renders calls by channel by day, with a per-day unknown row rather than folding it away", () => {
    const rows = [
      { channel: "glama", ts: "2026-12-14T01:00:00Z" },
      { channel: "glama", ts: "2026-12-14T02:00:00Z" },
      { channel: null, ts: "2026-12-14T03:00:00Z" },
      { channel: "npm", ts: "2026-12-13T01:00:00Z" },
      { channel: null, ts: "2026-12-13T02:00:00Z" },
    ];
    const html = renderToStaticMarkup(
      createElement(ChannelAttributionPanel, {
        counts: groupByChannel(rows),
        byDay: groupChannelsByDay(rows),
        reason: null,
        windowLabel: "the last 7 days",
      }),
    );
    expect(html).toContain("Calls by channel by day (UTC)");
    expect(html).toContain("2026-12-14");
    expect(html).toContain("2026-12-13");
    expect(html).toContain("A day is listed only when it has at least one event");
    // Both days render the unknown row, and the day table shows the known channels beside it.
    expect(html.match(/unknown channel/g)?.length).toBeGreaterThanOrEqual(3); // aggregate row + one per day
    expect(html).toContain("npm");
    expect(html).not.toContain(">direct<");
  });

  it("says a failed read is absent, not zero", () => {
    const html = renderToStaticMarkup(
      createElement(ChannelAttributionPanel, {
        counts: null,
        reason: "the database could not be reached",
        windowLabel: "the last 7 days",
      }),
    );
    expect(html).toContain("The counts are absent, not zero");
  });
});
