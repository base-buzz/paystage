import { describe, expect, it } from "vitest";
import {
  AskError,
  issueMandateForAsk,
  parseAsk,
  resolveAsk,
  verifyMandateForAsk,
  type AskInput,
  type JwkLike,
} from "../src/index.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");
const PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";
const ASK: AskInput = {
  askId: "ask_resolve",
  seller: { host: "api.example.com", payee: PAYEE, name: "Example API" },
  resource: { method: "GET", url: "https://api.example.com/v1/price/ETH" },
  price: "0.02",
  currency: "USDC",
  cap: "5.00",
  period: "day",
  issuer: { kind: "stablecoin", mandateEndpoint: "https://issuer.example/mandates" },
  presentedAt: NOW.toISOString(),
};

async function keypair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkLike;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid: "k-resolve", alg: "ES256" } };
}

describe("@paystage/ask — headless outcomes", () => {
  it("resolves approve once locally when no endpoint is configured", async () => {
    const ask = { ...ASK, issuer: "stablecoin" };
    const result = await resolveAsk(ask, "approve", { now: NOW });
    expect(result).toMatchObject({ decision: "approve", askId: "ask_resolve" });
    expect(result.mandate).toBeUndefined();
  });

  it("resolves deny locally and carries the reason", async () => {
    const ask = { ...ASK, issuer: "stablecoin" };
    const result = await resolveAsk(ask, "deny", { now: NOW, reason: "seller not recognised" });
    expect(result).toMatchObject({ decision: "deny", askId: "ask_resolve", reason: "seller not recognised" });
  });

  it("posts approve and deny to the configured endpoint and fails closed on a bad status", async () => {
    const posted: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      posted.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const approved = await resolveAsk(ASK, "approve", { now: NOW, fetchImpl });
    expect(approved.decision).toBe("approve");
    expect(posted[0]?.url).toBe("https://issuer.example/mandates");
    expect(posted[0]?.body).toMatchObject({ askId: "ask_resolve", decision: "approve" });

    const denied = await resolveAsk(ASK, "deny", { now: NOW, fetchImpl, reason: "not now" });
    expect(denied.decision).toBe("deny");

    const failing = (async () => new Response(JSON.stringify({ error: "refused" }), { status: 403 })) as typeof fetch;
    await expect(resolveAsk(ASK, "approve", { now: NOW, fetchImpl: failing })).rejects.toThrow(/403.*refused/);
  });

  it("issues a real signed mandate locally for approve-for-period and verifies it", async () => {
    const keys = await keypair();
    const result = await resolveAsk({ ...ASK, issuer: "stablecoin" }, "approve-for-period", {
      now: NOW,
      principal: "Northwind Ltd",
      agent: "agent-1",
      privateKey: keys.privateKey,
      kid: "k-resolve",
      serial: "vch_local_issue_0123456789",
    });
    expect(result.decision).toBe("approve-for-period");
    expect(result.grant).toMatchObject({ cap: "5.00", period: "day" });
    expect(result.mandate).toBeDefined();
    const verified = await verifyMandateForAsk(result.mandate, ASK, { keys: [keys.jwk], now: NOW });
    expect(verified.ok).toBe(true);
  });

  it("obtains a real mandate from the issuer endpoint and requires one on period approval", async () => {
    const keys = await keypair();
    const ask = parseAsk(ASK, { now: NOW });
    const mandate = await issueMandateForAsk(ask, {
      principal: "Northwind Ltd",
      agent: "agent-1",
      privateKey: keys.privateKey,
      kid: "k-resolve",
      now: NOW,
    });
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(url).toBe("https://issuer.example/mandates");
      expect(body).toMatchObject({ askId: "ask_resolve", decision: "approve-for-period", grant: { cap: "5.00" } });
      return new Response(JSON.stringify({ mandate }), { status: 200 });
    }) as typeof fetch;

    const result = await resolveAsk(ASK, "approve-for-period", {
      now: NOW,
      fetchImpl,
      keys: [keys.jwk],
    });
    expect(result.decision).toBe("approve-for-period");
    expect(result.mandate?.serial).toBe(mandate.serial);

    const noMandate = (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch;
    await expect(resolveAsk(ASK, "approve-for-period", { now: NOW, fetchImpl: noMandate })).rejects.toThrow(
      /did not return a signed mandate/,
    );
    const wrongScope = (async () =>
      new Response(JSON.stringify({ mandate: { ...mandate, scope: { ...mandate.scope, window_amount: "999.00" } } }), {
        status: 200,
      })) as typeof fetch;
    await expect(
      resolveAsk(ASK, "approve-for-period", { now: NOW, fetchImpl: wrongScope, keys: [keys.jwk] }),
    ).rejects.toThrow(/failed verification/);
    await expect(resolveAsk(ASK, "bogus" as never, { now: NOW })).rejects.toThrow(AskError);
  });

  it("refuses a period approval with no issuer path, and an expired grant", async () => {
    const ask = { ...ASK, issuer: "stablecoin" };
    await expect(resolveAsk(ask, "approve-for-period", { now: NOW })).rejects.toThrow(/needs a signing key or a mandate endpoint/);
    await expect(
      resolveAsk({ ...ask, expiresAt: "2026-12-01T00:00:00.000Z" }, "approve-for-period", { now: NOW }),
    ).rejects.toThrow(/grant expired/);
  });
});
