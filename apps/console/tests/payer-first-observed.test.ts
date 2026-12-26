/**
 * #1125 — "new" is a fact about our index, not about the market.
 *
 * The board's old `firstSeen` was computed over the rows the request loaded, while its comment said "ever
 * recorded". This test pins the two facts apart:
 *
 *   · without the per-payee store, a first-ever payee and a rotation look the same (both "first observed in
 *     this window");
 *   · with the store, the rotation is `new-address` and names the host and the previous address;
 *   · a payee first seen before the loaded window gets no banner, because its oldest loaded line is not its
 *     first observation.
 */
import { createHash } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  deriveBoard,
  firstObservedSentence,
  shortAddress,
  type PayeeFirstObservedMap,
  type Settlement,
  type Seller,
} from "@/lib/board-model";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const OLD = "0x1111111111111111111111111111111111111111";
const ROTATED = "0x2222222222222222222222222222222222222222";
const FIRST_EVER = "0x3333333333333333333333333333333333333333";
const PAYER = "0x9999999999999999999999999999999999999999";

const tx = (seed: string) => `0x${createHash("sha256").update(seed).digest("hex")}`;

function seller(host: string, payee: string, price: number): Seller {
  return {
    host,
    category: "data",
    mpp: null,
    payees: [payee],
    prices: [price],
    priceMin: price,
    priceMax: price,
    routes: 1,
    route: "/paid",
    verifiedOn: "2026-12-14",
    probeStatus: "verified",
  };
}

/** The rotation is visible to the probe only as `ROTATED`; the old address is gone from the listing. */
const SELLERS: Seller[] = [seller("alpha.test", ROTATED, 0.01), seller("beta.test", FIRST_EVER, 0.02)];

const settlement = (at: number, payee: string, amountUsd: number, seed: string): Settlement => ({
  tx: tx(seed),
  at,
  payee,
  payer: PAYER,
  amountUsd,
  provenance: "dev-loadgen",
});

const SETTLEMENTS: Settlement[] = [
  settlement(Date.parse("2026-12-14T11:00:00Z"), FIRST_EVER, 0.02, "first-ever"),
  settlement(Date.parse("2026-12-14T10:00:00Z"), ROTATED, 0.01, "rotation"),
  settlement(Date.parse("2026-12-10T00:00:00Z"), OLD, 0.01, "old"),
];

const STORE: PayeeFirstObservedMap = {
  [OLD]: {
    firstObservedAt: "2026-11-01T00:00:00.000Z",
    lastObservedAt: "2026-12-10T00:00:00.000Z",
    windowStart: "2026-11-01T00:00:00.000Z",
    source: "supabase:public.events",
    addressChange: null,
  },
  [ROTATED]: {
    firstObservedAt: "2026-12-14T10:00:00.000Z",
    lastObservedAt: "2026-12-14T10:00:00.000Z",
    windowStart: "2026-11-14T00:00:00.000Z",
    source: "supabase:public.events",
    addressChange: { kind: "new-address", evidence: "same-host-sweep", host: "alpha.test", previousPayee: OLD },
  },
  [FIRST_EVER]: {
    firstObservedAt: "2026-12-14T11:00:00.000Z",
    lastObservedAt: "2026-12-14T11:00:00.000Z",
    windowStart: "2026-11-14T00:00:00.000Z",
    source: "supabase:public.events",
    addressChange: null,
  },
};

const line = (board: ReturnType<typeof deriveBoard>, payee: string) =>
  board.ticker.find((entry) => entry.payee === payee)!;

describe("without the per-payee store, a rotation and a first-ever payee are indistinguishable", () => {
  const board = deriveBoard(SETTLEMENTS, SELLERS, NOW, false, null, {});

  it("labels both as first observed in this window, with no address qualifier", () => {
    expect(line(board, ROTATED).firstObservedLabel).toBe("First observed in this window");
    expect(line(board, FIRST_EVER).firstObservedLabel).toBe("First observed in this window");
    expect(line(board, ROTATED).firstObservedLabel).toBe(line(board, FIRST_EVER).firstObservedLabel);
    expect(line(board, ROTATED).addressChange).toBeNull();
  });
});

describe("with the store, the rotation is new-address and the first-ever payee is not", () => {
  const board = deriveBoard(SETTLEMENTS, SELLERS, NOW, false, null, STORE);

  it("names the host and the previous address on the rotation", () => {
    const rotation = line(board, ROTATED);
    expect(rotation.firstObservedHere).toBe(true);
    expect(rotation.addressChange?.kind).toBe("new-address");
    expect(rotation.firstObservedLabel).toContain("First observed in this window");
    expect(rotation.firstObservedLabel).toContain(`new-address — alpha.test also served ${shortAddress(OLD)}`);
  });

  it("does not call the first-ever payee a rotation", () => {
    const firstEver = line(board, FIRST_EVER);
    expect(firstEver.firstObservedHere).toBe(true);
    expect(firstEver.addressChange).toBeNull();
    expect(firstEver.firstObservedLabel).toBe("First observed in this window");
  });

  it("prints the store's date when the first observation predates the loaded window", () => {
    const old = line(board, OLD);
    expect(old.firstBlood).toBe(true);
    expect(old.firstObservedHere).toBe(true);
    expect(old.firstObservedLabel).toBe("First observed 2026-11-01");
    expect(old.firstObservedAtIso).toBe("2026-11-01T00:00:00.000Z");
  });
});

describe("the sentence formatter", () => {
  it("prints a date when the first observation predates the window", () => {
    expect(firstObservedSentence({ firstObservedAt: "2026-12-01T00:00:00.000Z", addressChange: null }, Date.parse("2026-12-13T00:00:00Z"))).toBe(
      "First observed 2026-12-01",
    );
  });

  it("prints the window phrase when the first observation is inside it", () => {
    expect(firstObservedSentence({ firstObservedAt: "2026-12-13T00:00:00.000Z", addressChange: null }, Date.parse("2026-12-13T00:00:00Z"))).toBe(
      "First observed in this window",
    );
  });

  it("keeps first observed as the primary label when a rotation cannot be proven", () => {
    expect(
      firstObservedSentence(
        { firstObservedAt: "2026-12-13T00:00:00.000Z", addressChange: { kind: "new (unmapped)" } },
        Date.parse("2026-12-13T00:00:00Z"),
      ),
    ).toBe("First observed in this window · new (unmapped) — the host sweep has no payTo for this address");
  });
});

describe("the rendered ticker says first observed, not First Blood", () => {
  it("renders the label and retires the old banner", async () => {
    const { Ticker } = await import("@/components/board-site/BoardSections");
    const board = deriveBoard(SETTLEMENTS, SELLERS, NOW, false, null, STORE);
    const html = renderToStaticMarkup(createElement(Ticker, { board }));
    expect(html).toContain("First observed in this window");
    expect(html).toContain("new-address");
    expect(html).not.toContain("First Blood");
  });
});
