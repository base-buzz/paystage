/**
 * The board's settlement cursor (#632).
 *
 * The two properties worth pinning are the ones a poll gets wrong: **an unchanged window returns nothing** (otherwise a 5-second poll re-renders cards that
 * did not arrive, which is a timer pretending to be data), and **an unknown cursor returns the window** rather than an empty answer about a change that did
 * happen.
 */
import { describe, expect, it } from "vitest";

import { GET } from "../src/app/api/board/settlements/route";

const get = async (query = "") => {
  const res = await GET(new Request(`https://402board.com/api/board/settlements${query}`));
  return { status: res.status, headers: res.headers, body: await res.json() };
};

describe("board settlements cursor", () => {
  it("serves the snapshot window with a cursor and says what the cursor is over", async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.mode).toBe("snapshot");
    expect(body.cursor).toMatch(/#\d+$/);
    expect(Array.isArray(body.cards)).toBe(true);
    expect(body.note).toContain("committed snapshot");
  });

  it("returns nothing new when the cursor is the newest position", async () => {
    const first = await get();
    const again = await get(`?since=${encodeURIComponent(first.body.cursor)}`);
    expect(again.body.cards).toHaveLength(0);
    expect(again.body.cursor).toBe(first.body.cursor);
  });

  it("serves the five totals the pipeline strip prints, and no sixth", async () => {
    const { body } = await get();
    expect(Object.keys(body.totals).sort()).toEqual(["addresses", "buyers", "cards", "transfers1h", "usdc"]);
  });

  it("returns the window when the cursor belongs to a snapshot we no longer have", async () => {
    const stale = await get("?since=2020-01-01T00:00:00.000Z%230");
    expect(stale.body.cards.length).toBeGreaterThan(0);
  });

  it("never caches a poll", async () => {
    const { headers } = await get();
    expect(headers.get("cache-control")).toBe("no-store");
  });
});
