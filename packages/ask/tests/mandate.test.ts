import { describe, expect, it } from "vitest";
import {
  issue as realIssue,
  verify as realVerify,
  type Mandate as RealMandate,
} from "@paystage/mandate";
import {
  issue,
  issueMandateForAsk,
  parseAsk,
  verifyMandate,
  verifyMandateForAsk,
  type AskInput,
  type JwkLike,
  type Mandate,
} from "../src/index.js";

const NOW = new Date("2026-12-14T08:52:11.000Z");
const PRINCIPAL = "Northwind Ltd";
const AGENT = "shopping-agent-7";
const PAYEE = "0x209693Bc6afc0C5328bA36FaF03C514EF312287C";

async function keypair(kid = "k-ask-test") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkLike;
  return {
    privateKey: pair.privateKey,
    jwk: { ...jwk, kid, use: "sig", alg: "ES256" } as JwkLike,
  };
}

function b64(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const ASK: AskInput = {
  askId: "ask_mandate",
  seller: { host: "api.example.com", payee: PAYEE, name: "Example API" },
  resource: { method: "GET", url: "https://api.example.com/v1/price/ETH" },
  price: { amount: "0.02", currency: "USDC", network: "eip155:8453" },
  grant: { cap: "5.00", period: "day", expiresAt: "2026-12-15T08:52:11.000Z" },
  issuer: { kind: "stablecoin", mandateEndpoint: "https://issuer.example/mandates" },
  presentedAt: NOW.toISOString(),
};

describe("@paystage/ask — approve issues a real mandate", () => {
  it("issues a signed mandate from the ask's promise and verifies it here and in @paystage/mandate", async () => {
    const keys = await keypair();
    const mandate = await issueMandateForAsk(ASK, {
      principal: PRINCIPAL,
      agent: AGENT,
      privateKey: keys.privateKey,
      kid: keys.jwk.kid,
      now: NOW,
      serial: "vch_ask_mandate_0123456789",
    });

    expect(mandate.v).toBe(1);
    expect(mandate.serial).toBe("vch_ask_mandate_0123456789");
    expect(mandate.principal).toBe(PRINCIPAL);
    expect(mandate.agent).toBe(AGENT);
    expect(mandate.scope).toEqual({
      per_payment: "0.02",
      window_amount: "5.00",
      window_seconds: 86_400,
      allowed_payees: [PAYEE.toLowerCase()],
    });
    expect(mandate.expires_at).toBe("2026-12-15T08:52:11.000Z");
    expect(mandate.signature.length).toBeGreaterThan(20);

    // The real @paystage/mandate verifier accepts what this package issues.
    const there = await realVerify(mandate as unknown as RealMandate, { keys: [keys.jwk], now: NOW });
    expect(there).toMatchObject({ ok: true });

    // And ask's own verifier accepts it, matching the ask's scope.
    const here = await verifyMandateForAsk(mandate, ASK, { keys: [keys.jwk], now: NOW });
    expect(here).toMatchObject({ ok: true });
  });

  it("verifies a mandate issued by @paystage/mandate — the two formats agree in both directions", async () => {
    const keys = await keypair();
    const ask = parseAsk(ASK, { now: NOW });
    const fromReal = await realIssue(
      {
        principal: PRINCIPAL,
        agent: AGENT,
        scope: {
          per_payment: ask.price.amount,
          window_amount: ask.grant.cap,
          window_seconds: 86_400,
          allowed_payees: [PAYEE.toLowerCase()],
        },
        issued_at: NOW,
        expires_at: ask.grant.expiresAt,
        serial: "vch_real_issued_0123456789",
      },
      { privateKey: keys.privateKey, kid: keys.jwk.kid, now: NOW },
    );
    const here = await verifyMandateForAsk(fromReal as unknown as Mandate, ASK, { keys: [keys.jwk], now: NOW });
    expect(here).toMatchObject({ ok: true });
  });

  it("signs with the same PKCS#8 base64 key notation the hosted receipt issuer uses", async () => {
    const keys = await keypair("k-pkcs8");
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    const pkcs8 = b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
    const jwk = { ...((await crypto.subtle.exportKey("jwk", pair.publicKey)) as JwkLike), kid: "k-pkcs8", alg: "ES256" };
    const mandate = await issueMandateForAsk(ASK, {
      principal: PRINCIPAL,
      agent: AGENT,
      signingKeyPkcs8B64: pkcs8,
      kid: "k-pkcs8",
      now: NOW,
    });
    expect(await verifyMandate(mandate, { keys: [jwk], now: NOW })).toMatchObject({ ok: true });
    expect(keys.jwk.kid).toBe("k-pkcs8");
  });

  it("refuses an agent that is its own principal", async () => {
    const keys = await keypair();
    await expect(
      issueMandateForAsk(ASK, {
        principal: AGENT,
        agent: AGENT,
        privateKey: keys.privateKey,
        kid: keys.jwk.kid,
        now: NOW,
      }),
    ).rejects.toThrow(/permission slip the agent wrote for itself/);
  });

  it("reports tampering and expiry as failures, never valid", async () => {
    const keys = await keypair();
    const mandate = await issueMandateForAsk(ASK, {
      principal: PRINCIPAL,
      agent: AGENT,
      privateKey: keys.privateKey,
      kid: keys.jwk.kid,
      now: NOW,
    });
    const tampered = { ...mandate, scope: { ...mandate.scope, window_amount: "500.00" } };
    expect(await verifyMandate(tampered, { keys: [keys.jwk], now: NOW })).toMatchObject({
      ok: false,
      status: "tampered",
    });
    const afterExpiry = new Date("2026-12-15T08:52:12.000Z");
    expect(await verifyMandate(mandate, { keys: [keys.jwk], now: afterExpiry })).toMatchObject({
      ok: false,
      status: "expired",
    });
  });

  it("refuses a mandate whose scope was widened past the ask", async () => {
    const keys = await keypair();
    const widened = await issue(
      {
        principal: PRINCIPAL,
        agent: AGENT,
        scope: { per_payment: "0.02", window_amount: "500.00", window_seconds: 86_400, allowed_payees: [PAYEE.toLowerCase()] },
        issued_at: NOW,
        expires_at: "2026-12-15T08:52:11.000Z",
      },
      { privateKey: keys.privateKey, kid: keys.jwk.kid, now: NOW },
    );
    expect(await verifyMandateForAsk(widened, ASK, { keys: [keys.jwk], now: NOW })).toMatchObject({
      ok: false,
      status: "scope-mismatch",
    });
  });
});
