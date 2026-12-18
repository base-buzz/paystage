import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AuthorizationHeader, TOKEN_TYPES, Token, WWWAuthenticateHeader, publicVerif } from "@cloudflare/privacypass-ts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The hosted route reaches the registry and Supabase helper, both server-only in Next; dissolve the guard as the
// other route tests do.
vi.mock("server-only", () => ({}));

import { GET as hostedGet } from "@/app/api/hosted/[slug]/route";
import { GET as issuerDirectoryGet } from "@/app/api/private-token/issuer-directory/route";
import { GET as cashuKeysGet } from "@/app/api/private-ecash/keys/route";
import { POST as cashuIssuePost } from "@/app/api/private-ecash/issue/route";
import { POST as privacyPassIssuePost } from "@/app/api/private-token/issue/route";
import { POST as mintPost } from "@/app/api/mint/route";
import { POST as mintInspectPost } from "@/app/api/mint/inspect/route";
import { ReceiptView } from "@/app/mint/[id]/ReceiptView";
import { buildHostedChallenge } from "@/lib/hosted-challenge";
import {
  HOSTED_NETWORK,
  parseHostedEndpointInput,
  parseHostedPaymentMode,
  type HostedEndpoint,
} from "@/lib/hosted-endpoints";
import { parseChallenge } from "@/lib/mint/challenge";
import { evaluateReceipt, type MintRequestRow } from "@/lib/mint/receipt";
import {
  CASHU_MINT_URL,
  blindCashuMessages,
  cashuAmountsFor,
  getCashuKeyset,
  getCashuKeysetId,
  issueCashuPromises,
  issueCashuToken,
  parseCashuToken,
  redeemCashuToken,
  serializeCashuToken,
} from "@/lib/private-rail/cashu";
import { buildPrivacyPassChallengeHeader, issuePrivacyPassToken, redeemPrivacyPassToken } from "@/lib/private-rail/privacy-pass";
import {
  getMemoryPrivateRailStoreForTests,
  getPrivateRailStore,
  resetPrivateRailStoreForTests,
} from "@/lib/private-rail/store";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const PRIVATE_SLUG = "mint-private1";
const EXACT_SLUG = "mint-exact1";

function privateEndpoint(overrides: Partial<HostedEndpoint> = {}): HostedEndpoint {
  return {
    slug: PRIVATE_SLUG,
    price_micro_usd: 3000,
    handler: "echo",
    pay_to: PAY_TO,
    network: HOSTED_NETWORK,
    created_at: "2026-12-15T00:00:00.000Z",
    payment_mode: "private",
    ...overrides,
  };
}

function exactEndpoint(overrides: Partial<HostedEndpoint> = {}): HostedEndpoint {
  return { ...privateEndpoint({ slug: EXACT_SLUG }), payment_mode: "exact", ...overrides };
}

function writeRegistry(): string {
  const dir = mkdtempSync(join(tmpdir(), "paystage-private-rail-"));
  const file = join(dir, "endpoints.json");
  writeFileSync(file, JSON.stringify({ endpoints: [privateEndpoint(), exactEndpoint()] }));
  return file;
}

const verifyDeposit = async () => ({ ok: true as const, transaction: "0xdeposit-abc123", payer: "0xpayer-9999" });

async function privacyPassTokenFor(endpoint: HostedEndpoint, store = getPrivateRailStore()) {
  const challenge = await buildHostedChallenge(endpoint, `https://mint402.xyz/api/hosted/${endpoint.slug}`);
  const parsed = WWWAuthenticateHeader.parse(challenge.wwwAuthenticate!)[0]!;
  const client = new publicVerif.Client(publicVerif.BlindRSAMode.PSSZero);
  const request = await client.createTokenRequest(parsed.challenge, parsed.tokenKey);
  const issued = await issuePrivacyPassToken({
    requestBytes: request.serialize(),
    store,
    verifyDeposit,
    endpointSlug: endpoint.slug,
    amountMicroUsd: endpoint.price_micro_usd,
  });
  expect(issued.ok).toBe(true);
  if (!issued.ok) throw new Error(issued.detail);
  const response = client.deserializeTokenResponse(issued.responseBytes);
  const token = await client.finalize(response);
  return { token, authorization: new AuthorizationHeader(token).toString(true) };
}

let previousEndpointsFile: string | undefined;

