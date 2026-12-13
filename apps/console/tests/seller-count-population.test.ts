import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { SellerCountCatalogue } from "@/components/board-site/SellerCountCatalogue";
import { ChainsPanel } from "@/components/arena/ArenaPanels";
import AdvertisedPricesPage from "@/app/price-index/advertised/page";
import BoardMethodPage from "@/app/board/method/page";
import DocsPage from "@/app/docs/page";
import PayeeMarketPage from "@/app/market/payees/page";
import PriceIndexPage from "@/app/price-index/page";
import SellersPage from "@/app/board-site/sellers/page";
import StatusPage from "@/app/board-site/status/page";
import { CHAINS_SOURCE, deriveChains } from "@/lib/arena";
import {
  EMPTY_INDEX,
  PROBE_SNAPSHOT_DATE,
  probePopulationLabel,
  sellersFromDirectory,
  type BoardView,
  type MarketView,
} from "@/lib/board-model";
import { MARKET_SOURCE } from "@/lib/listings";
import { PAYEE_MAP } from "@/lib/payee-map";
import { PAYEE_SWEEP } from "@/lib/payee-sweep";
import { PAYEE_MARKET } from "@/lib/market-payees";
import observatory from "@/lib/market-observatory.generated.json";
import { GET as getChainSplit } from "@/app/api/market/chain-split/route";
import { GET as getProviderResources } from "@/app/api/provider-resources/route";

/**
 * #962 — every published seller count states the population it counts and the date it was captured.
 *
 * The list below is deliberately explicit: the surfaces #962 patched and the ones already compliant before it.
 * A new seller-count surface is not covered by adding a number somewhere — it has to be added here, with its
 * count, its population word and its capture date, or the guard below never sees it. That is the point: the
 * test is the check, not a memory of which pages were fixed.
 *
 * The popuplation vocabulary is fixed for the same reason:
 *   - distinct payees        (the market/catalogue seller count)
 *   - host listings          (the probe, the observatory, the arena chain sidebar)
 *   - provider (host listing) (the price index series and the provider record)
 * A count labelled "sellers" without one of those is what this test fails on.
 */

type Surface = {
  id: string;
  /** Rendered text or the exported sentence the page prints. */
  text: string;
  /** The numeral or close pattern a reader sees. */
  count: RegExp;
  /** Which population this count is over. */
  population: string;
  /** The capture date the count came from. */
  date: string | null;
};

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function render(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return textOf(renderToStaticMarkup(element));
}

/** A board read that is readable, so the probe/status/method pages render their counts rather than "unavailable". */
const BOARD: BoardView = {
  now: Date.parse("2026-12-10T00:00:00Z"),
  window: { dayStart: 0, hourStart: 0, sprintStart: 0, nextSprint: 0 },
  summary: { attributed24h: 0, unattributed24h: 0, sellersRanked: 0, settlements24h: 0, settledUsdMinor: 0n },
  rows: [],
  king: null,
  sprint: { count: 0, rows: [], resetsInMs: 0 },
  season: null,
  ticker: [],
  coverage: {
    probedSellers: sellersFromDirectory().sellers.length,
    sellersWithSettlements: 0,
    excluded: [],
    probeDate: PROBE_SNAPSHOT_DATE,
  },
  index: EMPTY_INDEX,
};

const READ = { ok: true as const, board: BOARD, query: "", settlements: [] };

const boardMock = vi.hoisted(() => ({ read: null as unknown }));
vi.mock("@/lib/board", () => ({
  readBoard: async () => boardMock.read,
  unavailableReason: () => "test-unreadable",
}));

let surfaces: Surface[] = [];

