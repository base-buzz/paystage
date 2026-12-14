import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import { seal } from "@paystage/siwe/session";
import {
  SIWE_NONCE_COOKIE,
  SIWE_SECRET_ENV,
  handleSiweNonce,
  handleSiweVerify,
  resetSpentNonces,
} from "../src/lib/siwe-handlers.ts";
import { WALLET_SESSION_COOKIE, sessionFromCookieValue, walletSession, walletSessionFromCookieValue } from "../src/lib/auth.ts";
import { listPasses } from "../src/lib/passes.ts";

/**
 * Wallet sign-in (#1091), end to end without a browser.
 *
 * The signature is real: a viem account signs the exact SIWE message the shared client builds, and the server recovers
 * the address from it. What is faked is the chain (none is read) and the pass store (one boolean, one RPC shape).
 *
 * The three failure modes the row names are pinned here: a replayed nonce, a message signed for the wrong domain, and an
 * invalid signature. Each is refused with its own named reason.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
  [SIWE_SECRET_ENV]: "vouchguard-siwe-secret-for-tests-0123456789abcdef",
};

const SECRET = ENV[SIWE_SECRET_ENV];
const DOMAIN = "vouchguard.test";
const VERIFY_URL = `https://${DOMAIN}/api/siwe/verify`;
const NONCE_URL = `https://${DOMAIN}/api/siwe/nonce`;

// A throwaway test key. It signs nothing but test messages and is public on purpose.
const account = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const OTHER = "0x2222222222222222222222222222222222222222";
const OWNER_WALLET = `eip155:8453:${account.address.toLowerCase()}`;

before(() => {
  process.env[SIWE_SECRET_ENV] = SECRET;
});

beforeEach(() => {
  process.env[SIWE_SECRET_ENV] = SECRET;
  resetSpentNonces();
});

function buildMessage({ nonce, address = account.address, domain = DOMAIN, chainId = 8453, issuedAt = new Date() }) {
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    "",
    "Sign in to your VouchGuard passes.",
    "",
    `URI: https://${DOMAIN}/signin`,
    "Version: 1",
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
  ].join("\n");
}

function cookieHeader(response, name) {
  const headers = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  for (const header of headers) {
    const match = new RegExp(`${name}=([^;]*)`).exec(header ?? "");
    if (match) return match[1];
  }
  return "";
}

async function issueNonce() {
  const response = await handleSiweNonce(new Request(NONCE_URL), { env: ENV, secure: false });
  assert.equal(response.status, 200);
  const body = await response.json();
  const token = cookieHeader(response, SIWE_NONCE_COOKIE);
  assert.ok(token.length > 0, "the nonce route must seal its challenge into a cookie");
  return { nonce: body.nonce, token, body };
}

/** A pass store that answers one boolean per owner wallet, plus any rows that wallet owns. */
function passStore({ owners, rows = [] } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/rest/v1/rpc/vouchguard_wallet_owns_pass")) {
      const { owner_wallet } = JSON.parse(String(init.body));
      return Response.json(Boolean(owners?.has(owner_wallet)));
    }
    if (url.endsWith("/rest/v1/rpc/vouchguard_passes_for_owner_wallet")) {
      const { owner_wallet } = JSON.parse(String(init.body));
      return Response.json(rows.filter((row) => row.owner_wallet === owner_wallet));
    }
    throw new Error(`unexpected pass-store call: ${url}`);
  };
  impl.calls = calls;
  return impl;
}

