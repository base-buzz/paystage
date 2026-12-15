#!/usr/bin/env node
/**
 * Offline fixtures for the refund-promise checker (#1163).
 *
 *   node --test scripts/check-refund-convention.test.mjs
 *
 * The verifier package must be built (`npm run build`); CI builds before this runs. No network:
 * the key endpoint and the document endpoint are stubs, and file fixtures live in a temporary dir.
 */
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readRefundPromise } from "./check-refund-convention.mjs";

const HOST = "api.example.com";
const PAYEE = "0x1111111111111111111111111111111111111111";
const NETWORK = "eip155:8453";
const ASSET = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const NOW = new Date("2026-12-14T12:00:00.000Z");

async function fixture() {
  const core = await import("../packages/receipt-verify/dist/index.js");
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwk = { ...exported, kid: "seller-refund-v1", use: "sig", alg: "ES256" };
  const body = {
    v: 1,
    kind: core.REFUND_PROMISE_KIND,
    promise_id: "example-api-refund-2026-12-14",
    issued_at: "2026-12-14T00:00:00.000Z",
    hosts: [HOST],
    payees: [PAYEE],
    networks: [NETWORK],
    assets: [ASSET],
    seller: { name: "Example API", contact: "https://example.com/refunds" },
    terms: {
      basis: "non-delivery",
      window_days: 14,
      window_from: "payment",
      days_type: "calendar",
      remedy: { type: "refund", percent: 100 },
      network_fee: "seller",
      proof_required: ["tx_hash", "request_url"],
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
  };
  const promise = await core.issueRefundPromise(body, { privateKey: pair.privateKey, kid: jwk.kid });
  return { core, promise, jwks: { keys: [jwk] } };
}

function jsonResponse(body, status = 200, contentType = "application/json") {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": contentType },
  });
}

function urlFetch({ document, jwks, documentStatus = 200, keyStatus = 200, documentType = "application/json", documentBody }) {
  const calls = [];
  const fetchImpl = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/.well-known/x402-refund")) {
      return documentBody !== undefined
        ? jsonResponse(documentBody, documentStatus, documentType)
        : jsonResponse(document, documentStatus, documentType);
    }
    if (url.endsWith("/.well-known/x402-refund-keys.json")) {
      return jsonResponse(jwks, keyStatus);
    }
    return new Response("missing", { status: 404 });
  };
  return { fetchImpl, calls };
}

test("a valid document fetched over HTTP verifies against the same host's key set", async () => {
  const { promise, jwks } = await fixture();
  const { fetchImpl, calls } = urlFetch({ document: promise, jwks });
  const result = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl,
    now: NOW,
    expectedHost: HOST,
    expectedPayee: PAYEE,
    expectedNetwork: NETWORK,
    expectedAsset: ASSET,
  });
  assert.equal(result.status, "valid");
  assert.equal(result.keySource, "published");
  assert.match(result.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(calls, [
    `https://${HOST}/.well-known/x402-refund`,
    `https://${HOST}/.well-known/x402-refund-keys.json`,
  ]);
});

test("404, 410 and a 200 HTML catch-all are not-published, not invalid", async () => {
  const { jwks } = await fixture();
  for (const [status, type, body] of [
    [404, "application/json", { error: "not found" }],
    [410, "text/plain", "gone"],
    [200, "text/html", "<!doctype html><title>not a promise</title>"],
    [200, "application/json", "not-json"],
  ]) {
    const { fetchImpl } = urlFetch({ document: {}, jwks, documentStatus: status, documentType: type, documentBody: body });
    const result = await readRefundPromise({
      documentUrl: `https://${HOST}/.well-known/x402-refund`,
      fetchImpl,
      now: NOW,
    });
    assert.equal(result.status, "not-published", `${status} ${type}`);
  }
});

test("a 500, a redirect or a network error is unreadable rather than a promise", async () => {
  const { jwks } = await fixture();
  for (const status of [500, 405, 307]) {
    const { fetchImpl } = urlFetch({ document: {}, jwks, documentStatus: status });
    const result = await readRefundPromise({
      documentUrl: `https://${HOST}/.well-known/x402-refund`,
      fetchImpl,
      now: NOW,
    });
    assert.equal(result.status, "unreadable", `status ${status}`);
  }
  const throwing = async () => {
    throw new Error("socket hang up");
  };
  const result = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl: throwing,
    now: NOW,
  });
  assert.equal(result.status, "unreadable");
});

test("a tampered document or a missing key is invalid, never valid", async () => {
  const { promise, jwks } = await fixture();
  const tampered = { ...promise, terms: { ...promise.terms, remedy: { type: "refund", percent: 50 } } };
  const { fetchImpl } = urlFetch({ document: tampered, jwks });
  const bad = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl,
    now: NOW,
  });
  assert.equal(bad.status, "invalid");
  assert.match(bad.reason, /tampered|signature/);

  const missingKey = urlFetch({ document: promise, jwks, keyStatus: 404 });
  const noKey = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl: missingKey.fetchImpl,
    now: NOW,
  });
  assert.equal(noKey.status, "invalid");
  assert.match(noKey.reason, /unverified/);
});

test("a valid promise for another host or payee is invalid scope", async () => {
  const { promise, jwks } = await fixture();
  const { fetchImpl } = urlFetch({ document: promise, jwks });
  const wrongHost = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl,
    now: NOW,
    expectedHost: "other.example",
  });
  assert.equal(wrongHost.status, "invalid");
  assert.match(wrongHost.reason, /scope-mismatch/);

  const wrongPayee = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    fetchImpl,
    now: NOW,
    expectedPayee: "0x2222222222222222222222222222222222222222",
  });
  assert.equal(wrongPayee.status, "invalid");
  assert.match(wrongPayee.reason, /scope-mismatch/);
});

test("a cross-host key URL is refused for a hosted document", async () => {
  const { promise, jwks } = await fixture();
  const { fetchImpl, calls } = urlFetch({ document: promise, jwks });
  const result = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    keyUrl: "https://evil.example/.well-known/x402-refund-keys.json",
    fetchImpl,
    now: NOW,
    expectedHost: HOST,
  });
  assert.equal(result.status, "invalid");
  assert.equal(result.failure, "unverified");
  assert.match(result.reason, /cross-host key refused/);
  assert.deepEqual(calls, [`https://${HOST}/.well-known/x402-refund`]);

  // The same-origin key URL still verifies.
  const sameOrigin = await readRefundPromise({
    documentUrl: `https://${HOST}/.well-known/x402-refund`,
    keyUrl: `https://${HOST}/.well-known/x402-refund-keys.json`,
    fetchImpl,
    now: NOW,
    expectedHost: HOST,
  });
  assert.equal(sameOrigin.status, "valid");
});

test("a local file fixture verifies with a separate key file", async () => {
  const { promise, jwks } = await fixture();
  const dir = mkdtempSync(join(tmpdir(), "refund-convention-"));
  const documentPath = join(dir, "promise.json");
  const keyPath = join(dir, "keys.json");
  writeFileSync(documentPath, JSON.stringify(promise));
  writeFileSync(keyPath, JSON.stringify(jwks));
  const result = await readRefundPromise({
    documentUrl: documentPath,
    keyUrl: keyPath,
    now: NOW,
    expectedHost: HOST,
    expectedPayee: PAYEE,
  });
  assert.equal(result.status, "valid");
  assert.equal(result.keySource, "supplied");
});

test("the reader refuses a missing local file as unreadable", async () => {
  const result = await readRefundPromise({
    documentUrl: "/nonexistent/refund-promise.json",
    now: NOW,
  });
  assert.equal(result.status, "unreadable");
});
