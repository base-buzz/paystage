import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The seller page reaches `server-only` through the route index (Supabase helper); no test opens a socket.
vi.mock("server-only", () => ({}));

import { MarketTable } from "@/components/board-site/MarketSections";
import SellerPage from "@/app/board-site/seller/[address]/page";
import { deriveBoard, deriveMarket, sellersFromDirectory } from "@/lib/board-model";
import { MARKET, marketSellers } from "@/lib/listings";
import { DIRECTORY, formatPrice, type DirectoryRow } from "@/lib/directory";
import { sellerPath } from "@/lib/board-site";
import {
  PREFLIGHT_CHECK_URL,
  curlCommand,
  fetchSnippet,
  isPayableRow,
  payChallengeForRow,
} from "@/lib/seller-pay";

const boardMock = vi.hoisted(() => ({ read: null as unknown }));
vi.mock("@/lib/board", () => ({
  readBoard: async () => boardMock.read,
  unavailableReason: () => "test-unreadable",
}));

const payableRows = DIRECTORY.rows.filter(isPayableRow);

function textOf(markup: string): string {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the 402 challenge is derived from the board's own row", () => {
  it("has payable Base rows in the snapshot", () => {
    expect(payableRows.length).toBeGreaterThan(0);
  });

  it("prices every challenge with the same number the directory row carries", () => {
    for (const row of payableRows) {
      const challenge = payChallengeForRow(row)!;
      expect(challenge.priceLabel).toBe(formatPrice(row.priceUsd));
      expect(Number(challenge.amountAtomic) / 1_000_000).toBe(challenge.priceUsd);
      expect(formatPrice(Number(challenge.amountAtomic) / 1_000_000)).toBe(formatPrice(row.priceUsd));
    }
  });

  it("matches the amount, asset and payee in the recorded 402 challenge header for every payable row", () => {
    const probe = JSON.parse(
      gunzipSync(readFileSync(new URL("../../../scripts/fixtures/checked-sellers-probe-2026-11-27.json.gz", import.meta.url))).toString("utf8"),
    ) as {
      rows: Array<{
        resource: string;
        challenge_headers: Record<string, string>;
      }>;
    };
    const recorded = new Map(probe.rows.map((row) => [row.resource, row]));
    for (const row of payableRows) {
      const probeRow = recorded.get(row.resource);
      expect(probeRow, `no recorded probe for ${row.resource}`).toBeDefined();
      const header = probeRow!.challenge_headers?.["payment-required"];
      expect(header, `no recorded 402 header for ${row.resource}`).toBeTruthy();
      const body = JSON.parse(Buffer.from(header!, "base64").toString("utf8")) as {
        accepts?: Array<{ scheme?: string; network?: string; asset?: string; amount?: string; payTo?: string }>;
      };
      const base = (body.accepts ?? []).find((accept) => accept.network === "eip155:8453" && accept.scheme === "exact");
      expect(base, `no exact Base accept in the 402 for ${row.resource}`).toBeDefined();
      const challenge = payChallengeForRow(row)!;
      expect(challenge.amountAtomic).toBe(String(base!.amount));
      expect(challenge.priceLabel).toBe(formatPrice(Number(base!.amount) / 1_000_000));
      expect(challenge.asset).toBe(base!.asset);
      expect(challenge.payTo.toLowerCase()).toBe(String(base!.payTo).toLowerCase());
    }
  });

  it("refuses to build a challenge from a row with no price or a non-Base chain", () => {
    const base = payableRows[0]!;
    const noPrice: DirectoryRow = { ...base, priceUsd: 0 };
    const solana: DirectoryRow = { ...base, chain: "Solana" };
    expect(payChallengeForRow(noPrice)).toBeNull();
    expect(payChallengeForRow(solana)).toBeNull();
  });
});

