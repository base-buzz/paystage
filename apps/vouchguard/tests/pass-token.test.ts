import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PASS_AUTHENTICATION_TOKEN_MIN_LENGTH,
  generatePassAuthenticationToken,
  isUsablePassAuthenticationToken,
} from "../src/lib/pass-token.ts";

/**
 * The per-pass Wallet web-service token (#1038).
 *
 * The row requires at least 16 characters and a constant-time comparison. The constant-time half is tested
 * in `apps/hosted/tests/pass-auth.test.ts`; this file pins the minted value: random, 64 hex characters,
 * above the floor, and never a fixed value shared across passes.
 */

test("a minted token is 64 hex characters, at or above the 16-character floor", () => {
  const token = generatePassAuthenticationToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.ok(token.length >= PASS_AUTHENTICATION_TOKEN_MIN_LENGTH);
});

test("two passes never receive the same token", () => {
  const tokens = new Set(Array.from({ length: 64 }, () => generatePassAuthenticationToken()));
  assert.equal(tokens.size, 64);
});

test("the usability floor refuses short, blank and whitespace-padded values", () => {
  assert.equal(isUsablePassAuthenticationToken("a".repeat(PASS_AUTHENTICATION_TOKEN_MIN_LENGTH - 1)), false);
  assert.equal(isUsablePassAuthenticationToken(""), false);
  assert.equal(isUsablePassAuthenticationToken(null), false);
  assert.equal(isUsablePassAuthenticationToken(undefined), false);
  assert.equal(isUsablePassAuthenticationToken(` ${"a".repeat(32)}`), false);
  assert.equal(isUsablePassAuthenticationToken("a".repeat(PASS_AUTHENTICATION_TOKEN_MIN_LENGTH)), true);
  assert.equal(isUsablePassAuthenticationToken(generatePassAuthenticationToken()), true);
});
