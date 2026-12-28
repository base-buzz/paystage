import { describe, expect, it } from "vitest";
import {
  AskError,
  addPeriod,
  parseAsk,
  periodLabel,
  periodSeconds,
  validateAsk,
  type AskInput,
} from "../src/index.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");

const FLAT_ASK: AskInput = {
  askId: "ask_flat",
  seller: { host: "api.example.com", payee: "0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD", name: "Example API" },
  resource: { method: "get", url: "https://api.example.com/v1/price/ETH" },
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: { kind: "stablecoin", mandateEndpoint: "https://vouchguard.app/api/mandates" },
  sellerRowUrl: "https://402board.com/api/board/seller/0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
  as_of: NOW.toISOString(),
};

const NESTED_ASK = {
  askId: "ask_nested",
  seller: { host: "api.example.com", payee: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd", name: "Example API" },
  resource: { method: "GET", url: "https://api.example.com/v1/price/ETH" },
  price: { amount: "0.02", currency: "USDC", network: "eip155:8453" },
  grant: { cap: "5.00", period: "day", expiresAt: "2026-12-21T00:00:00.000Z" },
  trust: { verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" },
  issuer: { kind: "card", credentialFlowUrl: "https://issuer.example/credentials" },
  as_of: NOW.toISOString(),
};

describe("@paystage/ask — the ask object", () => {
  it("normalises the flat row shape and the nested spec shape to the same canonical fields", () => {
    const flat = parseAsk(FLAT_ASK, { now: NOW });
    expect(flat.seller.host).toBe("api.example.com");
    expect(flat.seller.payee).toBe("0xabcdefabcdefabcdefabcdefabcdefabcdefabcd");
    expect(flat.resource.method).toBe("GET");
    expect(flat.price).toEqual({ amount: "0.02", currency: "USDC", network: null });
    expect(flat.grant.cap).toBe("5.00");
    expect(flat.grant.period).toBe("day");
    expect(flat.grant.expiresAt).toBe("2026-12-15T00:00:00.000Z");
    expect(flat.cap).toBe(flat.grant.cap);
    expect(flat.period).toBe(flat.grant.period);
    expect(flat.currency).toBe("USDC");
    expect(flat.issuer.kind).toBe("stablecoin");
    expect(flat.issuer.mandateEndpoint).toBe("https://vouchguard.app/api/mandates");
    expect(flat.sellerRowUrl).toContain("/api/board/seller/");

    const nested = parseAsk(NESTED_ASK, { now: NOW });
    expect(nested.price).toEqual({ amount: "0.02", currency: "USDC", network: "eip155:8453" });
    expect(nested.grant.expiresAt).toBe("2026-12-21T00:00:00.000Z");
    expect(nested.issuer.kind).toBe("card");
    expect(nested.issuer.credentialFlowUrl).toBe("https://issuer.example/credentials");
    expect(nested.trust).toMatchObject({ verifiedPayee: true, denyList: "clear" });
  });

  it("represents a stablecoin request and a card-network credential request with the same object", () => {
    const stable = parseAsk(FLAT_ASK, { now: NOW });
    const card = parseAsk({ ...NESTED_ASK, issuer: { kind: "card" } }, { now: NOW });
    expect(Object.keys(stable)).toEqual(Object.keys(card));
    expect(stable.issuer.kind).toBe("stablecoin");
    expect(card.issuer.kind).toBe("card");
  });

  it("keeps per-purchase price and period cap distinct", () => {
    const ask = parseAsk(FLAT_ASK, { now: NOW });
    expect(ask.price.amount).toBe("0.02");
    expect(ask.grant.cap).toBe("5.00");
    expect(ask.price.amount).not.toBe(ask.grant.cap);
  });

  it("derives a bounded expiry when expiresAt is absent, never an unbounded grant", () => {
    const ask = parseAsk(FLAT_ASK, { now: NOW });
    // as_of is an ISO-8601 UTC date (YYYY-MM-DD), so a derived expiry starts at that UTC midnight.
    expect(ask.as_of).toBe("2026-12-14");
    expect(Date.parse(ask.grant.expiresAt)).toBe(Date.parse("2026-12-14T00:00:00.000Z") + 86_400_000);
    expect(parseAsk({ ...FLAT_ASK, period: "week" }, { now: NOW }).grant.expiresAt).toBe(
      addPeriod("2026-12-14", "week"),
    );
    expect(periodSeconds("day")).toBe(86_400);
    expect(periodSeconds("week")).toBe(604_800);
    expect(periodSeconds("month")).toBe(2_592_000);
    expect(periodLabel("month")).toBe("1 month");
  });

  it("accepts a host string, a resource string and a bare issuer string", () => {
    const ask = parseAsk(
      {
        askId: "a",
        seller: "API.Example.COM",
        resource: "https://api.example.com/x",
        price: 1,
        currency: "USDC",
        cap: 10,
        period: "week",
        issuer: "stablecoin",
        as_of: NOW.toISOString(),
      },
      { now: NOW },
    );
    expect(ask.seller).toEqual({ host: "api.example.com", payee: null, name: "api.example.com" });
    expect(ask.resource).toEqual({ method: "GET", url: "https://api.example.com/x" });
    expect(ask.price.amount).toBe("1");
    expect(ask.grant.cap).toBe("10");
    expect(ask.period).toBe("week");
  });

  it("fails closed on malformed asks instead of guessing", () => {
    const cases: Array<[string, unknown]> = [
      ["not an object", "ask"],
      ["missing seller", { ...FLAT_ASK, seller: undefined }],
      ["bad URL", { ...FLAT_ASK, resource: { url: "not a url" } }],
      ["non-http URL", { ...FLAT_ASK, resource: { url: "javascript:alert(1)" } }],
      ["bad price", { ...FLAT_ASK, price: "two cents" }],
      ["zero price", { ...FLAT_ASK, price: "0" }],
      ["missing currency", { ...FLAT_ASK, currency: undefined }],
      ["bad period", { ...FLAT_ASK, period: "fortnight" }],
      ["bad cap", { ...FLAT_ASK, cap: "a lot" }],
      ["bad issuer", { ...FLAT_ASK, issuer: "visa-direct" }],
      ["bad expiresAt", { ...FLAT_ASK, expiresAt: "tomorrow" }],
    ];
    for (const [name, input] of cases) {
      expect(() => parseAsk(input, { now: NOW }), name).toThrow(AskError);
      const checked = validateAsk(input, { now: NOW });
      expect(checked.ok, name).toBe(false);
    }
  });

  it("turn an unreadable trust state into unknown instead of clear", () => {
    const ask = parseAsk(
      { ...FLAT_ASK, trust: { verifiedPayee: "yes", denyList: "safe" } },
      { now: NOW },
    );
    expect(ask.trust).toEqual({ verifiedPayee: null, denyList: "unknown" });
  });
});
