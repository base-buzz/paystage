import { describe, expect, it } from "vitest";
import {
  REFUND_PROMISE_KIND,
  issueRefundPromise,
  validateRefundPromise,
  verifyRefundPromise,
  type RefundPromiseBody,
} from "../src/index.js";

/**
 * The x402 refund convention (#1163) — offline fixtures only. Keys are generated in-process, the key
 * endpoint is a stub, and the clock is pinned. The point of these tests is that a promise is only
 * accepted when the signature, the schema, the obligations and the host/payee scope all agree, and
 * that "credit" cannot be issued without the proof-of-payer field.
 */

const HOST = "api.example.com";
const PAYEE = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";
const ASSET = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ISSUED = "2026-12-14T00:00:00.000Z";
const NOW = new Date("2026-12-14T12:00:00.000Z");

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

function base64Url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function keypair(kid = "seller-refund-v1") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, use: "sig", alg: "ES256" } };
}

function body(overrides: Partial<RefundPromiseBody> = {}): RefundPromiseBody {
  return {
    v: 1,
    kind: REFUND_PROMISE_KIND,
    promise_id: "example-api-refund-2026-12-14",
    issued_at: ISSUED,
    hosts: [HOST],
    payees: [PAYEE],
    networks: [NETWORK],
    assets: [ASSET],
    seller: { name: "Example API", contact: "https://example.com/refunds", url: "https://example.com" },
    terms: {
      basis: "non-delivery",
      window_days: 14,
      window_from: "payment",
      days_type: "calendar",
      remedy: { type: "refund", percent: 100 },
      network_fee: "seller",
      proof_required: ["tx_hash", "request_url", "description"],
    },
    obligations: {
      acknowledge_within_days: 3,
      resolve_within_days: 14,
      no_extra_payment: true,
      transfer_from_named_payee: true,
      honour_prior_terms: true,
      credit_is_unsecured: true,
      proof_limited_to_listed: true,
      refund_only_to_original_payer: true,
      single_use_claims: true,
    },
    ...overrides,
  };
}

function creditBody(overrides: Partial<RefundPromiseBody> = {}): RefundPromiseBody {
  const base = body(overrides);
  return {
    ...base,
    terms: {
      ...base.terms,
      remedy: { type: "credit", percent: 100, credit_expires_after_days: 90 },
      proof_required: ["tx_hash", "payer_signature", "request_url"],
    },
    ...overrides,
  };
}