beforeEach(() => {
  previousEndpointsFile = process.env.HOSTED_ENDPOINTS_FILE;
  const endpointsFile = writeRegistry();
  const takedownsFile = join(tmpdir(), `paystage-private-rail-takedowns-${process.pid}-${Date.now()}.json`);
  writeFileSync(takedownsFile, JSON.stringify({ takedowns: [] }));
  vi.stubEnv("HOSTED_ENDPOINTS_FILE", endpointsFile);
  vi.stubEnv("MINT_TAKEDOWNS_FILE", takedownsFile);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
  resetPrivateRailStoreForTests();
});

afterEach(() => {
  vi.unstubAllEnvs();
  if (previousEndpointsFile === undefined) delete process.env.HOSTED_ENDPOINTS_FILE;
  else process.env.HOSTED_ENDPOINTS_FILE = previousEndpointsFile;
});

describe("the seller selects the private rail at mint", () => {
  it("defaults absent marks to exact and refuses an unknown mode", () => {
    expect(parseHostedPaymentMode(undefined)).toEqual({ ok: true, mode: "exact" });
    expect(parseHostedPaymentMode("exact")).toEqual({ ok: true, mode: "exact" });
    expect(parseHostedPaymentMode("private")).toEqual({ ok: true, mode: "private" });
    const bad = parseHostedPaymentMode("anonymous");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.detail).toContain('"exact" or "private"');

    const valid = parseHostedEndpointInput({
      slug: "seller-demo",
      price: "0.003",
      handler: "echo",
      payTo: PAY_TO,
      paymentMode: "private",
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) expect(valid.row.payment_mode).toBe("private");
    const refused = parseHostedEndpointInput({
      slug: "seller-demo",
      price: "0.003",
      handler: "echo",
      payTo: PAY_TO,
      paymentMode: "mystery",
    });
    expect(refused.ok).toBe(false);
  });

  it("refuses an unknown payment mode on the mint and inspect routes before any fetch", async () => {
    const minted = await mintPost(
      new Request("https://mint402.xyz/api/mint", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/data", paymentMode: "anonymous" }),
      }),
    );
    expect(minted.status).toBe(400);
    expect(((await minted.json()) as { reason: string }).reason).toBe("bad_payment_mode");

    const inspected = await mintInspectPost(
      new Request("https://mint402.xyz/api/mint/inspect", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://example.com/data", paymentMode: "anonymous" }),
      }),
    );
    expect(inspected.status).toBe(400);
    expect(((await inspected.json()) as { reason: string }).reason).toBe("bad_payment_mode");
  });

  it("the SQL migrations add payment_mode to existing tables, not only fresh creates", () => {
    for (const file of ["sql/hosted_endpoints.sql", "sql/mint_requests.sql"]) {
      const sql = readFileSync(join(process.cwd(), file), "utf8");
      expect(sql, `${file} must migrate an existing table`).toMatch(
        /alter table public\.\w+ add column if not exists payment_mode/,
      );
    }
  });

  it("the mint wizard offers both rails and sends paymentMode with inspect and mint", () => {
    const source = readFileSync(join(process.cwd(), "src/app/mint/MintWizard.tsx"), "utf8");
    expect(source).toContain('paymentMode === "private"');
    expect(source).toContain("Private rail");
    expect(source).toContain("Privacy Pass blind token or Cashu ecash");
    expect(source).toContain("seller still sees the caller");
    // Inspect and mint both send paymentMode; mint also carries the seller's pay_to when supplied.
    expect(source).toMatch(/\/api\/mint\/inspect[\s\S]{0,300}paymentMode/);
    expect(source).toMatch(/"\/api\/mint"[\s\S]{0,500}paymentMode/);
    expect(source).toMatch(/"\/api\/mint"[\s\S]{0,500}pay_to/);
  });

  it("the receipt prints the selected rail and the PrivateToken challenge", async () => {
    const endpoint = privateEndpoint();
    const challenge = await buildHostedChallenge(endpoint, `https://mint402.xyz/api/hosted/${endpoint.slug}`);
    expect(challenge.wwwAuthenticate).toContain("PrivateToken challenge=");
    expect(challenge.privateRails?.["privacy-pass"].scheme).toBe("PrivateToken");
    expect(challenge.privateRails?.cashu.keyset_id).toBe(getCashuKeysetId());

    const facts = parseChallenge(
      402,
      new Headers({ "payment-required": challenge.header, "www-authenticate": challenge.wwwAuthenticate! }),
      JSON.stringify({ ...challenge.paymentRequired, private_rails: challenge.privateRails }),
    );
    expect(facts.challenged).toBe(true);
    expect(facts.wwwAuthenticate).toContain("PrivateToken");

    const row: MintRequestRow = {
      id: "3f2a9c1b-0000-4000-8000-000000000000",
      created_at: "2026-12-15T00:00:00.000Z",
      source_url: "https://example.com/data",
      final_url: "https://example.com/data",
      status_code: 200,
      content_type: "application/json",
      title: "Example data",
      bytes: 120,
      endpoint_slug: endpoint.slug,
      endpoint_url: `https://mint402.xyz/api/hosted/${endpoint.slug}`,
      listing_url: `https://mint402.xyz/operators#endpoint-${endpoint.slug}`,
      price_micro_usd: endpoint.price_micro_usd,
      price_basis: "test basis",
      data_kind: "current",
      payment_mode: "private",
      pay_to: PAY_TO,
      network: HOSTED_NETWORK,
      first_challenge_status: 402,
      first_challenge_header: challenge.header,
      first_challenge_at: "2026-12-15T00:00:01.000Z",
    };
    const outcome = await evaluateReceipt(row, {
      fetch: (async () =>
        new Response(JSON.stringify({ ...challenge.paymentRequired, private_rails: challenge.privateRails }), {
          status: 402,
          headers: {
            "content-type": "application/json",
            "payment-required": challenge.header,
            "www-authenticate": challenge.wwwAuthenticate!,
          },
        })) as typeof fetch,
    });
    expect(outcome.ok).toBe(true);
    const markup = renderToStaticMarkup(createElement(ReceiptView, { row, outcome }));
    expect(markup).toContain("Payment rail");
    expect(markup).toContain("Privacy Pass blind token or Cashu ecash");
    expect(markup).toContain("PrivateToken");
    expect(markup).toContain("nullifier");
  });
});

