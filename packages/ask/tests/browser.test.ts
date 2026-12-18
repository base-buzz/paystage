import { describe, expect, it, vi } from "vitest";
import { parseAsk, issueMandateForAsk, type AskInput, type JwkLike } from "../src/index.js";
import {
  ASK_CARD_TAG,
  normalizeBrowserAsk,
  renderAskInnerHtml,
  PaystageAskElement,
} from "../src/browser.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");
const PAYEE = "0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae";
const ASK: AskInput = {
  askId: "ask_browser",
  seller: { host: "api.paystage.xyz", payee: PAYEE, name: "PayStage Evaluate" },
  resource: { method: "GET", url: "https://api.paystage.xyz/v1/price/ETH" },
  price: { amount: "0.02", currency: "USDC", network: "eip155:8453" },
  grant: { cap: "5.00", period: "day", expiresAt: "2026-12-15T08:52:11.000Z" },
  issuer: { kind: "stablecoin", mandateEndpoint: "/api/mandate" },
  sellerRowUrl: "https://402board.com/api/board/seller/0x1b2272a2ca1792e8497a8d45fd3eb8665ae88fae",
  trust: { verifiedPayee: true, denyList: "clear", boardRow: "https://402board.com/seller/0x1b22" },
  presentedAt: NOW.toISOString(),
};

describe("@paystage/ask/browser — the standalone web component", () => {
  it("normalises the same ask as the main entry", () => {
    expect(normalizeBrowserAsk(ASK, { now: NOW })).toEqual(parseAsk(ASK, { now: NOW }));
    expect(ASK_CARD_TAG).toBe("paystage-ask");
  });

  it("shows the per-purchase price, the period cap, and the seller's board row", () => {
    const ask = normalizeBrowserAsk(ASK, { now: NOW });
    const html = renderAskInnerHtml(ask);
    expect(html).toContain("0.02 USDC");
    expect(html).toContain("Up to 5.00 USDC");
    expect(html).toContain("per 1 day");
    expect(html).toContain("Verified payee");
    expect(html).toContain("Not on the shipped deny list");
    expect(html).toContain("Seller's board row");
    expect(html).toContain("https://402board.com/seller/0x1b22");
    expect(html).toContain("Approve once");
    expect(html).toContain("Deny");
    expect(html).toContain("Approve for 1 day");
  });

  it("represents a card-network credential request with the same card and collects no card data", () => {
    const ask = normalizeBrowserAsk({ ...ASK, issuer: { kind: "card", label: "Visa Intelligent Commerce" } }, { now: NOW });
    const html = renderAskInnerHtml(ask);
    expect(html).toContain("Visa Intelligent Commerce");
    expect(html).toContain("Card-network credential request");
    expect(html).toContain("never collects, stores or transmits a card number");
    expect(html).not.toMatch(/<input|<textarea|<select|type=["']password|name=["'](card|cvv|pan|account)/i);
    expect(html).not.toMatch(/localStorage|sessionStorage|document\.cookie|google-analytics|gtag\(/i);
  });

  it("escapes every dynamic field", () => {
    const ask = normalizeBrowserAsk(
      {
        ...ASK,
        seller: { host: "evil.test", name: '<img src=x onerror="alert(1)">', payee: PAYEE },
        resource: { url: "https://evil.test/?q=<script>" },
        trust: { verifiedPayee: true, denyList: "clear", boardRow: "javascript:alert(1)" },
      },
      { now: NOW },
    );
    const html = renderAskInnerHtml(ask);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("never reports a failed or mismatched board row as clear", () => {
    const ask = normalizeBrowserAsk({ ...ASK, trust: undefined }, { now: NOW });
    expect(renderAskInnerHtml(ask, { rowStatus: "loading" })).toContain("Reading the seller's board row");
    const failed = renderAskInnerHtml(ask, { rowStatus: "unavailable", rowReason: "the board row answered 500" });
    expect(failed).toContain("Board row could not be read");
    expect(failed).not.toContain("Not on the shipped deny list");
    const mismatched = renderAskInnerHtml(ask, {
      rowStatus: "loaded",
      row: { host: "other.test", payee: PAYEE, verifiedPayee: true, denyList: "clear" },
    });
    expect(mismatched).toContain("Board row could not be read");
    expect(mismatched).not.toContain("Verified payee");
  });

  it("approves for a period only when the issuer endpoint returns a real mandate", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = { ...((await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkLike), kid: "k-browser", alg: "ES256" };
    const mandate = await issueMandateForAsk(ASK, {
      principal: "Northwind Ltd",
      agent: "agent-1",
      privateKey: pair.privateKey,
      kid: "k-browser",
      now: NOW,
    });

    // A tiny DOM shim: the component renders into a shadow root and listens on buttons.
    const proto = PaystageAskElement.prototype as unknown as Record<string, unknown>;
    const originalAttach = proto.attachShadow;
    const originalGetAttr = proto.getAttribute;
    const originalDispatch = proto.dispatchEvent;
    const shadow = { innerHTML: "", querySelectorAll: () => [] };
    const events: Array<{ type: string; detail: unknown }> = [];
    proto.attachShadow = () => shadow;
    proto.getAttribute = () => null;
    proto.dispatchEvent = (event: { type: string; detail: unknown }) => {
      events.push({ type: event.type, detail: event.detail });
      return true;
    };
    const originalFetch = globalThis.fetch;
    // The card checks the grant expiry against the wall clock; pin it to the fixture date so
    // this test does not start failing the day after the fixture grant expires.
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(NOW.getTime());
    try {
      const el = new PaystageAskElement();
      el.ask = { ...ASK, trust: { verifiedPayee: true, denyList: "clear" }, issuer: { kind: "stablecoin", mandateEndpoint: "/api/mandate" } };
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shadow.innerHTML).toContain("5.00 USDC");

      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        expect(url).toBe("/api/mandate");
        const body = JSON.parse(String(init?.body));
        expect(body.decision).toBe("approve-for-period");
        return new Response(JSON.stringify({ mandate }), { status: 200 });
      }) as typeof fetch;
      const result = await el.approveForPeriod();
      expect(result?.decision).toBe("approve-for-period");
      expect(result?.mandate?.serial).toBe(mandate.serial);
      expect(shadow.innerHTML).toContain("mandate vch_");
      expect(events.some((e) => e.type === "ask-decision")).toBe(true);

      // An endpoint that returns no mandate must not approve.
      globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
      const before = events.length;
      const failed = await el.approveForPeriod();
      expect(failed).toBeNull();
      expect(shadow.innerHTML).toContain("did not return a signed mandate");
      expect(events.length).toBe(before + 1);
      expect(events.at(-1)?.type).toBe("ask-error");
      expect(jwk.kid).toBe("k-browser");
    } finally {
      proto.attachShadow = originalAttach;
      proto.getAttribute = originalGetAttr;
      proto.dispatchEvent = originalDispatch;
      globalThis.fetch = originalFetch;
      nowSpy.mockRestore();
    }
  });
});
