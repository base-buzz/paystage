import { describe, expect, it, vi, beforeEach } from "vitest";

import type { BoardRead } from "@/lib/board";
import { deriveBoard, type Seller } from "@/lib/board-model";
import { CARD_MARK, cardDate, cardText } from "@/lib/share-card";

/**
 * The share card (#606) — every assertion here is the card refusing to say more than the board says.
 *
 * The route is drawn with `ImageResponse`, so the pixels cannot be read back in a unit test. The card's text is built
 * by `cardText()` and the PNG is checked for status and content type; the words are asserted on the same function the
 * route passes to the renderer.
 */
const NOW = Date.parse("2026-12-01T10:00:00Z");
const MIN = 60_000;
const PAYEE = "0x1111111111111111111111111111111111111111";

function seller(host: string, payee: string, price: number): Seller {
  return {
    host,
    category: "data",
    payees: [payee],
    prices: [price],
    priceMin: price,
    priceMax: price,
    routes: 1,
    route: "/x",
    verifiedOn: "2026-11-27",
    probeStatus: "verified",
  };
}

const SELLERS = [seller("alpha.test", PAYEE, 0.001), seller("quiet.test", "0x2222222222222222222222222222222222222222", 0.01)];

function readWith(settlementsIn24h: number): BoardRead {
  const settlements = Array.from({ length: settlementsIn24h }, (_, index) => ({
    tx: `0x${String(index + 1).padStart(64, "0")}`,
    at: NOW - (index + 1) * MIN,
    payee: PAYEE,
    payer: "0x9999999999999999999999999999999999999999",
    amountExact: "0.001000",
    amountUsd: 0.001,
    provenance: "unknown-agent" as const,
  }));
  return {
    ok: true,
    board: deriveBoard(settlements, SELLERS, NOW),
    market: { rows: [], summary: {} } as never,
    settlements,
    query: "select=test",
    dropped: 0,
    truncated: false,
    testnetSettled: null,
  };
}

describe("the card reports the board's standing", () => {
  it("shows the rank, the 24h settlements, the price band and the board's date", () => {
    const text = cardText("alpha.test", readWith(3), SELLERS);
    expect(text.headline).toBe("#1 today");
    expect(text.settlements).toBe("3");
    expect(text.price).toBe("$0.0010 · settles for $0.00124 on Base (breakeven $0.0012)");
    expect(text.date).toBe("2026-12-01 UTC");
    expect(text.detail).toContain("3 attributed settlements in the last 24 hours");
    expect(text.mark).toBe(CARD_MARK);
    expect(text.ranked).toBe(true);
  });

  it("never invents a rank for a probed seller the board did not rank", () => {
    const text = cardText("quiet.test", readWith(3), SELLERS);
    expect(text.headline).toBe("no attributed settlements");
    expect(text.headline).not.toContain("#");
    expect(text.settlements).toBe("0");
    expect(text.date).toBe("2026-12-01 UTC");
    expect(text.ranked).toBe(false);
  });

  it("says a host it has never seen is unknown, not rank zero", () => {
    const text = cardText("nobody.test", readWith(3), SELLERS);
    expect(text.headline).toBe("unknown host");
    expect(text.detail).toContain("not in our probe");
    expect(text.known).toBe(false);
    expect(text.price).toBe("not quoted");
  });

  it("says the index is unavailable rather than printing zero", () => {
    const text = cardText("alpha.test", { ok: false, reason: "unreachable", query: "select=test" }, SELLERS);
    expect(text.headline).toBe("index unavailable");
    expect(text.settlements).toBe("—");
    expect(text.date).toBe("date unavailable");
  });

  it("dates the card from the board clock, not the wall clock", () => {
    expect(cardDate(NOW)).toBe("2026-12-01 UTC");
    expect(cardDate(Date.parse("2026-11-29T23:59:59Z"))).toBe("2026-11-29 UTC");
  });
});

describe("the route serves a timeline-sized PNG", () => {
  const mockReadBoard = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    mockReadBoard.mockReset();
  });

  async function get(host: string) {
    vi.doMock("@/lib/board", () => ({ readBoard: mockReadBoard }));
    const { GET } = await import("@/app/s/[host]/route");
    return GET(new Request(`https://402board.com/s/${host}.png`), { params: Promise.resolve({ host }) });
  }

  it("returns 200 image/png for a host with settlements, at the Open Graph size", async () => {
    mockReadBoard.mockResolvedValue(readWith(3));
    const response = await get("alpha.test.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
    expect(response.headers.get("cache-control")).toContain("s-maxage=300");
    const bytes = new Uint8Array(await response.arrayBuffer());
    // The PNG signature, then the IHDR width/height — the image really is 1200×630.
    expect([...bytes.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(16)).toBe(1200);
    expect(view.getUint32(20)).toBe(630);
  });

  it("returns 200 with a card that says the host is unknown, never a 500", async () => {
    mockReadBoard.mockResolvedValue(readWith(3));
    const response = await get("nobody.test.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
  });

  it("still returns a card when the index is unavailable", async () => {
    mockReadBoard.mockResolvedValue({ ok: false, reason: "unreachable", query: "select=test" });
    const response = await get("alpha.test.png");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/png");
  });
});
