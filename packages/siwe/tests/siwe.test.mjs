import assert from "node:assert/strict";
import { test } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

/**
 * **Test the built output, not the source.** This file imported `../src/*.ts` and passed locally under a loader, then failed in CI with
 * `ERR_UNKNOWN_FILE_EXTENSION: Unknown file extension ".ts"` — the test worked in one environment and not the one that gates the merge. `pretest` builds,
 * so the import is the same `dist/` every consumer uses, and a broken build fails the test instead of being hidden by it.
 */
import { addressesEqual, parseSiweMessage, validateSiweFields, verifySiweSignature } from "../dist/message.js";
import { open, seal } from "../dist/session.js";

/**
 * The shared verifier's own guard. Both the console and VouchGuard import this code, so a regression here would open or
 * close two doors at once — the reason the implementation is one package instead of two copies.
 */

process.env.SIWE_SESSION_SECRET = "siwe-package-test-secret-0123456789abcdef";
const account = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const DOMAIN = "example.test";

function message({ nonce = "0123456789abcdef", domain = DOMAIN, chainId = 8453, issuedAt = new Date() } = {}) {
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    account.address,
    "",
    "Sign in.",
    "",
    `URI: https://${DOMAIN}/signin`,
    "Version: 1",
    `Chain ID: ${chainId}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt.toISOString()}`,
  ].join("\n");
}

test("a signed SIWE message recovers the address and validates its fields", async () => {
  const text = message();
  const signature = await account.signMessage({ message: text });
  const parsed = parseSiweMessage(text);
  validateSiweFields(parsed, { expectedDomain: DOMAIN, expectedNonce: "0123456789abcdef", expectedChainId: 8453 });
  const recovered = await verifySiweSignature({ message: text, signature });
  assert.ok(addressesEqual(recovered, account.address));
});

test("domain, nonce and chain are enforced, not decorative", () => {
  const parsed = parseSiweMessage(message({ domain: "evil.example", chainId: 1 }));
  assert.throws(() => validateSiweFields(parsed, { expectedDomain: DOMAIN, expectedNonce: "0123456789abcdef", expectedChainId: 8453 }), /domain mismatch/);
  assert.throws(() => validateSiweFields(parseSiweMessage(message()), { expectedDomain: DOMAIN, expectedNonce: "another-nonce", expectedChainId: 8453 }), /nonce mismatch/);
  assert.throws(() => validateSiweFields(parseSiweMessage(message()), { expectedDomain: DOMAIN, expectedNonce: "0123456789abcdef", expectedChainId: 8453, now: new Date(Date.now() + 11 * 60 * 1000) }), /too old/);
});

test("the sealed nonce roundtrips and refuses tampering or expiry", async () => {
  const token = await seal("nonce-value", 300);
  assert.equal((await open(token))?.payload, "nonce-value");
  const parts = token.split(".");
  parts[1] = `${parts[1].slice(0, -1)}${parts[1].endsWith("A") ? "B" : "A"}`;
  assert.equal(await open(parts.join(".")), null);
  assert.equal(await open(await seal("short-lived", -1)), null);
});

/* ---------------------------------------------------------------- the AppKit adapter (#1738) ---------------- */

import { buildSiweConfigMethods, plainAddress } from "../dist/client.js";

/** A fetch double that answers the two SIWE endpoints the way the server does. */
function siweFetch({ nonce = "0123456789abcdef", verify = { status: 200, body: { ok: true, address: account.address } } } = {}) {
  const calls = [];
  const impl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === "/api/siwe/nonce") return Response.json({ nonce, domain: DOMAIN, chainId: 8453 });
    if (url === "/api/siwe/verify") {
      return Response.json(verify.body, { status: verify.status });
    }
    if (url === "/api/siwe/logout") return Response.json({ ok: true });
    return new Response("not found", { status: 404 });
  };
  return { impl, calls };
}

test("the AppKit adapter is a thin shim over the same nonce and verify endpoints", async () => {
  const { impl, calls } = siweFetch();
  const signedIn = [];
  const methods = buildSiweConfigMethods({
    statement: "Sign in.",
    domain: DOMAIN,
    uri: `https://${DOMAIN}/signin`,
    fetchImpl: impl,
    onSignIn: (session) => signedIn.push(session),
  });

  assert.equal(await methods.getNonce(), "0123456789abcdef");
  const params = await methods.getMessageParams();
  assert.deepEqual(params, { domain: DOMAIN, uri: `https://${DOMAIN}/signin`, chains: [8453], statement: "Sign in." });

  // AppKit passes a did:pkh account; the message's address line must be the plain address.
  const message = methods.createMessage({ address: `did:pkh:eip155:8453:${account.address}`, chainId: 8453, nonce: "0123456789abcdef", iat: new Date().toISOString() });
  assert.ok(message.startsWith(`${DOMAIN} wants you to sign in with your Ethereum account:`));
  assert.equal(message.split("\n")[1], account.address);

  const signature = await account.signMessage({ message });
  assert.equal(await methods.verifyMessage({ message, signature }), true);
  assert.equal(await methods.getSession()?.then((s) => s?.address), account.address.toLowerCase());
  assert.deepEqual(signedIn, [{ address: account.address.toLowerCase(), chainId: 8453 }]);
  assert.deepEqual(calls.map((c) => c.url), ["/api/siwe/nonce", "/api/siwe/verify"]);

  // The message AppKit verifies parses under the same validator the route runs.
  const parsed = parseSiweMessage(message);
  validateSiweFields(parsed, { expectedDomain: DOMAIN, expectedNonce: "0123456789abcdef", expectedChainId: 8453 });
  assert.ok(addressesEqual(await verifySiweSignature({ message, signature }), account.address));

  assert.equal(await methods.signOut(), true);
  assert.equal(await methods.getSession(), null);
  assert.equal(calls.at(-1).url, "/api/siwe/logout");
});