beforeAll(async () => {
  boardMock.read = READ;

  const probeCount = sellersFromDirectory().sellers.length;
  const probeText = probePopulationLabel(probeCount);
  const latest = (observatory as unknown as { history: { at: string; providers: number }[] }).history.at(-1)!;

  const chainRows = deriveChains({
    rows: [
      { networks: ["Base"] },
      { networks: ["Base", "Solana"] },
      { networks: ["Polygon"] },
    ],
  } as unknown as MarketView);

  const [sellersMarkup, statusMarkup, methodMarkup] = await Promise.all([
    SellersPage().then((element) => render(element)),
    StatusPage().then((element) => render(element)),
    BoardMethodPage().then((element) => render(element)),
  ]);

  surfaces = [
    {
      id: "/board-site (market catalogue, already compliant)",
      text: render(createElement(SellerCountCatalogue)),
      count: /1,573/,
      population: "distinct payees",
      date: "2026-12-05",
    },
    {
      id: "/market/payees (already compliant)",
      text: render(createElement(PayeeMarketPage)),
      count: /2,375/,
      population: "distinct payees with volume",
      date: "2026-12-05",
    },
    {
      id: "/price-index/advertised (already compliant)",
      text: render(createElement(AdvertisedPricesPage)),
      count: new RegExp(PAYEE_SWEEP.summary.distinctPayees.toLocaleString("en-US").replace(/,/g, "\\,")),
      population: "distinct payees",
      date: PAYEE_SWEEP.sweepDate,
    },
    {
      id: "/price-index (providers column, patched)",
      text: render(createElement(PriceIndexPage)),
      count: new RegExp(latest.providers.toLocaleString("en-US").replace(/,/g, "\\,")),
      population: "providers (host listings)",
      date: latest.at,
    },
    {
      id: "/arena (chain sidebar, patched)",
      text: `${render(createElement(ChainsPanel, { chains: chainRows, now: BOARD.now }))} ${CHAINS_SOURCE}`,
      count: /Base\s+2/,
      population: "host listings",
      date: MARKET_SOURCE.capturedOn,
    },
    {
      id: "/board-site/sellers (probe page, patched)",
      text: sellersMarkup,
      count: new RegExp(probeCount.toLocaleString("en-US").replace(/,/g, "\\,")),
      population: probeText.replace(/^\d[\d,]*\s/, ""),
      date: PROBE_SNAPSHOT_DATE,
    },
    {
      id: "/board-site/status (probe snapshot, patched)",
      text: statusMarkup,
      count: new RegExp(probeCount.toLocaleString("en-US").replace(/,/g, "\\,")),
      population: probeText.replace(/^\d[\d,]*\s/, ""),
      date: PROBE_SNAPSHOT_DATE,
    },
    {
      id: "/board/method (probe snapshot, patched)",
      text: methodMarkup,
      count: new RegExp(probeCount.toLocaleString("en-US").replace(/,/g, "\\,")),
      population: probeText.replace(/^\d[\d,]*\s/, ""),
      date: PROBE_SNAPSHOT_DATE,
    },
    {
      id: "/docs (challenge-size sample, patched)",
      text: render(createElement(DocsPage)),
      count: /96/,
      population: "seller endpoints",
      date: "2026-11-27",
    },
  ];
});

describe("#962 every published seller count states its population and capture date", () => {
  it("walks the explicit surface list and fails if any count lacks its population or date", () => {
    expect(surfaces.length).toBe(9);
    for (const surface of surfaces) {
      expect(surface.text, `${surface.id}: count`).toMatch(surface.count);
      expect(surface.text, `${surface.id}: population`).toContain(surface.population);
      expect(surface.date, `${surface.id}: capture date must be present`).not.toBeNull();
      expect(surface.text, `${surface.id}: capture date`).toContain(surface.date!);
    }
  });

  it("keeps the count and date tied to the committed artefacts, not a retyped figure", () => {
    expect(PAYEE_MAP.distinctPayees).toBe(1573);
    expect(PAYEE_MARKET.totals.payees).toBe(2375);
    expect(PAYEE_SWEEP.summary.distinctPayees).toBe(2909);
    expect(PROBE_SNAPSHOT_DATE).toBe("2026-11-27");
  });

  it("publishes the population and capture date beside the provider record's priced count in JSON", async () => {
    const response = getProviderResources();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      distribution: { pricedSellers: number; countPopulation: string; captureDate: string };
    };
    expect(Number.isInteger(body.distribution.pricedSellers)).toBe(true);
    expect(body.distribution.countPopulation).toContain("priced providers (host listings)");
    expect(body.distribution.captureDate).toBe("2026-12-04");
  });

  it("publishes the population and capture date beside the chain-split sellers count in JSON", async () => {
    const response = await getChainSplit();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      weeks: { week: string; capture: { used: { at: string } }; split: { sellersTotal: number; countPopulation: string; captureDate: string } }[];
    };
    const week = body.weeks.at(-1)!;
    expect(Number.isInteger(week.split.sellersTotal)).toBe(true);
    expect(week.split.countPopulation).toContain("top 50 host listings");
    expect(week.split.captureDate).toBe(week.capture.used.at);
  });
});
