import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { deriveCards, deriveLedger, deriveStandings, SCORE_RULE } from "@/lib/arena";
import type { MarketView, Settlement } from "@/lib/board-model";

/**
 * #643: a score may be read from a settled `events` row, never from an inbound request.
 *
 * The claim is testable in two ways, and the test does both because either alone is weak:
 *
 *  1. **Source** — the score path has no request object, no network call and no counter; the query that feeds it
 *     carries the settlement filters. `grep` is the reviewer's check and this is the same check as a gate.
 *  2. **Behaviour** — the derivation is a function of settlements only, so removing a settlement changes the score
 *     and there is no request-shaped argument through which a call could add one.
 *
 * The inbound request paths under `src/app/api` are scanned too: none of them imports a score derivation, so there is
 * no route that could call one with request data. The beacon route credits **activity points** in its own table; it
 * does not touch `deriveStandings`, `deriveLedger` or `deriveCards`.
 */

const SRC = new URL("../src/", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

const NOW = Date.parse("2026-12-02T00:00:00Z");
const HOUR = 3_600_000;
const PAYEE = "0x1111111111111111111111111111111111111111";

function market(): MarketView {
  return {
    now: NOW,
    source: "test",
    rows: [
      {
        rank: 1,
        host: "seller.example",
        name: null,
        settlements7d: 1,
        payers7d: 1,
        income7dUsd: 1,
        networks: ["base"],
        base: true,
        checkedAt: null,
        provenance: ["observatory"],
        payees: [PAYEE],
        indexed: null,
        heat: "hot",
      },
    ],
    summary: {
      marketSellers: 1,
      ranked: 1,
      withKnownPayee: 1,
      withoutPayee: 0,
      indexSettlements7d: 1,
      indexAttributed7d: 1,
      indexDropped7d: 0,
      truncated: false,
      settledLastHour: 0,
      hot: [],
    },
  } as unknown as MarketView;
}

function settlement(over: Partial<Settlement> = {}): Settlement {
  return {
    tx: `0x${"a".repeat(64)}`,
    at: NOW - HOUR,
    payee: PAYEE,
    payer: "0x3333333333333333333333333333333333333333",
    amountUsd: 1,
    provenance: "unknown-agent",
    ...over,
  };
}

describe("the settlement query is the only score input", () => {
  it("keeps the settlement filters on the board query", () => {
    const board = read("lib/board.ts");
    expect(board).toContain('decision=in.(settled,pay)');
    expect(board).toContain("tx_hash=not.is.null");
    expect(board).toContain("pay_to=not.is.null");
    expect(board).toContain("amount_usdc=gt.0");
    expect(board).toContain("network=eq.eip155:8453");
    // One read, cached for a minute: the request path does not query per view.
    expect(board).toMatch(/CACHE_TTL_MS\s*=\s*60_000/);
    expect(board).toMatch(/selectRowsStrict<SettlementRow>\("events", SETTLEMENTS_QUERY\)/);
  });

  it("keeps the score module free of request objects, network calls and counters", () => {
    const arena = read("lib/arena.ts");
    // Comments may name the request; code may not read one. Drop comment lines before scanning.
    const code = arena
      .split("\n")
      .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line))
      .join("\n");
    expect(code).not.toMatch(/\brequest\s*[.:=)]|\breq\s*[.:=)]|\bheaders\s*[.:=)]/);
    expect(code).not.toMatch(/\bfetch\s*\(|selectRows|countRows|supabase/);
    expect(code).not.toMatch(/\b(score|points)\s*(\+=|\+\+|=\s*\1\s*\+)/);
    expect(SCORE_RULE).toContain("inbound request never increments");
  });

  it("does not import a score derivation from any API route", () => {
    const apiDir = new URL("../src/app/api/", import.meta.url);
    const walk = (dir: URL): URL[] => {
      const out: URL[] = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, dir);
        if (entry.isDirectory()) out.push(...walk(child));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(child);
      }
      return out;
    };
    for (const file of walk(apiDir)) {
      const source = readFileSync(file, "utf8");
      expect(source, file.pathname).not.toMatch(/deriveStandings|deriveLedger|deriveCards/);
    }
  });

  it("feeds the settlement rail, seller cards and standings without inventing a score", () => {
    // #998/#1098: the leaderboard rows and the seller cards derive from the same settlement read as the ledger, so
    // the page may derive standings, cards and their 24h series. It must still not derive points, and it must not
    // pass a request count into any of them.
    const page = read("app/arena/page.tsx");
    expect(page).toContain("readBoard");
    expect(page).toContain("deriveLedger");
    expect(page).toContain("deriveStandings");
    expect(page).toContain("deriveCards");
    expect(page).toContain("deriveCardSeries");
    expect(page).not.toContain("request");
    expect(page).toContain("ArenaDeck");
  });
});

describe("the score changes with settlements, not with requests", () => {
  it("derives the same standings twice from the same settled rows", () => {
    const rows = [settlement()];
    const a = deriveStandings(rows, market(), NOW);
    const b = deriveStandings(rows, market(), NOW);
    expect(b).toEqual(a);
    expect(a[0]?.split.external).toBe(1);
  });

  it("follows a removed settlement and never gains one from a request count", () => {
    const two = [settlement(), settlement({ tx: `0x${"b".repeat(64)}` })];
    expect(deriveStandings(two, market(), NOW)[0]?.split.external).toBe(2);
    expect(deriveStandings([two[0]!], market(), NOW)[0]?.split.external).toBe(1);
    // There is no fourth argument and no request object: a call count cannot be passed into this derivation.
    expect(deriveStandings.length).toBe(3);
    expect(deriveLedger.length).toBe(3);
    expect(deriveCards.length).toBe(3);
  });
});
