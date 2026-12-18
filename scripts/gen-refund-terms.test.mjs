#!/usr/bin/env node
/**
 * Offline tests for the refund-terms snapshot generator (#1163).
 *
 *   node --test scripts/gen-refund-terms.test.mjs
 *
 * The committed snapshot is checked against the directory; fixtures prove the guard fails when a
 * hand edit breaks a count or lists a term for a host the probe marked not-published.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { checkSnapshot, directoryHosts, summarizeProbe } from "./gen-refund-terms.mjs";

const ROOT = join(fileURLToPath(import.meta.url), "..", "..");
const SNAPSHOT = join(ROOT, "apps/console/src/lib/refund-terms.generated.json");

function validResult(host) {
  return {
    status: "valid",
    documentUrl: `https://${host}/.well-known/x402-refund`,
    checkedAt: "2026-12-14T21:50:00.000Z",
    digest: "a".repeat(64),
    keySource: "published",
    promise: {
      promise_id: "example-refund-2026-12-14",
      issued_at: "2026-12-14T00:00:00.000Z",
      hosts: [host],
      payees: ["0x1111111111111111111111111111111111111111"],
      networks: ["eip155:8453"],
      assets: ["0x833589fcd6edb6e08f4c7c32d4f71b54bda02913"],
      seller: { name: "Example", contact: "https://example.com/refunds" },
      terms: { basis: "non-delivery" },
      obligations: { no_extra_payment: true },
    },
  };
}

test("the committed snapshot passes the no-network guard against the directory", () => {
  const snapshot = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  const hosts = directoryHosts(ROOT);
  assert.equal(checkSnapshot(snapshot, hosts), null);
});

test("a valid probe becomes a published term and counts add to probed", () => {
  const hosts = ["a.example", "b.example"];
  const results = new Map([
    ["a.example", validResult("a.example")],
    ["b.example", { status: "not-published", documentUrl: "https://b.example/.well-known/x402-refund", checkedAt: "2026-12-14T21:50:00.000Z", reason: "HTTP 404" }],
  ]);
  const snapshot = summarizeProbe(hosts, results, "2026-12-14T21:50:00.000Z");
  assert.equal(snapshot.published, 1);
  assert.equal(snapshot.notPublished, 1);
  assert.equal(snapshot.probed, 2);
  assert.equal(snapshot.terms["a.example"].promiseId, "example-refund-2026-12-14");
  assert.equal(checkSnapshot(snapshot, hosts), null);
});

test("the guard catches a hand-edited count, a missing host and a stray term", () => {
  const hosts = ["a.example", "b.example"];
  const base = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  const wrongCount = { ...base, published: base.published + 1 };
  assert.match(checkSnapshot(wrongCount, directoryHosts(ROOT)), /published is/);

  const missingHost = JSON.parse(JSON.stringify(base));
  const first = Object.keys(missingHost.probes)[0];
  delete missingHost.probes[first];
  assert.match(checkSnapshot(missingHost, directoryHosts(ROOT)), /probed is|missing/);

  const strayTerm = JSON.parse(JSON.stringify(base));
  strayTerm.terms["a.example"] = {
    host: "a.example",
    documentUrl: "https://a.example/.well-known/x402-refund",
    checkedAt: "2026-12-14T21:50:00.000Z",
    digest: "b".repeat(64),
    promiseId: "fake-2026-12-14",
    terms: {},
    obligations: {},
  };
  assert.match(checkSnapshot(strayTerm, directoryHosts(ROOT)), /not published|terms has an entry|no probe entry|count|probed/);
});
