import { describe, expect, it } from "vitest";
import {
  describeDenyList,
  describeIssuer,
  describeVerifiedPayee,
  fetchSellerRow,
  matchSellerRow,
  parseAsk,
  parseSellerRow,
  renderAskText,
  trustFromSellerRow,
  type AskInput,
} from "../src/index.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");
const PAYEE = "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae";
const ASK: AskInput = {
  askId: "ask_row",
  seller: { host: "api.paystage.xyz", payee: PAYEE, name: "PayStage Evaluate" },
  resource: { method: "GET", url: "https://api.paystage.xyz/v1/price" },
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: "stablecoin",
  sellerRowUrl: "https://402board.com/api/board/seller/0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
  presentedAt: NOW.toISOString(),
};

describe("@paystage/ask — the seller's board row", () => {
  it("parses the two facts the card shows and never invents a verified or clear state", () => {
    const row = parseSellerRow({
      host: "API.PAYSTAGE.XYZ",
      payee: PAYEE,
      verifiedPayee: true,
      denyList: "clear",
      rank: 4,
      settlements24h: 12,
      usd24h: 0.24,
      checkedOn: "2026-12-14",
      source: "402board",
    });
    expect(row).toMatchObject({
      host: "api.paystage.xyz",
      payee: PAYEE,
      verifiedPayee: true,
      denyList: "clear",
      rank: 4,
      settlements24h: 12,
      usd24h: 0.24,
      checkedOn: "2026-12-14",
      source: "402board",
    });
    expect(parseSellerRow({ host: "x.test", verifiedPayee: "yes", denyList: "probably" })).toMatchObject({
      verifiedPayee: null,
      denyList: "unknown",
    });
    expect(parseSellerRow({ host: "x.test" }).verifiedPayee).toBeNull();
  });

  it("matches the row to the ask on host and payee", () => {
    const ask = parseAsk(ASK, { now: NOW });
    const row = parseSellerRow({ host: "api.paystage.xyz", payee: PAYEE, verifiedPayee: true, denyList: "clear" });
    expect(matchSellerRow(row, ask)).toEqual({ match: true });
    expect(
      matchSellerRow(parseSellerRow({ host: "other.test", payee: PAYEE, verifiedPayee: true, denyList: "clear" }), ask),
    ).toMatchObject({ match: false });
    expect(
      matchSellerRow(
        parseSellerRow({
          host: "api.paystage.xyz",
          payee: "0x0000000000000000000000000000000000000001",
          verifiedPayee: true,
          denyList: "clear",
        }),
        ask,
      ),
    ).toMatchObject({ match: false });
    expect(matchSellerRow(parseSellerRow({ verifiedPayee: true, denyList: "clear" }), ask)).toMatchObject({
      match: false,
    });
  });

  it("fetches a row as public JSON with no credentials and no cache", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const read = await fetchSellerRow(ASK.sellerRowUrl as string, {
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return new Response(
          JSON.stringify({ host: "api.paystage.xyz", payee: PAYEE, verifiedPayee: true, denyList: "clear" }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    });
    expect(read.ok).toBe(true);
    if (read.ok) expect(read.row.verifiedPayee).toBe(true);
    expect(calls[0]?.init).toMatchObject({ method: "GET", credentials: "omit", cache: "no-store" });
  });

  it("reports an unreadable row as a failure, never as clear", async () => {
    const failures: Array<() => Promise<Response>> = [
      async () => new Response("nope", { status: 500 }),
      async () => new Response("not json", { status: 200 }),
      async () => {
        throw new Error("offline");
      },
    ];
    for (const failure of failures) {
      const read = await fetchSellerRow(ASK.sellerRowUrl as string, { fetchImpl: failure as unknown as typeof fetch });
      expect(read.ok).toBe(false);
      if (!read.ok) expect(read.reason).toBeTruthy();
    }
  });

  it("turns a row into trust and renders both promises and the board row in text", () => {
    const row = parseSellerRow({
      host: "api.paystage.xyz",
      payee: PAYEE,
      verifiedPayee: true,
      denyList: "clear",
      checkedOn: "2026-12-14",
      source: "402board",
    });
    const trust = trustFromSellerRow(row, "https://402board.com/seller/0x1b22");
    expect(trust).toMatchObject({ verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0x1b22" });

    const text = renderAskText({ ...ASK, trust }, { now: NOW });
    expect(text).toContain("This call:   0.02 USDC");
    expect(text).toContain("Period cap:  up to 5.00 USDC per day");
    expect(text).toContain("verified payee");
    expect(text).toContain("not on the shipped deny list");
    expect(text).toContain("does not take a payment");
    expect(text).not.toContain("card number");

    expect(describeVerifiedPayee(null)).toBe("not recorded");
    expect(describeDenyList(null)).toBe("unknown");
    expect(describeIssuer(parseAsk({ ...ASK, issuer: "card" }, { now: NOW }))).toContain("card-network credential");
  });

  it("does not show a mismatched row as verified", () => {
    const text = renderAskText(ASK, {
      now: NOW,
      sellerRow: parseSellerRow({ host: "other.test", verifiedPayee: true, denyList: "clear" }),
    });
    expect(text).not.toContain("verified payee");
    expect(text).toContain("deny list: unknown");
  });
});
