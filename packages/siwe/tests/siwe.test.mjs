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
