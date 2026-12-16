import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import { SESSION_COOKIE, sessionFromCookieValue, walletSession } from "../src/lib/auth.ts";
import {
  SIWE_NONCE_COOKIE,
  handleSiweNonce,
  handleSiweVerify,
  resetSpentNonces,
} from "../src/lib/siwe-handlers.ts";
import { listPasses } from "../src/lib/passes.ts";

/**
 * Wallet sign-in (#1256), end to end without a browser.
 *
 * The signature is real: a viem account signs the exact SIWE message the shared client builds, and the server recovers
 * the address from it. What is faked is the chain (none is read) and the pass store (one boolean, one RPC shape).
 *
 * The three failure modes this file nails down: a nonce cannot be spent twice, a wallet with no pass is an explicit
 * `no-pass` state rather than a session, and a wrong signature does not burn the challenge.
 */

const ENV = {
  VOUCHGUARD_SUPABASE_URL: "https://project.supabase.test",
  VOUCHGUARD_SUPABASE_ANON_KEY: "anon-key-for-test",
  VOUCHGUARD_EMAIL_SALT: "salt-for-test",
};

const SECRET = "siwe-secret-for-tests-0123456789abcdef";
const DOMAIN = "vouchguard.test";
const VERIFY_URL = `https://${DOMAIN}/api/siwe/verify`;
const NONCE_URL = `https://${DOMAIN}/api/siwe/nonce`;

// A throwaway test key. It signs nothing but test messages and is public on purpose.
const account = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const OTHER = "0x2222222222222222222222222222222222222222";

before(() => {
  process.env.SIWE_SESSION_SECRET = SECRET;
});

beforeEach(() => {
  process.env.SIWE_SESSION_SECRET = SECRET;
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
  const response = await handleSiweNonce(new Request(NONCE_URL), { secure: false });
  assert.equal(response.status, 200);
  const body = await response.json();
  const token = cookieHeader(response, SIWE_NONCE_COOKIE);
  assert.ok(token.length > 0, "the nonce route must seal its challenge into a cookie");
  return { nonce: body.nonce, token, body };
}

/** A pass store that answers one boolean per address, plus any rows a holder owns. */
function passStore({ holders, rows = [] } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
    if (url.endsWith("/rest/v1/rpc/vouchguard_address_holds_pass")) {
      const { addr } = JSON.parse(String(init.body));
      return Response.json(Boolean(holders?.has(addr)));
    }
    if (url.endsWith("/rest/v1/rpc/vouchguard_passes_for_holder")) {
      const { addr } = JSON.parse(String(init.body));
      return Response.json(rows.filter((row) => row.holder_address === addr));
    }
    throw new Error(`unexpected pass-store call: ${url}`);
  };
  impl.calls = calls;
  return impl;
}