test("a refused verify answers false and keeps the server's reason", async () => {
  const { impl } = siweFetch({ verify: { status: 403, body: { error: "no-pass", message: "That wallet does not hold a pass." } } });
  const methods = buildSiweConfigMethods({ statement: "Sign in.", domain: DOMAIN, uri: `https://${DOMAIN}/signin`, fetchImpl: impl });
  assert.equal(await methods.verifyMessage({ message: "m", signature: "0x1" }), false);
  assert.equal(methods.lastError()?.code, "no-pass");
  assert.equal(methods.lastError()?.message, "That wallet does not hold a pass.");
  assert.equal(await methods.getSession(), null);
  assert.equal(methods.lastVerified(), null);
});

test("plainAddress unwraps the CAIP-10 account AppKit names and leaves a bare address alone", () => {
  assert.equal(plainAddress(`did:pkh:eip155:8453:${account.address}`), account.address);
  assert.equal(plainAddress("eip155:8453:0x1111111111111111111111111111111111111111"), "0x1111111111111111111111111111111111111111");
  assert.equal(plainAddress(account.address), account.address);
});

/* ------------------------------------------------- the AppKit orchestration, without a browser (#1738) ------- */

import { resetAppKitForTests, setAppKitFactoryForTests, signInWithAppKit } from "../dist/appkit.js";

/** A fake AppKit instance with the four methods the module uses, and a hook to fire state changes. */
function fakeAppKit() {
  const stateListeners = [];
  const state = { open: false };
  const setState = (next) => {
    Object.assign(state, next);
    for (const listener of [...stateListeners]) listener({ ...state });
  };
  const appkit = {
    open: async () => setState({ open: true }),
    close: async () => setState({ open: false }),
    getAccount: () => ({ address: account.address, caipAddress: `eip155:8453:${account.address}`, isConnected: true }),
    subscribeState: (listener) => {
      stateListeners.push(listener);
      return () => stateListeners.splice(stateListeners.indexOf(listener), 1);
    },
  };
  return { appkit, setState };
}

/**
 * Drive the module's own SIWE methods (the ones it configured AppKit with) exactly as AppKit would:
 * `verifyMessage` is called first by the wallet's CACAO, and it is what settles the sign-in.
 */
async function signThroughAppKit(promise, appkitModule, args = { message: "m", signature: "0x1" }) {
  const methods = appkitModule.appKitMethodsForTests();
  assert.ok(methods, "the module must have configured its SIWE methods");
  const ok = await methods.verifyMessage(args);
  return { ok, result: await Promise.race([promise, new Promise((r) => setTimeout(() => r("pending"), 50))]) };
}

test("a verified signature resolves the AppKit sign-in with the signed address", async () => {
  const { appkit, setState } = fakeAppKit();
  setAppKitFactoryForTests(async () => appkit);
  const siweFetch = async (input) => {
    const url = String(input);
    if (url === "/api/siwe/nonce") return Response.json({ nonce: "0123456789abcdef", domain: DOMAIN });
    if (url === "/api/siwe/verify") return Response.json({ ok: true, address: account.address });
    return Response.json({ ok: true });
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = siweFetch;
  try {
    const promise = signInWithAppKit({ projectId: "p" }, "Sign in.");
    await new Promise((r) => setTimeout(r, 0));
    setState({ open: true });
    const { ok, result } = await signThroughAppKit(promise, await import("../dist/appkit.js"));
    assert.equal(ok, true);
    assert.equal(typeof result, "object");
    // The fake AppKit's account is the injected one; the real one reports the WalletConnect account.
    assert.equal(result.address, account.address);
  } finally {
    globalThis.fetch = originalFetch;
    resetAppKitForTests();
  }
});

test("a refused verify answers false, keeps the server's reason, and rejects the sign-in", async () => {
  const { appkit, setState } = fakeAppKit();
  setAppKitFactoryForTests(async () => appkit);
  const siweFetch = async (input) => {
    const url = String(input);
    if (url === "/api/siwe/nonce") return Response.json({ nonce: "0123456789abcdef", domain: DOMAIN });
    return Response.json({ error: "no-pass", message: "That wallet does not hold a pass." }, { status: 403 });
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = siweFetch;
  try {
    // Attach the catch before the refusal can reject it, or Node reports the rejection as unhandled.
    const promise = signInWithAppKit({ projectId: "p" }, "Sign in.").catch((error) => error);
    await new Promise((r) => setTimeout(r, 0));
    setState({ open: true });
    const appkitModule = await import("../dist/appkit.js");
    const { ok } = await signThroughAppKit(promise, appkitModule);
    assert.equal(ok, false);
    // AppKit disconnects a wallet whose session cannot be verified, so the person gets the reason, not a dead modal.
    const result = await promise;
    assert.equal(result.code, "no-pass");
    assert.equal(result.message, "That wallet does not hold a pass.");
    assert.equal(appkitModule.appKitMethodsForTests().lastError()?.code, "no-pass");
  } finally {
    globalThis.fetch = originalFetch;
    resetAppKitForTests();
  }
});

test("a second AppKit sign-in while one waits is refused by name, and a dismissal releases it", async () => {
  const { appkit, setState } = fakeAppKit();
  setAppKitFactoryForTests(async () => appkit);
  const first = signInWithAppKit({ projectId: "p" }, "Sign in.");
  await new Promise((r) => setTimeout(r, 0));
  setState({ open: true });
  await assert.rejects(signInWithAppKit({ projectId: "p" }, "Sign in."), (error) => error.code === "busy");
  setState({ open: false });
  await assert.rejects(first, (error) => error.code === "dismissed");
  resetAppKitForTests();
});