describe("the snippet puts the preflight check first", () => {
  const challenge = payChallengeForRow(payableRows[0]!)!;
  const curl = curlCommand(challenge);
  const snippet = fetchSnippet(challenge);

  it("starts the curl command with the preflight link before the curl itself", () => {
    expect(curl.startsWith("# Check it first")).toBe(true);
    expect(curl.indexOf(PREFLIGHT_CHECK_URL)).toBeGreaterThan(-1);
    expect(curl.indexOf(PREFLIGHT_CHECK_URL)).toBeLessThan(curl.indexOf("curl -i"));
    expect(curl).toContain(challenge.endpoint);
    expect(curl).toContain(challenge.priceLabel);
  });

  it("starts the @x402/fetch snippet with the preflight link and carries endpoint, network and price", () => {
    expect(snippet.startsWith("// Check it first")).toBe(true);
    expect(snippet.indexOf(PREFLIGHT_CHECK_URL)).toBeGreaterThan(-1);
    expect(snippet.indexOf(PREFLIGHT_CHECK_URL)).toBeLessThan(snippet.indexOf("paidFetch("));
    expect(snippet).toContain(challenge.endpoint);
    expect(snippet).toContain(`"${challenge.network}"`);
    expect(snippet).toContain(challenge.priceLabel);
  });

  it("uses POST when the probed route is POST and leaves GET without a method flag", () => {
    const postRow = payableRows.find((row) => row.method === "POST")!;
    const post = payChallengeForRow(postRow)!;
    expect(post).not.toBeNull();
    expect(curlCommand(post)).toContain("-X POST");
    expect(fetchSnippet(post)).toContain('{ method: "POST" }');
    const getRow = payableRows.find((row) => row.method === "GET")!;
    const get = payChallengeForRow(getRow)!;
    expect(curlCommand(get)).not.toContain("-X POST");
    expect(fetchSnippet(get)).not.toContain('{ method: "POST" }');
  });
});

describe("the seller page renders the snippet with a copy button", () => {
  const { sellers } = sellersFromDirectory();
  const seller = sellers.find((entry) => entry.host === "ax1-new.vercel.app")!;
  const payee = seller.payees[0]!;
  const row = DIRECTORY.rows.find((entry) => entry.payTo.toLowerCase() === payee)!;
  const challenge = payChallengeForRow(row)!;

  async function render(): Promise<string> {
    boardMock.read = {
      ok: true,
      board: deriveBoard([], sellers, Date.parse("2026-12-15T00:00:00Z")),
      market: deriveMarket(marketSellers(), [], Date.parse("2026-12-15T00:00:00Z")),
      query: "",
      settlements: [],
    };
    return renderToStaticMarkup(await SellerPage({ params: Promise.resolve({ address: payee }) }));
  }

  it("shows the endpoint, the challenge price and a copy button", async () => {
    const html = await render();
    const text = textOf(html);
    expect(text).toContain(challenge.endpoint);
    expect(text).toContain(challenge.priceLabel);
    expect(text).toContain(challenge.amountAtomic);
    expect(text).toContain(challenge.payTo);
    expect(html).toContain('class="bs-copy-btn"');
    expect(html).toContain("Copy curl to clipboard");
    expect(html).toContain("Copy @x402/fetch snippet to clipboard");
  });

  it("places the preflight check link before the copyable command inside the snippet section", async () => {
    const html = await render();
    const payStart = html.indexOf('id="pay"');
    expect(payStart).toBeGreaterThan(-1);
    const payHtml = html.slice(payStart, html.indexOf('class="bs-seller-card"'));
    const preflight = payHtml.indexOf(PREFLIGHT_CHECK_URL);
    const curl = payHtml.indexOf("curl -i");
    expect(preflight).toBeGreaterThan(-1);
    expect(curl).toBeGreaterThan(-1);
    expect(preflight).toBeLessThan(curl);
  });
});

describe("the board row links to the seller's how-to-pay section", () => {
  it("links a ranked row that has a known payee, and only those rows", () => {
    const market = deriveMarket(marketSellers(), [], Date.parse("2026-12-15T00:00:00Z"));
    expect(MARKET.counts.total).toBeGreaterThan(0);
    const html = renderToStaticMarkup(createElement(MarketTable, { market }));
    const withPayee = market.rows.slice(0, 25).find((row) => row.payees.length > 0)!;
    expect(withPayee).toBeDefined();
    expect(html).toContain(`${sellerPath(withPayee.payees[0]!)}#pay`);
    expect(html).toContain("how to pay →");
    expect(market.rows.slice(0, 25).some((row) => row.payees.length === 0)).toBe(true);
  });
});