describe("Privacy Pass blind token rail", () => {
  it("advertises RFC 9577 PrivateToken, issues against a deposit, serves once and refuses a replay", async () => {
    const url = `https://mint402.xyz/api/hosted/${PRIVATE_SLUG}`;
    const unpaid = await hostedGet(new Request(url), { params: Promise.resolve({ slug: PRIVATE_SLUG }) });
    expect(unpaid.status).toBe(402);
    expect(unpaid.headers.get("www-authenticate")).toContain("PrivateToken");
    expect(unpaid.headers.get("x-private-rails")).toBe("privacy-pass,cashu");
    const unpaidBody = (await unpaid.json()) as {
      private_rails?: { "privacy-pass": { issuance_url: string; token_key: string }; cashu: { keyset_id: string } };
      payment_mode: string;
    };
    expect(unpaidBody.payment_mode).toBe("private");
    expect(unpaidBody.private_rails?.["privacy-pass"].issuance_url).toContain("slug=mint-private1");

    const store = getMemoryPrivateRailStoreForTests();
    const { authorization } = await privacyPassTokenFor(privateEndpoint(), store);

    const paid = await hostedGet(
      new Request(url, { headers: { authorization } }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(paid.status).toBe(200);
    expect(paid.headers.get("x-payment-rail")).toBe("privacy-pass");
    expect(paid.headers.get("x-payment-transaction")).toBeNull();
    const served = (await paid.json()) as {
      schema_id: string;
      hosted_by: string;
      data: { object: { request: { method: string } } | null };
    };
    expect(served.schema_id).toBe("mint402.envelope.v1");
    expect(served.hosted_by).toBe("hosted by 402board");
    expect(served.data.object?.request.method).toBe("GET");

    const replay = await hostedGet(
      new Request(url, { headers: { authorization } }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(replay.status).toBe(402);
    const replayBody = (await replay.json()) as { error: string; reason: string };
    expect(replayBody.error).toBe("private_token_refused");
    expect(replayBody.reason).toBe("token_already_spent");

    const spends = await store.listSpends();
    const deposits = await store.listDeposits();
    expect(spends).toHaveLength(1);
    expect(deposits).toHaveLength(1);
    expect(Object.keys(spends[0]!).sort()).toEqual(["endpoint_slug", "nullifier", "rail", "redeemed_at"]);
    expect(Object.keys(deposits[0]!).sort()).toEqual([
      "amount_micro_usd",
      "deposit_id",
      "endpoint_slug",
      "issued_at",
      "payer",
      "rail",
      "transaction",
    ]);
    // Structural separation: the spend row has no tx/payer/deposit id, and the deposit row has no nullifier/token.
    const spendJson = JSON.stringify(spends[0]);
    const depositJson = JSON.stringify(deposits[0]);
    expect(spendJson).not.toContain("0xdeposit-abc123");
    expect(spendJson).not.toContain("0xpayer-9999");
    expect(depositJson).not.toContain(spends[0]!.nullifier);
    expect(depositJson.toLowerCase()).not.toContain("token");
  });

  it("refuses a forged token, a token for another challenge and a token from another issuer", async () => {
    const endpoint = privateEndpoint();
    const { token, authorization } = await privacyPassTokenFor(endpoint);
    expect(token).toBeTruthy();

    // Flip the authenticator: invalid signature.
    const raw = new Uint8Array(token.serialize());
    raw[raw.length - 1] = raw[raw.length - 1]! ^ 0xff;
    const forged = Token.deserialize(TOKEN_TYPES.BLIND_RSA, raw);
    const forgedHeader = new AuthorizationHeader(forged).toString(true);
    const refused = await redeemPrivacyPassToken(forgedHeader, {
      store: getPrivateRailStore(),
      endpointSlug: endpoint.slug,
      priceMicroUsd: endpoint.price_micro_usd,
    });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("invalid_token");

    // A token issued for another origin's challenge has a different challenge digest.
    const wrongChallenge = new publicVerif.Origin(publicVerif.BlindRSAMode.PSSZero, ["other.example"])
      .createTokenChallenge("mint402.xyz", new Uint8Array(0));
    const parsed = WWWAuthenticateHeader.parse((await buildPrivacyPassChallengeHeader()).header)[0]!;
    const client = new publicVerif.Client(publicVerif.BlindRSAMode.PSSZero);
    const request = await client.createTokenRequest(wrongChallenge, parsed.tokenKey);
    const wrongIssued = await issuePrivacyPassToken({
      requestBytes: request.serialize(),
      store: getPrivateRailStore(),
      verifyDeposit,
      endpointSlug: endpoint.slug,
      amountMicroUsd: endpoint.price_micro_usd,
    });
    expect(wrongIssued.ok).toBe(true);
    if (!wrongIssued.ok) return;
    const wrongToken = await client.finalize(client.deserializeTokenResponse(wrongIssued.responseBytes));
    const wrongResult = await redeemPrivacyPassToken(new AuthorizationHeader(wrongToken).toString(true), {
      store: getPrivateRailStore(),
      endpointSlug: endpoint.slug,
      priceMicroUsd: endpoint.price_micro_usd,
    });
    expect(wrongResult.ok).toBe(false);
    if (!wrongResult.ok) expect(wrongResult.detail).toContain("different challenge");

    // A token from another key (generate a fresh issuer) is refused too.
    const otherKeys = await publicVerif.Issuer.generateKey(publicVerif.BlindRSAMode.PSSZero, {
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    });
    const otherIssuer = new publicVerif.Issuer(
      publicVerif.BlindRSAMode.PSSZero,
      "mint402.xyz",
      otherKeys.privateKey,
      otherKeys.publicKey,
    );
    const otherPub = await publicVerif.getPublicKeyBytes(otherKeys.publicKey);
    const otherClient = new publicVerif.Client(publicVerif.BlindRSAMode.PSSZero);
    const otherReq = await otherClient.createTokenRequest(parsed.challenge, otherPub);
    const otherRes = await otherIssuer.issue(publicVerif.TokenRequest.deserialize(TOKEN_TYPES.BLIND_RSA, otherReq.serialize()));
    const otherToken = await otherClient.finalize(otherClient.deserializeTokenResponse(otherRes.serialize()));
    const otherResult = await redeemPrivacyPassToken(new AuthorizationHeader(otherToken).toString(true), {
      store: getPrivateRailStore(),
      endpointSlug: endpoint.slug,
      priceMicroUsd: endpoint.price_micro_usd,
    });
    expect(otherResult.ok).toBe(false);
    if (!otherResult.ok) expect(otherResult.detail).toContain("different issuer key");
    expect(authorization).toContain("PrivateToken token=");
  });

  it("refuses a token issued for another endpoint or price", async () => {
    const endpoint = privateEndpoint();
    const store = getPrivateRailStore();
    const { authorization } = await privacyPassTokenFor(endpoint, store);

    const otherSlug = await redeemPrivacyPassToken(authorization, {
      store,
      endpointSlug: "mint-other-endpoint",
      priceMicroUsd: endpoint.price_micro_usd,
    });
    expect(otherSlug.ok).toBe(false);
    if (!otherSlug.ok) {
      expect(otherSlug.reason).toBe("invalid_token");
      expect(otherSlug.detail).toContain("different challenge");
    }

    const otherPrice = await redeemPrivacyPassToken(authorization, {
      store,
      endpointSlug: endpoint.slug,
      priceMicroUsd: endpoint.price_micro_usd + 1,
    });
    expect(otherPrice.ok).toBe(false);
    if (!otherPrice.ok) {
      expect(otherPrice.reason).toBe("invalid_token");
      expect(otherPrice.detail).toContain("different challenge");
    }
    expect(await store.listSpends()).toHaveLength(0);
  });

  it("publishes the issuer directory at the well-known handler shape", async () => {
    const response = await issuerDirectoryGet();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/private-token-issuer-directory");
    const body = (await response.json()) as {
      "issuer-request-uri": string;
      "token-keys": { "token-type": number; "token-key": string }[];
    };
    expect(body["issuer-request-uri"]).toBe("/api/private-token/issue");
    expect(body["token-keys"][0]!["token-type"]).toBe(TOKEN_TYPES.BLIND_RSA.value);
    const { tokenKey } = await buildPrivacyPassChallengeHeader();
    expect(body["token-keys"][0]!["token-key"]).toBe(tokenKey);
  });
});

describe("Cashu ecash rail", () => {
  it("issues proofs against a deposit, serves once, refuses replay and keeps the logs separate", async () => {
    const url = `https://mint402.xyz/api/hosted/${PRIVATE_SLUG}`;
    const store = getMemoryPrivateRailStoreForTests();
    const issued = await issueCashuToken({
      amountMicroUsd: privateEndpoint().price_micro_usd,
      store,
      verifyDeposit,
      endpointSlug: PRIVATE_SLUG,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.token.startsWith("cashuA")).toBe(true);
    const parsed = parseCashuToken(issued.token);
    expect(parsed.ok).toBe(true);
    expect(issued.proofs.reduce((sum, proof) => sum + proof.amount, 0)).toBe(3000);
    expect(issued.proofs.every((proof) => proof.id === getCashuKeysetId())).toBe(true);
    expect(CASHU_MINT_URL).toBe("https://mint402.xyz");

    const paid = await hostedGet(
      new Request(url, { headers: { "x-cashu": issued.token } }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(paid.status).toBe(200);
    expect(paid.headers.get("x-payment-rail")).toBe("cashu");
    const body = (await paid.json()) as { hosted_by: string };
    expect(body.hosted_by).toBe("hosted by 402board");

    const replay = await hostedGet(
      new Request(url, { headers: { "x-cashu": issued.token } }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(replay.status).toBe(402);
    const replayBody = (await replay.json()) as { error: string; reason: string };
    expect(replayBody.error).toBe("private_token_refused");
    expect(replayBody.reason).toBe("token_already_spent");

    const spends = await store.listSpends();
    const deposits = await store.listDeposits();
    expect(spends).toHaveLength(issued.proofs.length);
    expect(deposits).toHaveLength(1);
    expect(spends.every((row) => row.rail === "cashu")).toBe(true);
    expect(JSON.stringify(spends)).not.toContain("0xdeposit-abc123");
    expect(JSON.stringify(deposits)).not.toContain(spends[0]!.nullifier);
    expect(JSON.stringify(deposits)).not.toContain("secret");
    expect(JSON.stringify(deposits)).not.toContain("proof");
  });

  it("refuses an insufficient amount, a tampered proof and a foreign keyset", async () => {
    const store = getPrivateRailStore();
    const cheap = await issueCashuToken({ amountMicroUsd: 1, store, verifyDeposit, endpointSlug: PRIVATE_SLUG });
    expect(cheap.ok).toBe(true);
    if (!cheap.ok) return;
    const insufficient = await hostedGet(
      new Request(`https://mint402.xyz/api/hosted/${PRIVATE_SLUG}`, { headers: { "x-cashu": cheap.token } }),
      { params: Promise.resolve({ slug: PRIVATE_SLUG }) },
    );
    expect(insufficient.status).toBe(402);
    const insufficientBody = (await insufficient.json()) as { reason: string; detail: string };
    expect(insufficientBody.reason).toBe("insufficient_amount");
    expect(insufficientBody.detail).toContain("costs 3000");

    const valid = await issueCashuToken({
      amountMicroUsd: 3000,
      store: getPrivateRailStore(),
      verifyDeposit,
      endpointSlug: PRIVATE_SLUG,
    });
    expect(valid.ok).toBe(true);
    if (!valid.ok) return;
    const payload = JSON.parse(Buffer.from(valid.token.slice(6), "base64url").toString("utf8")) as {
      token: { mint: string; proofs: { amount: number; id: string; secret: string; C: string }[] }[];
    };
    const flipped = payload.token[0]!.proofs[0]!.C.startsWith("02")
      ? `03${payload.token[0]!.proofs[0]!.C.slice(2)}`
      : `02${payload.token[0]!.proofs[0]!.C.slice(2)}`;
    payload.token[0]!.proofs[0]!.C = flipped;
    const tampered = `cashuA${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
    const tamperedResult = await redeemCashuToken(tampered, {
      store: getPrivateRailStore(),
      endpointSlug: PRIVATE_SLUG,
      priceMicroUsd: 3000,
    });
    expect(tamperedResult.ok).toBe(false);
    if (!tamperedResult.ok) expect(tamperedResult.reason).toBe("invalid_token");

    const parsed = parseCashuToken(valid.token);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const foreign = serializeCashuToken(parsed.proofs.map((proof) => ({ ...proof, id: "00ffffffffffff00" })));
    const foreignResult = await redeemCashuToken(foreign, {
      store: getPrivateRailStore(),
      endpointSlug: PRIVATE_SLUG,
      priceMicroUsd: 3000,
    });
    expect(foreignResult.ok).toBe(false);
    if (!foreignResult.ok) expect(foreignResult.reason).toBe("invalid_token");

    const keyset = getCashuKeyset();
    expect(keyset.unit).toBe("usd");
    expect(cashuAmountsFor(3000)).toEqual([8, 16, 32, 128, 256, 512, 2048]);
  });

  it("refuses outputs that do not sum to the deposit amount", async () => {
    const store = getPrivateRailStore();
    const under = blindCashuMessages(cashuAmountsFor(1));
    const over = blindCashuMessages(cashuAmountsFor(6000));
    const tooMuch = await issueCashuPromises({
      outputs: over.map((state) => state.message),
      store,
      verifyDeposit,
      endpointSlug: PRIVATE_SLUG,
      amountMicroUsd: 1,
    });
    expect(tooMuch.ok).toBe(false);
    if (!tooMuch.ok) {
      expect(tooMuch.reason).toBe("invalid_outputs");
      expect(tooMuch.detail).toContain("deposit paid 1 micro-USD");
    }
    const tooLittle = await issueCashuPromises({
      outputs: under.map((state) => state.message),
      store,
      verifyDeposit,
      endpointSlug: PRIVATE_SLUG,
      amountMicroUsd: 3000,
    });
    expect(tooLittle.ok).toBe(false);
    if (!tooLittle.ok) expect(tooLittle.reason).toBe("invalid_outputs");
    expect(await store.listDeposits()).toHaveLength(0);
  });

  it("publishes the Cashu keyset in NUT-01 shape", async () => {
    const response = await cashuKeysGet();
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      keysets: { id: string; unit: string; active: boolean; keys: Record<string, string> }[];
    };
    expect(body.keysets[0]!.id).toBe(getCashuKeysetId());
    expect(body.keysets[0]!.unit).toBe("usd");
    expect(body.keysets[0]!.keys["1"]).toMatch(/^0[23][0-9a-f]{64}$/);
  });
});

describe("issuance routes answer an unpaid request with the x402 challenge", () => {
  it("Privacy Pass issuance: 402 with PAYMENT-REQUIRED, and 409 on an exact-only slug", async () => {
    const unpaid = await privacyPassIssuePost(
      new Request(`https://mint402.xyz/api/private-token/issue?slug=${PRIVATE_SLUG}`, { method: "POST" }),
    );
    expect(unpaid.status).toBe(402);
    expect(unpaid.headers.get("payment-required")).toBeTruthy();
    const body = (await unpaid.json()) as {
      error: string;
      private_rail: string;
      token_request_content_type: string;
      issuer_directory: string;
      accepts: unknown[];
    };
    expect(body.error).toBe("payment_required");
    expect(body.private_rail).toBe("privacy-pass");
    expect(body.token_request_content_type).toBe("application/private-token-request");
    expect(body.issuer_directory).toContain("/.well-known/private-token-issuer-directory");
    expect(body.accepts.length).toBeGreaterThan(0);

    const exact = await privacyPassIssuePost(
      new Request(`https://mint402.xyz/api/private-token/issue?slug=${EXACT_SLUG}`, { method: "POST" }),
    );
    expect(exact.status).toBe(409);
    expect(((await exact.json()) as { error: string }).error).toBe("private_rail_not_enabled");
  });

  it("Cashu issuance: 402 with the keyset id, and 409 on an exact-only slug", async () => {
    const unpaid = await cashuIssuePost(
      new Request(`https://mint402.xyz/api/private-ecash/issue?slug=${PRIVATE_SLUG}`, { method: "POST" }),
    );
    expect(unpaid.status).toBe(402);
    expect(unpaid.headers.get("payment-required")).toBeTruthy();
    const body = (await unpaid.json()) as { error: string; private_rail: string; keyset_id: string; unit: string };
    expect(body.error).toBe("payment_required");
    expect(body.private_rail).toBe("cashu");
    expect(body.keyset_id).toBe(getCashuKeysetId());
    expect(body.unit).toBe("usd");

    const exact = await cashuIssuePost(
      new Request(`https://mint402.xyz/api/private-ecash/issue?slug=${EXACT_SLUG}`, { method: "POST" }),
    );
    expect(exact.status).toBe(409);
    expect(((await exact.json()) as { error: string }).error).toBe("private_rail_not_enabled");
  });
});

describe("exact-only endpoints do not advertise or accept the private rail", () => {
  it("answers the plain x402 402 and refuses a private credential", async () => {
    const store = getMemoryPrivateRailStoreForTests();
    const installed = await issueCashuToken({ amountMicroUsd: 3000, store, verifyDeposit, endpointSlug: EXACT_SLUG });
    expect(installed.ok).toBe(true);
    if (!installed.ok) return;

    const unpaid = await hostedGet(
      new Request(`https://mint402.xyz/api/hosted/${EXACT_SLUG}`),
      { params: Promise.resolve({ slug: EXACT_SLUG }) },
    );
    expect(unpaid.status).toBe(402);
    expect(unpaid.headers.get("www-authenticate")).toBeNull();
    expect(unpaid.headers.get("x-private-rails")).toBeNull();
    const body = (await unpaid.json()) as { private_rails?: unknown };
    expect(body.private_rails).toBeUndefined();

    const privateAttempt = await hostedGet(
      new Request(`https://mint402.xyz/api/hosted/${EXACT_SLUG}`, { headers: { "x-cashu": installed.token } }),
      { params: Promise.resolve({ slug: EXACT_SLUG }) },
    );
    expect(privateAttempt.status).toBe(402);
    expect(store.spends).toHaveLength(0);
  });
});

describe("the public privacy page and the advocacy note state the exact property", () => {
  it("states what is unlinked, what the seller still sees, and which rail gives what", () => {
    const page = readFileSync(join(process.cwd(), "src/app/privacy/page.tsx"), "utf8").toLowerCase();
    for (const needle of [
      "private payment rail for x402 sellers",
      "privacy pass",
      "cashu",
      "deposit",
      "not</strong> anonymity",
      "ip address",
      "timestamp",
      "call content",
      "replayed token",
      "residual",
      "which rail gives what",
      "usdc <code>exact</code>",
      "timing correlation",
      "traffic analysis",
      "oracle",
      "private_rail_deposits",
      "private_rail_spends",
    ]) {
      expect(page, `privacy page should mention ${needle}`).toContain(needle);
    }
    const note = readFileSync(
      join(process.cwd(), "../../docs/positions/privacy-for-x402-sellers.md"),
      "utf8",
    );
    for (const needle of [
      "Privacy Pass",
      "Cashu",
      "RFC 9474",
      "RFC 9576",
      "RFC 9577",
      "RFC 9578",
      "x402 v2",
      "exact",
      "upto",
      "batch-settlement",
      "auth-capture",
      "gap",
      "unlinkability",
      "not anonymity",
      "timing correlation",
      "not claimed",
    ]) {
      expect(note, `position note should mention ${needle}`).toContain(needle);
    }
  });
});
