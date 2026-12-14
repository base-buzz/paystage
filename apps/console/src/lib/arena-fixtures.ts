/**
 * Deterministic fixture data for rendering the deck when the settlement index is unavailable
 * (local screenshots and visual review). Enabled only by `ARENA_FIXTURES=1`; never in production.
 *
 * The fixture's read instant defaults to `2026-12-06T12:00:00Z`, which is the capture date of
 * `arena-capture.generated.json`, so the Sellers panel is fresh rather than stale in screenshots.
 */
import type { BoardRead } from "@/lib/board";
import type { MarketRow, MarketView, Settlement } from "@/lib/board-model";
import { MARKET_SOURCE } from "@/lib/listings";
import { ARENA_ROSTER } from "@/lib/arena-roster";
import { buildSeasonRecords, deriveCrown, type ArenaSocialState, type BeaconRow } from "@/lib/arena-social";

export const FIXTURE_NOW = Date.parse("2026-12-06T12:00:00Z");

const HOSTS = [
  { host: "ax1-new.vercel.app", transfers: 968204, payers: 318, delta: -26.3 },
  { host: "www.api-xpay.com", transfers: 250230, payers: 156, delta: -39.2 },
  { host: "x402.clashofcoins.com", transfers: 54573, payers: 94, delta: 16.6 },
  { host: "www.stormstation247.com", transfers: 48675, payers: 81, delta: -31.7 },
  { host: "api.cleave.fi", transfers: 41557, payers: 73, delta: 29.8 },
  { host: "ladyfortunalx402.vercel.app", transfers: 25260, payers: 62, delta: 536.4 },
  { host: "win.oneshotagent.com", transfers: 20316, payers: 55, delta: 25.8 },
  { host: "blockrun.ai", transfers: 18121, payers: 49, delta: 3.4 },
  { host: "api.vapinetwork.ai", transfers: 17151, payers: 44, delta: 5414.8 },
  { host: "agent.pocket.network", transfers: 16463, payers: 39, delta: -47.2 },
  { host: "api.aidress.ai", transfers: 11992, payers: 33, delta: 49.3 },
  { host: "api.exa.ai", transfers: 11373, payers: 28, delta: 51.9 },
];

function payee(index: number): string {
  return `0x${String(index + 1).padStart(40, "0")}`;
}

export function fixtureSettlements(now: number = FIXTURE_NOW): Settlement[] {
  const settlements: Settlement[] = [];
  const amounts = [12.5, 0.04, 3.2, 0.25, 8.75, 0.1, 2.4, 0.5, 1.25, 0.02, 4.8, 0.15];
  for (let i = 0; i < 24; i += 1) {
    const hostIndex = i % 6;
    const payeeAddress = payee(hostIndex);
    const selfFunded = i === 5 || i === 17;
    const payer = selfFunded
      ? payeeAddress
      : `0x${String(1000 + (i % 9)).padStart(40, "0")}`;
    settlements.push({
      tx: `0x${String(i + 1).padStart(64, "a")}`,
      at: now - (i === 0 ? 2 * 60_000 : (i + 1) * 47 * 60_000),
      payee: payeeAddress,
      payer,
      amountUsd: amounts[i % amounts.length]!,
      provenance: "unknown-agent",
    });
  }
  return settlements;
}

export function fixtureMarket(now: number = FIXTURE_NOW): MarketView {
  const rows: MarketRow[] = HOSTS.map((entry, index) => ({
    rank: index + 1,
    host: entry.host,
    name: entry.host,
    settlements7d: entry.transfers,
    payers7d: entry.payers,
    income7dUsd: Number((entry.transfers * 0.012).toFixed(2)),
    networks: ["Base"],
    base: true,
    checkedAt: "2026-12-06",
    provenance: ["observatory"],
    payees: [payee(index)],
    indexed: index < 6
      ? { settlements: 3, lastAt: now - 3 * 60_000, lastTx: `0x${"b".repeat(64)}`, lastHour: 2 }
      : { settlements: 0, lastAt: 0, lastTx: "" },
    heat: null,
    firstAt: index < 6 ? now - 3 * 86_400_000 : null,
    behind: index === 0 ? 0 : null,
  }));
  return {
    now,
    source: MARKET_SOURCE,
    rows,
    summary: {
      marketSellers: 5705,
      ranked: 5705,
      withKnownPayee: 2860,
      withoutPayee: 2845,
      indexSettlements7d: 24,
      indexAttributed7d: 24,
      indexDropped7d: 0,
      truncated: false,
      excludedFromRanking: 0,
      settledLastHour: 6,
      hot: [],
    },
  };
}

export function fixtureBoardRead(now: number = FIXTURE_NOW): BoardRead {
  const market = fixtureMarket(now);
  const settlements = fixtureSettlements(now);
  return {
    ok: true,
    board: {
      now,
      window: { dayStart: now - 86_400_000, hourStart: now - 3_600_000, sprintStart: now - 3_600_000, nextSprint: now + 3_600_000 },
      summary: { attributed24h: 6, unattributed24h: 0, sellersRanked: 6, settlements24h: 6 },
      rows: [],
      king: null,
      sprint: { count: 0, rows: [], resetsInMs: 3_600_000 },
      season: null,
      ticker: [],
      coverage: { probedSellers: 4180, sellersWithSettlements: 6, excluded: [], probeDate: "2026-11-27" },
      index: {
        settlements: settlements.length,
        firstAt: settlements.at(-1)?.at ?? null,
        lastAt: settlements[0]?.at ?? null,
        payees: 6,
        payers: 9,
        provenance: { "dev-loadgen": 0, "our-probe": 0, "operator-agent": 0, "unknown-agent": settlements.length },
        matched: settlements.length,
        unmatched: [],
        unmatchedTotal: 0,
        truncated: false,
      },
    },
    market,
    settlements,
    query: "fixture",
    dropped: 0,
    truncated: false,
    testnetSettled: null,
  } as unknown as BoardRead;
}

export function fixtureSocial(today: string = "2026-12-06"): {
  ok: true;
  seasons: ArenaSocialState["seasons"];
  crown: ReturnType<typeof deriveCrown>;
  source: "arena_beacons";
} {
  const splits: Array<{ player: string; external: number; selfFunded: number; unknown: number }> = [
    { player: "ada", external: 300, selfFunded: 120, unknown: 0 },
    { player: "grace", external: 80, selfFunded: 230, unknown: 0 },
    { player: "linus", external: 260, selfFunded: 0, unknown: 0 },
    { player: "mira", external: 0, selfFunded: 0, unknown: 180 },
  ];
  const rows: BeaconRow[] = splits.flatMap((entry) => {
    const out: BeaconRow[] = [];
    if (entry.external) out.push({ player: entry.player, day: "2026-12-06", points: entry.external, provenance: "external" });
    if (entry.selfFunded) out.push({ player: entry.player, day: "2026-12-06", points: entry.selfFunded, provenance: "self-funded" });
    if (entry.unknown) out.push({ player: entry.player, day: "2026-12-06", points: entry.unknown });
    return out;
  });
  const seasons = buildSeasonRecords(rows, ARENA_ROSTER);
  return {
    ok: true,
    seasons,
    crown: deriveCrown(rows, { today }),
    source: "arena_beacons",
  };
}