async function verify({ nonce, token, signature, message, fetchImpl, env = ENV, now }) {
  return handleSiweVerify(
    new Request(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SIWE_NONCE_COOKIE}=${token}` },
      body: JSON.stringify({ message, signature }),
    }),
    { env, fetchImpl, secure: false, ...(now ? { now } : {}) },
  );
}

test("a pass-owning wallet gets its own wallet session cookie, not the email one", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const response = await verify({ token, message, signature, fetchImpl });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.address, account.address.toLowerCase());

  const cookies = response.headers.getSetCookie();
  const sessionHeader = cookies.find(
    (header) => header.startsWith(`${WALLET_SESSION_COOKIE}=`) && !header.startsWith(`${WALLET_SESSION_COOKIE}=;`),
  );
  assert.ok(sessionHeader, "a successful verify must set the wallet session cookie");
  assert.ok(
    !cookies.some((header) => header.startsWith("vg_session=")),
    "the wallet door must not write the email session cookie",
  );
  const value = cookieHeader(response, WALLET_SESSION_COOKIE);
  const session = await walletSessionFromCookieValue(value, SECRET);
  assert.equal(session?.walletAddress, account.address.toLowerCase());
  assert.equal(session?.userId, account.address.toLowerCase());
  assert.equal(session?.accessToken, "", "a wallet session has no Supabase token");
  assert.ok((session?.expiresAt ?? 0) > Date.now() + 6 * 86_400_000, "the cookie lives the week, like the email one");

  const cleared = cookies.find((header) => header.startsWith(`${SIWE_NONCE_COOKIE}=;`) && /Max-Age=0/.test(header));
  assert.ok(cleared, "the spent nonce cookie is cleared");
  // The boolean lookup takes the CAIP-10 owner, not a bare 0x address.
  assert.deepEqual(fetchImpl.calls[0].body, { owner_wallet: OWNER_WALLET });
});

test("a wallet cookie sealed with another surface's secret is not a session", async () => {
  const address = account.address.toLowerCase();
  // The exact payload shape this app writes, but base64 JSON rather than an HMAC. A cookie is not a login.
  const forged = Buffer.from(JSON.stringify({ v: 1, walletAddress: address })).toString("base64url");
  assert.equal(await walletSessionFromCookieValue(forged, SECRET), null);

  // Sealed, but with the console's key rather than VouchGuard's: it must not open here.
  const otherKey = await seal(JSON.stringify({ v: 1, walletAddress: address }), 3600, { secret: "console-secret" });
  assert.equal(await walletSessionFromCookieValue(otherKey, SECRET), null);

  // The right key opens it, so the previous two assertions are about the seal and not about the payload.
  const ours = await seal(JSON.stringify({ v: 1, walletAddress: address }), 3600, { secret: SECRET });
  assert.equal((await walletSessionFromCookieValue(ours, SECRET))?.walletAddress, address);
});

test("a forged email cookie cannot carry a wallet subject", () => {
  const forged = Buffer.from(
    JSON.stringify({
      v: 1,
      userId: account.address.toLowerCase(),
      accessToken: "",
      refreshToken: null,
      expiresAt: Date.now() + 3_600_000,
      emailHash: null,
      walletAddress: account.address.toLowerCase(),
    }),
  ).toString("base64url");
  assert.equal(
    sessionFromCookieValue(forged),
    null,
    "the unsigned email cookie must not be a second way to claim a wallet address",
  );
});

test("a replayed nonce is refused with a named reason", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const first = await verify({ token, message, signature, fetchImpl });
  assert.equal(first.status, 200);

  // Same sealed nonce, same signature — the exact bytes a replay would send.
  const replayed = await verify({ token, message, signature, fetchImpl });
  assert.equal(replayed.status, 401);
  assert.equal((await replayed.json()).error, "nonce_already_used");

  // And without the cookie there is no challenge at all.
  const noCookie = await handleSiweVerify(
    new Request(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, signature }),
    }),
    { env: ENV, fetchImpl, secure: false },
  );
  assert.equal(noCookie.status, 401);
  assert.equal((await noCookie.json()).error, "nonce_invalid_or_expired");
});

test("an expired nonce is refused with a named reason", async () => {
  const nonce = "0123456789abcdef0123456789abcdef";
  // A sealed token whose expiry is one second in the past: the browser would simply have sat on the sign-in page.
  const expiredToken = await seal(nonce, -1, { secret: SECRET });
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const response = await verify({ token: expiredToken, message, signature, fetchImpl });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "nonce_invalid_or_expired");
});

test("a message signed for the wrong domain is refused with a named reason", async () => {
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const wrongDomain = await issueNonce();
  const domainMessage = buildMessage({ nonce: wrongDomain.nonce, domain: "evil.example" });
  const domainSignature = await account.signMessage({ message: domainMessage });
  const response = await verify({
    token: wrongDomain.token,
    message: domainMessage,
    signature: domainSignature,
    fetchImpl,
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "domain_mismatch");
});

test("an invalid signature is refused with a named reason and does not burn the nonce", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  // Flip a character inside `r`/`s` (not the recovery byte, where 0 and 27 are the same id) so recovery either yields
  // a different address or throws — a wrong signature, not a re-encoded correct one.
  const index = 10;
  const flipped = signature[index] === "a" ? "b" : "a";
  const tampered = `${signature.slice(0, index)}${flipped}${signature.slice(index + 1)}`;
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const refused = await verify({ token, message, signature: tampered, fetchImpl });
  assert.equal(refused.status, 401);
  const body = await refused.json();
  assert.ok(
    body.error === "signature_invalid" || body.error === "address_mismatch",
    `expected a signature refusal, got ${body.error}`,
  );

  // The challenge is spent only after a signature verifies, so the same nonce still works.
  const accepted = await verify({ token, message, signature, fetchImpl });
  assert.equal(accepted.status, 200);
});

test("chain and age are part of the signed claim", async () => {
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]) });

  const wrongChain = await issueNonce();
  const chainMessage = buildMessage({ nonce: wrongChain.nonce, chainId: 1 });
  const chainSignature = await account.signMessage({ message: chainMessage });
  const chainRes = await verify({ token: wrongChain.token, message: chainMessage, signature: chainSignature, fetchImpl });
  assert.equal(chainRes.status, 401);
  assert.equal((await chainRes.json()).error, "chain_mismatch");

  const stale = await issueNonce();
  const staleMessage = buildMessage({ nonce: stale.nonce, issuedAt: new Date(Date.now() - 11 * 60 * 1000) });
  const staleSignature = await account.signMessage({ message: staleMessage });
  const staleRes = await verify({ token: stale.token, message: staleMessage, signature: staleSignature, fetchImpl });
  assert.equal(staleRes.status, 401);
  assert.equal((await staleRes.json()).error, "message_too_old");
});

test("a wallet with no pass is an explicit empty state, not a session", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ owners: new Set([`eip155:8453:${OTHER}`]) });

  const response = await verify({ token, message, signature, fetchImpl });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "no-pass");
  const cookies = response.headers.getSetCookie();
  assert.ok(
    !cookies.some(
      (header) => header.startsWith(`${WALLET_SESSION_COOKIE}=`) && !header.startsWith(`${WALLET_SESSION_COOKIE}=;`),
    ),
    "a wallet with no pass must not receive a session cookie",
  );
});

test("a missing holder lookup and a missing secret are named deployment states", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const missing = async () => new Response("{}", { status: 404 });

  const response = await verify({ token, message, signature, fetchImpl: missing });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "holder-lookup-missing");

  const noSecret = { ...ENV };
  delete noSecret[SIWE_SECRET_ENV];
  const nonceRes = await handleSiweNonce(new Request(NONCE_URL), { env: noSecret, secure: false });
  assert.equal(nonceRes.status, 503);
  assert.equal((await nonceRes.json()).error, "wallet-sign-in-not-configured");
});

test("a wallet session lists only the passes whose owner wallet is that address", async () => {
  const rows = [
    {
      id: "pass-1",
      owner_id: "11111111-1111-4111-8111-111111111111",
      owner_email_hash: "a".repeat(64),
      owner_wallet: OWNER_WALLET,
      max_per_call_usdc: "0.50",
      max_per_day_usdc: "5.00",
      expires_at: "2030-01-01T00:00:00.000Z",
      payees: ["api.vendor-a.example"],
      created_at: "2026-12-14T00:00:00.000Z",
      revoked_at: null,
    },
    {
      id: "someone-else",
      owner_id: "22222222-2222-4222-8222-222222222222",
      owner_email_hash: "b".repeat(64),
      owner_wallet: `eip155:8453:${OTHER}`,
      max_per_call_usdc: "0.10",
      max_per_day_usdc: "1.00",
      expires_at: "2030-01-01T00:00:00.000Z",
      payees: ["api.other.example"],
      created_at: "2026-12-14T00:00:00.000Z",
      revoked_at: null,
    },
  ];
  const fetchImpl = passStore({ owners: new Set([OWNER_WALLET]), rows });

  const result = await listPasses(walletSession(account.address.toLowerCase()), { env: ENV, fetchImpl });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.passes.map((pass) => pass.id),
    ["pass-1"],
    "another owner's row must not appear even if the store returns it",
  );
  assert.equal(result.passes[0].ownerWallet, OWNER_WALLET);
  assert.deepEqual(fetchImpl.calls[0].body, { owner_wallet: OWNER_WALLET });
});