async function verify({ nonce, token, signature, message, fetchImpl }) {
  return handleSiweVerify(
    new Request(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SIWE_NONCE_COOKIE}=${token}` },
      body: JSON.stringify({ message, signature }),
    }),
    { env: ENV, fetchImpl, secure: false },
  );
}

test("a pass-holding wallet gets the same vg_session cookie the magic link writes", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ holders: new Set([account.address.toLowerCase()]) });

  const response = await verify({ token, message, signature, fetchImpl });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.address, account.address.toLowerCase());

  const cookies = response.headers.getSetCookie();
  const sessionHeader = cookies.find((header) => header.startsWith(`${SESSION_COOKIE}=`) && !header.startsWith(`${SESSION_COOKIE}=;`));
  assert.ok(sessionHeader, "a successful verify must set vg_session");
  const value = cookieHeader(response, SESSION_COOKIE);
  const session = sessionFromCookieValue(value, false);
  assert.equal(session?.walletAddress, account.address.toLowerCase());
  assert.equal(session?.userId, account.address.toLowerCase());
  assert.equal(session?.accessToken, "", "a wallet session has no Supabase token");
  assert.ok((session?.expiresAt ?? 0) > Date.now() + 6 * 86_400_000, "the cookie lives the week, like the magic-link one");

  const cleared = cookies.find((header) => header.startsWith(`${SIWE_NONCE_COOKIE}=;`) && /Max-Age=0/.test(header));
  assert.ok(cleared, "the spent nonce cookie is cleared");
});

test("a replayed nonce is rejected", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ holders: new Set([account.address.toLowerCase()]) });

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

test("an address with no pass is an explicit empty state, not a session", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const fetchImpl = passStore({ holders: new Set([OTHER]) });

  const response = await verify({ token, message, signature, fetchImpl });
  assert.equal(response.status, 403);
  const body = await response.json();
  assert.equal(body.error, "no-pass");
  assert.match(body.message, /does not hold a VouchGuard pass/i);
  const cookies = response.headers.getSetCookie();
  assert.ok(
    !cookies.some((header) => header.startsWith(`${SESSION_COOKIE}=`) && !header.startsWith(`${SESSION_COOKIE}=;`)),
    "a wallet with no pass must not receive a session cookie",
  );
});

test("a wrong signature is refused and does not burn the nonce", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  // Flip a character inside `r`/`s` (not the recovery byte, where 0 and 27 are the same id) so recovery either yields
  // a different address or throws — a wrong signature, not a re-encoded correct one.
  const index = 10;
  const flipped = signature[index] === "a" ? "b" : "a";
  const tampered = `${signature.slice(0, index)}${flipped}${signature.slice(index + 1)}`;
  const fetchImpl = passStore({ holders: new Set([account.address.toLowerCase()]) });

  const refused = await verify({ token, message, signature: tampered, fetchImpl });
  assert.equal(refused.status, 401);

  // The challenge is spent only after a signature verifies, so the same nonce still works.
  const accepted = await verify({ token, message, signature, fetchImpl });
  assert.equal(accepted.status, 200);
});

test("domain, chain and age are part of the signed claim", async () => {
  const fetchImpl = passStore({ holders: new Set([account.address.toLowerCase()]) });

  const wrongDomain = await issueNonce();
  const domainMessage = buildMessage({ nonce: wrongDomain.nonce, domain: "evil.example" });
  const domainSignature = await account.signMessage({ message: domainMessage });
  const domainRes = await verify({ token: wrongDomain.token, message: domainMessage, signature: domainSignature, fetchImpl });
  assert.equal(domainRes.status, 401);

  const wrongChain = await issueNonce();
  const chainMessage = buildMessage({ nonce: wrongChain.nonce, chainId: 1 });
  const chainSignature = await account.signMessage({ message: chainMessage });
  const chainRes = await verify({ token: wrongChain.token, message: chainMessage, signature: chainSignature, fetchImpl });
  assert.equal(chainRes.status, 401);

  const stale = await issueNonce();
  const staleMessage = buildMessage({ nonce: stale.nonce, issuedAt: new Date(Date.now() - 11 * 60 * 1000) });
  const staleSignature = await account.signMessage({ message: staleMessage });
  const staleRes = await verify({ token: stale.token, message: staleMessage, signature: staleSignature, fetchImpl });
  assert.equal(staleRes.status, 401);
});

test("a missing holder lookup and a missing secret are named deployment states", async () => {
  const { nonce, token } = await issueNonce();
  const message = buildMessage({ nonce });
  const signature = await account.signMessage({ message });
  const missing = async () => new Response("{}", { status: 404 });

  const response = await verify({ token, message, signature, fetchImpl: missing });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "holder-lookup-missing");

  delete process.env.SIWE_SESSION_SECRET;
  const nonceRes = await handleSiweNonce(new Request(NONCE_URL), { secure: false });
  assert.equal(nonceRes.status, 503);
  assert.equal((await nonceRes.json()).error, "wallet-sign-in-not-configured");
});

test("a wallet session lists only the passes whose holder is that address", async () => {
  const rows = [
    {
      id: "pass-1",
      owner_id: "11111111-1111-4111-8111-111111111111",
      owner_email: "a".repeat(64),
      holder_address: account.address.toLowerCase(),
      max_per_call_usdc: "0.50",
      max_per_day_usdc: "5.00",
      expires_at: "2030-01-01T00:00:00.000Z",
      payees: ["api.vendor-a.example"],
      created_at: "2026-12-14T00:00:00.000Z",
      revoked_at: null,
      pass_bytes: null,
    },
    {
      id: "someone-else",
      owner_id: "22222222-2222-4222-8222-222222222222",
      owner_email: "b".repeat(64),
      holder_address: OTHER,
      max_per_call_usdc: "0.10",
      max_per_day_usdc: "1.00",
      expires_at: "2030-01-01T00:00:00.000Z",
      payees: ["api.other.example"],
      created_at: "2026-12-14T00:00:00.000Z",
      revoked_at: null,
      pass_bytes: null,
    },
  ];
  const fetchImpl = passStore({ holders: new Set([account.address.toLowerCase()]), rows });

  const result = await listPasses(walletSession(account.address.toLowerCase()), { env: ENV, fetchImpl });
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.passes.map((pass) => pass.id),
    ["pass-1"],
    "another holder's row must not appear even if the store returns it",
  );
});