describe("@paystage/receipt-verify — refund promise convention", () => {
  it("signs a refund promise and verifies it against the named host and payee, with a stable digest", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });

    const checked = await verifyRefundPromise(signed, {
      keys: [keys.jwk],
      now: NOW,
      expectedHost: HOST,
      expectedPayee: PAYEE,
      expectedNetwork: NETWORK,
      expectedAsset: ASSET,
    });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(checked.status).toBe("valid");
    expect(checked.key_source).toBe("supplied");
    expect(checked.payload.hosts).toEqual([HOST]);
    expect(checked.payload.payees).toEqual([PAYEE]);
    expect(checked.digest).toMatch(/^[0-9a-f]{64}$/);

    // The digest is over the canonical signed payload, so re-canonicalising the payload independently matches.
    const independent = new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(checked.payload))),
    );
    expect(checked.digest).toBe([...independent].map((b) => b.toString(16).padStart(2, "0")).join(""));
  });

  it("refuses a tampered payload without throwing", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const tampered = { ...signed, terms: { ...signed.terms, remedy: { type: "refund" as const, percent: 100 } }, hosts: ["evil.example"] };
    const checked = await verifyRefundPromise(tampered, { keys: [keys.jwk], now: NOW });
    expect(checked).toMatchObject({ ok: false, status: "tampered" });
  });

  it("carries the credit fields and requires payer_signature for a credit", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(creditBody(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    await expect(verifyRefundPromise(signed, { keys: [keys.jwk], now: NOW })).resolves.toMatchObject({
      ok: true,
      status: "valid",
    });

    // A credit promise signed without the payer signature proof is refused at validation.
    const withoutProof = creditBody();
    withoutProof.terms = { ...creditBody().terms, proof_required: ["tx_hash", "request_url"] };
    await expect(issueRefundPromise(withoutProof, { privateKey: keys.privateKey, kid: keys.jwk.kid as string })).rejects.toThrow(
      /payer_signature/,
    );
  });

  it("requires credit_expires_after_days for credit and refund_or_credit remedies", () => {
    const base = creditBody();
    const noExpiry = {
      ...base,
      terms: { ...base.terms, remedy: { type: "credit", percent: 100 } },
    };
    expect(validateRefundPromise(noExpiry)).toMatch(/credit_expires_after_days/);

    const either = {
      ...base,
      terms: { ...base.terms, remedy: { type: "refund_or_credit", percent: 100, credit_expires_after_days: 30 } },
    };
    expect(validateRefundPromise(either)).toBeNull();
  });

  it("requires every published obligation to be true and resolve >= acknowledge", () => {
    const falseObligation = body();
    falseObligation.obligations = { ...falseObligation.obligations, honour_prior_terms: false as never };
    expect(validateRefundPromise(falseObligation)).toMatch(/honour_prior_terms must be true/);

    const slow = body();
    slow.obligations = { ...slow.obligations, acknowledge_within_days: 10, resolve_within_days: 5 };
    expect(validateRefundPromise(slow)).toMatch(/resolve_within_days must be at least/);
  });

  it("refuses a promise outside its host, payee, asset, network or amount scope", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const options = { keys: [keys.jwk], now: NOW };
    await expect(verifyRefundPromise(signed, { ...options, expectedHost: "other.example" })).resolves.toMatchObject({
      ok: false,
      status: "scope-mismatch",
    });
    await expect(verifyRefundPromise(signed, { ...options, expectedPayee: "0x2222222222222222222222222222222222222222" })).resolves.toMatchObject({
      ok: false,
      status: "scope-mismatch",
    });
    await expect(verifyRefundPromise(signed, { ...options, expectedNetwork: "eip155:1" })).resolves.toMatchObject({
      ok: false,
      status: "scope-mismatch",
    });

    const capped = body({ max_amount_atomic: "1000000" });
    const withCap = await issueRefundPromise(capped, { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    await expect(verifyRefundPromise(withCap, { ...options, expectedAmountAtomic: "1000001" })).resolves.toMatchObject({
      ok: false,
      status: "scope-mismatch",
    });
    await expect(verifyRefundPromise(withCap, { ...options, expectedAmountAtomic: "1000000" })).resolves.toMatchObject({
      ok: true,
      status: "valid",
    });
  });

  it("matches path prefixes on whole segments, never as string prefixes", async () => {
    const keys = await keypair();
    const scoped = body({ paths: ["/api/x"] });
    const signed = await issueRefundPromise(scoped, { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const options = { keys: [keys.jwk], now: NOW };

    for (const path of ["/api/x", "/api/x/1", "/api/x?q=1"]) {
      await expect(verifyRefundPromise(signed, { ...options, expectedPath: path })).resolves.toMatchObject({
        ok: true,
        status: "valid",
      });
    }
    for (const path of ["/api/xy", "/api", "/other"]) {
      await expect(verifyRefundPromise(signed, { ...options, expectedPath: path })).resolves.toMatchObject({
        ok: false,
        status: "scope-mismatch",
      });
    }
    await expect(verifyRefundPromise(signed, { ...options, expectedPath: "api/x" })).resolves.toMatchObject({
      ok: false,
      status: "malformed",
    });

    const trailing = await issueRefundPromise(body({ paths: ["/api/x/"] }), {
      privateKey: keys.privateKey,
      kid: keys.jwk.kid as string,
    });
    await expect(verifyRefundPromise(trailing, { ...options, expectedPath: "/api/x/1" })).resolves.toMatchObject({
      ok: true,
      status: "valid",
    });
  });

  it("refuses dot segments and percent-encoded separators in paths instead of decoding them", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body({ paths: ["/api/x"] }), {
      privateKey: keys.privateKey,
      kid: keys.jwk.kid as string,
    });
    const options = { keys: [keys.jwk], now: NOW };

    // A checker that decodes or normalises before matching would let these escape /api/x.
    for (const path of [
      "/api/x/../y",
      "/api/x/%2e%2e/y",
      "/api/x%2F..%2Fy",
      "/api/x\\..\\y",
      "/api/%2e/x",
      "/api/%41/x",
      "/api//x",
    ]) {
      await expect(verifyRefundPromise(signed, { ...options, expectedPath: path })).resolves.toMatchObject({
        ok: false,
        status: "malformed",
      });
    }

    await expect(
      issueRefundPromise(body({ paths: ["/api/x/../y"] }), {
        privateKey: keys.privateKey,
        kid: keys.jwk.kid as string,
      }),
    ).rejects.toThrow(/literal paths/);
    await expect(
      issueRefundPromise(body({ paths: ["/api/x%2Fy"] }), {
        privateKey: keys.privateKey,
        kid: keys.jwk.kid as string,
      }),
    ).rejects.toThrow(/literal paths/);
    for (const path of ["/api/x%41", "/api//x"]) {
      await expect(
        issueRefundPromise(body({ paths: [path] }), {
          privateKey: keys.privateKey,
          kid: keys.jwk.kid as string,
        }),
      ).rejects.toThrow(/literal paths/);
    }
  });

  it("refuses window_from delivery in v1 because delivery has no signed clock", async () => {
    const keys = await keypair();
    await expect(
      issueRefundPromise(
        body({ terms: { ...body().terms, window_from: "delivery" as never } }),
        { privateKey: keys.privateKey, kid: keys.jwk.kid as string },
      ),
    ).rejects.toThrow(/payment, discovery/);
    expect(validateRefundPromise(body({ terms: { ...body().terms, window_from: "delivery" as never } }))).toMatch(
      /payment, discovery/,
    );
  });

  it("requires the schema's alg and key_id length on a signed envelope", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const { alg: _alg, ...noAlg } = signed;
    await expect(verifyRefundPromise(noAlg, { keys: [keys.jwk], now: NOW })).resolves.toMatchObject({
      ok: false,
      status: "malformed",
    });
    await expect(
      verifyRefundPromise({ ...signed, key_id: "k".repeat(129) }, { keys: [keys.jwk], now: NOW }),
    ).resolves.toMatchObject({ ok: false, status: "malformed" });
  });

  it("refuses an expired promise with a named status", async () => {
    const keys = await keypair();
    const expiring = body({ valid_until: "2026-12-14T06:00:00.000Z" });
    const signed = await issueRefundPromise(expiring, { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    await expect(verifyRefundPromise(signed, { keys: [keys.jwk], now: NOW })).resolves.toMatchObject({
      ok: false,
      status: "expired",
    });
  });

  it("selects the key by key_id and refuses an unknown kid instead of trying another key", async () => {
    const oldKey = await keypair("seller-refund-v1");
    const newKey = await keypair("seller-refund-v2");
    const signed = await issueRefundPromise(body(), { privateKey: oldKey.privateKey, kid: "seller-refund-v1" });
    const keys = [oldKey.jwk, newKey.jwk];

    await expect(verifyRefundPromise(signed, { keys, now: NOW })).resolves.toMatchObject({ ok: true, status: "valid" });
    await expect(
      verifyRefundPromise({ ...signed, key_id: "seller-refund-v9" }, { keys, now: NOW }),
    ).resolves.toMatchObject({ ok: false, status: "unverified" });
  });

  it("fetches the key set from the seller's own key URL and reports the key source", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ keys: [keys.jwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    const checked = await verifyRefundPromise(signed, {
      keyUrl: `https://${HOST}/.well-known/x402-refund-keys.json`,
      fetchImpl,
      now: NOW,
    });
    expect(checked).toMatchObject({ ok: true, status: "valid", key_source: "published" });
    expect(calls).toEqual([`https://${HOST}/.well-known/x402-refund-keys.json`]);
  });

  it("reports unverified when no key is supplied or the key endpoint fails", async () => {
    const keys = await keypair();
    const signed = await issueRefundPromise(body(), { privateKey: keys.privateKey, kid: keys.jwk.kid as string });
    await expect(verifyRefundPromise(signed, { now: NOW })).resolves.toMatchObject({ ok: false, status: "unverified" });
    const failed = (async () => new Response("nope", { status: 404 })) as typeof fetch;
    await expect(
      verifyRefundPromise(signed, { keyUrl: "https://api.example.com/.well-known/x402-refund-keys.json", fetchImpl: failed, now: NOW }),
    ).resolves.toMatchObject({ ok: false, status: "unverified" });
  });

  it("reports a validly signed but malformed body as malformed", async () => {
    const keys = await keypair();
    const bad = { ...body(), extra: "not allowed" };
    const payload = bad;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      new TextEncoder().encode(canonical(payload)),
    );
    const signedByKey = {
      ...bad,
      signed: true,
      alg: "ECDSA-P256-SHA256",
      key_id: keys.jwk.kid as string,
      signature: base64Url(signature as ArrayBuffer),
    };
    await expect(verifyRefundPromise(signedByKey, { keys: [keys.jwk], now: NOW })).resolves.toMatchObject({
      ok: false,
      status: "malformed",
    });
  });

  it("refuses an unsigned promise", async () => {
    await expect(verifyRefundPromise(body(), { now: NOW })).resolves.toMatchObject({ ok: false, status: "unsigned" });
  });
});
