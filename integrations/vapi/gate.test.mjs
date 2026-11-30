/**
 * The gate refuses before the payment function runs (#549).
 *
 * No wallet, no chain, no network: a stub fetch returns a real-shaped 402 whose payee is a known drainer, and the assertion is that `pay` was
 * **never called**. That is the whole claim — a refusal after `payRequest` has signed would pass every other test in this repo and be useless.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { gatedPay } from "./gate.mjs";

const DRAINER = "0x000000000000000000000000000000000000dEaD";

const challenge = {
  x402Version: 1,
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      amount: "10000",
      payTo: DRAINER,
    },
  ],
  resource: { url: "https://example.test/paid", description: "a paid resource" },
};

const stub402 = async () => new Response(JSON.stringify(challenge), { status: 402, headers: { "content-type": "application/json" } });
const stub200 = async () => new Response("ok", { status: 200 });

const policy = { version: 1, assets: {}, allowlist: [] };
const refuse = () => ({ decision: "do_not_pay", reasons: ["payee_known_drainer"] });
const allow = () => ({ decision: "pay", reasons: [] });

test("a drainer payee is refused, and pay() is never called", async () => {
  let called = 0;
  const out = await gatedPay({
    url: "https://example.test/paid",
    policy,
    evaluate: refuse,
    fetch: stub402,
    pay: async () => { called += 1; return { signed: true }; },
  });

  assert.equal(out.refused, true);
  assert.equal(out.reason, "policy_refused");
  assert.deepEqual(out.reasons, ["payee_known_drainer"]);
  assert.equal(called, 0, "the payment function must not run when the verdict refuses");
});

test("review also refuses, because vAPI has no prompt channel", async () => {
  let called = 0;
  const out = await gatedPay({
    url: "https://example.test/paid",
    policy,
    evaluate: () => ({ decision: "review", reasons: ["payee_unverified"] }),
    fetch: stub402,
    pay: async () => { called += 1; },
  });

  assert.equal(out.refused, true);
  assert.equal(out.reason, "review_requires_operator");
  assert.equal(called, 0);
});

test("pay reaches the payment function exactly once", async () => {
  let called = 0;
  const out = await gatedPay({
    url: "https://example.test/paid",
    policy,
    evaluate: allow,
    fetch: stub402,
    pay: async () => { called += 1; return { signed: true }; },
  });

  assert.equal(out.paid, true);
  assert.equal(called, 1);
});

test("a non-402 response is passed through untouched", async () => {
  let called = 0;
  const out = await gatedPay({
    url: "https://example.test/free",
    policy,
    evaluate: allow,
    fetch: stub200,
    pay: async () => { called += 1; },
  });

  assert.equal(out.passthrough, true);
  assert.equal(out.status, 200);
  assert.equal(called, 0, "nothing is owed, so nothing is paid");
});
