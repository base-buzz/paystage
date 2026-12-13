import { afterEach, describe, expect, it, vi } from "vitest";
import {
  issueLifecycle,
  receiptDigest,
  verifyChain,
  verifySettlement,
  type ReceiptLike,
} from "../src/index.js";

/**
 * #1051 — the issuer attested, the chain may confirm.
 *
 * Offline: keys are generated in-process and the chain reader is a function, so every case runs
 * without an RPC. The cases the row names are the ones here: the default is issuer/unchecked with
 * no network call, a reader that agrees confirms, a reader that disagrees names the field, and a
 * reader that fails is `unverified` — never `valid`.
 */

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

async function keypair(kid = "k-chain-check") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { privateKey: pair.privateKey, jwk: { ...jwk, kid, use: "sig", alg: "ES256" } };
}

const PAYMENT = {
  scheme: "exact",
  network: "eip155:8453",
  asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
  amount: "1000000",
  payee: "0x1b2272A2Ca1792e8497A8d45Fd3eb8665AE88fAE",
};

const ISSUED = "2026-11-20T12:00:00.000Z";
const AFTER = "2026-11-20T12:10:00.000Z";
const TX = `0x${"ab".repeat(32)}`;

function payload(overrides: Partial<ReceiptLike> = {}): ReceiptLike {
  return {
    v: 1,
    issuer: "paystage",
    issued_at: ISSUED,
    payment: PAYMENT,
    service: { name: "@paystage/hosted", version: "test" },
    verdict: { decision: "pay", reasons: [], summary: "Decision: pay." },
    request_sha256: "a".repeat(64),
    policy_sha256: "b".repeat(64),
    ...overrides,
  };
}

async function signedReceipt(
  privateKey: CryptoKey,
  kid: string,
  overrides: Partial<ReceiptLike> = {},
): Promise<ReceiptLike> {
  const body = payload(overrides);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    privateKey,
    new TextEncoder().encode(canonical(body)),
  );
  return { ...body, signed: true, alg: "ECDSA-P256-SHA256", key_id: kid, signature: base64Url(signature) };
}

async function fixture() {
  const keys = await keypair();
  const receipt = await signedReceipt(keys.privateKey, keys.jwk.kid as string);
  const options = { privateKey: keys.privateKey, kid: keys.jwk.kid as string };
  const captured = await issueLifecycle(
    receipt,
    { state: "captured", amount: "400000", tx: TX, at: AFTER },
    options,
  );
  return { keys, receipt, captured, options };
}

/** What a well-behaved reader returns for the fixture: amount, asset and payee all agree. */
const AGREES = { amount: "400000", asset: PAYMENT.asset, payee: PAYMENT.payee };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("#1051 settlement: issuer attestation by default", () => {
  it("reports attestation issuer and settlement unchecked with no reader", async () => {
    const { keys, receipt, captured } = await fixture();

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk });

    expect(result).toEqual({
      ok: true,
      attestation: "issuer",
      settlement: "unchecked",
      transaction: TX,
    });
  });

  it("makes no network call and leaves verifyChain byte-for-byte unchanged", async () => {
    const { keys, receipt, captured } = await fixture();
    const fetchSpy = vi.fn(() => {
      throw new Error("the default path must not touch the network");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk });
    expect(result.settlement).toBe("unchecked");
    expect(fetchSpy).not.toHaveBeenCalled();

    // The pre-existing offline chain output is untouched: no settlement fields were bolted on.
    await expect(verifyChain(receipt, [captured], { jwk: keys.jwk })).resolves.toEqual({
      ok: true,
      captured: "1000000",
      authorised: "1000000",
      settled: "400000",
      refunded: "0",
      remaining: "400000",
      state: "captured",
      report: "authorised 1000000, settled 400000",
    });
  });
});

describe("#1051 settlement: opt-in chain check", () => {
  it("confirms when the chain agrees on amount, asset and payee", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = vi.fn(async (transaction: string) => {
      expect(transaction).toBe(TX);
      return AGREES;
    });

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({
      ok: true,
      attestation: "issuer",
      settlement: "confirmed",
      transaction: TX,
      onChain: AGREES,
    });
    expect(chain).toHaveBeenCalledOnce();
  });

  it("fails with the field named when the chain pays a different payee", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = async () => ({
      ...AGREES,
      payee: "0x000000000000000000000000000000000000dEaD",
    });

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({
      ok: false,
      attestation: "issuer",
      settlement: "mismatch",
      mismatched: ["payee"],
    });
    expect(result.reason).toContain("payee");
  });

  it("fails with the field named when the chain moves a different asset", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = async () => ({ ...AGREES, asset: "0x000000000000000000000000000000000000bEEF" });

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({ ok: false, settlement: "mismatch", mismatched: ["asset"] });
    expect(result.reason).toContain("asset");
  });

  it("fails with the field named when the on-chain amount differs from the statement", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = async () => ({ ...AGREES, amount: "400001" });

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({
      ok: false,
      attestation: "issuer",
      settlement: "mismatch",
      mismatched: ["amount"],
      onChain: { ...AGREES, amount: "400001" },
    });
    expect(result.reason).toContain("amount");
  });

  it("reports unverified, never valid, when the RPC is unreachable", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:8545");
    };

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({
      ok: false,
      attestation: "issuer",
      settlement: "unverified",
    });
    expect(result.settlement).not.toBe("confirmed");
    expect(result.reason).toContain("ECONNREFUSED");
  });

  it("reports unverified when the reader returns no usable payment", async () => {
    const { keys, receipt, captured } = await fixture();
    const chain = async () =>
      ({ amount: "400000" }) as unknown as { amount: string; asset: string; payee: string };

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({ ok: false, settlement: "unverified" });
  });

  it("reports unverified when a check was asked for but the statement names no transaction", async () => {
    const { keys, receipt, options } = await fixture();
    const captured = await issueLifecycle(receipt, { state: "captured", amount: "400000", at: AFTER }, options);
    const chain = vi.fn(async () => AGREES);

    const result = await verifySettlement(receipt, captured, { jwk: keys.jwk, chain });

    expect(result).toMatchObject({ ok: false, attestation: "issuer", settlement: "unverified" });
    expect(result.reason).toContain("no transaction");
    expect(chain).not.toHaveBeenCalled();
  });
});

describe("#1051 settlement: the statement itself must verify", () => {
  it("does not attest when the captured statement was altered after signing", async () => {
    const { keys, receipt, captured } = await fixture();
    const tampered = { ...captured, amount: "1" };

    const result = await verifySettlement(receipt, tampered, { jwk: keys.jwk });

    expect(result).toMatchObject({ ok: false, attestation: "none", settlement: "unverified" });
  });

  it("does not attest a captured statement that points at a different receipt", async () => {
    const { keys, captured } = await fixture();
    // A different, validly signed receipt: only the digest the statement points at is wrong here.
    const reSigned = await signedReceipt(keys.privateKey, keys.jwk.kid as string, {
      request_sha256: "c".repeat(64),
    });

    const result = await verifySettlement(reSigned, captured, { jwk: keys.jwk });

    expect(result).toMatchObject({ ok: false, attestation: "issuer", settlement: "unverified" });
    expect(result.reason).toContain("points at receipt");
    expect(await receiptDigest(reSigned)).not.toBe(captured.receipt);
  });
});
