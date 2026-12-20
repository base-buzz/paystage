#!/usr/bin/env node
/**
 * Tests for the atlas 402 record (#1404): zero payTo refusal/label, one host payee with its sample
 * count, the multi-payee flag only after a second distinct payTo across routes, and the guard
 * assertions that keep those rules true. Fixtures live in scripts/fixtures/atlas-402-record.json.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  PAY_TO_ZERO_LABEL,
  ZERO_ADDRESS,
  aggregateHostPayee,
  assertHostPayeeRecord,
  classifyPayTo,
  isZeroAddress,
  recordRoute402,
} from "./lib/atlas-402-record.mjs";

const ZERO = "0x0000000000000000000000000000000000000000";
const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const fixture = JSON.parse(readFileSync(new URL("./fixtures/atlas-402-record.json", import.meta.url), "utf8"));

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64");

test("the zero address is classified as zero and labelled payTo: zero, never as a payee", () => {
  assert.equal(isZeroAddress(ZERO), true);
  assert.equal(isZeroAddress(ZERO.toUpperCase()), true);
  assert.equal(isZeroAddress(A), false);
  assert.equal(ZERO_ADDRESS.test("0x0"), false);
  const classified = classifyPayTo(ZERO);
  assert.equal(classified.state, "zero");
  assert.equal(classified.payee, null);
  assert.equal(classified.label, PAY_TO_ZERO_LABEL);
  assert.equal(PAY_TO_ZERO_LABEL, "payTo: zero");
  assert.equal(classifyPayTo(A).payee, A);
});

test("recordRoute402 reads a 402 challenge header or body and labels a zero payTo", () => {
  const zeroHeader = b64({
    x402Version: 2,
    accepts: [{ scheme: "exact", network: "eip155:8453", amount: "10000", payTo: ZERO }],
  });
  const zero = recordRoute402({
    url: "https://api.cleave.fi/paid",
    method: "POST",
    status: 402,
    headers: new Headers({ "payment-required": zeroHeader }),
    body: "",
  });
  assert.equal(zero.payToLabel, "payTo: zero");
  assert.equal(zero.zeroPayTo, true);
  assert.equal(zero.payTo, null);
  assert.deepEqual(zero.payees, []);
  assert.equal(zero.challengeVersion, 2);
  assert.equal(zero.challengeSource, "header");

  const body = recordRoute402({
    url: "https://single.example/paid",
    status: 402,
    headers: new Headers(),
    body: JSON.stringify({ x402Version: 1, accepts: [{ payTo: A, maxAmountRequired: "5000" }] }),
  });
  assert.equal(body.payTo, A);
  assert.deepEqual(body.payees, [A]);
  assert.equal(body.payToLabel, null);
  assert.equal(body.challengeVersion, 1);
  assert.equal(body.challengeSource, "body");
});

test("fixtures pin the done-when cases and every host record obeys the rules", () => {
  for (const testCase of fixture.cases) {
    const routes = testCase.routes.map((route) =>
      route.accepts
        ? recordRoute402({
            url: route.url,
            method: route.method ?? null,
            status: route.status,
            headers: new Headers(),
            body: JSON.stringify({ x402Version: 2, accepts: route.accepts }),
          })
        : { url: route.url, status: route.status, payTo: route.payee ?? null, payees: route.payees ?? (route.payee ? [route.payee] : []) },
    );
    if (testCase.expectRoute) {
      for (const [key, expected] of Object.entries(testCase.expectRoute)) {
        assert.deepEqual(routes[0][key], expected, `${testCase.name}: route.${key}`);
      }
    }
    const host = aggregateHostPayee(routes);
    assertHostPayeeRecord(host);
    for (const [key, expected] of Object.entries(testCase.expectHost)) {
      if (key === "zeroPayToLabels") {
        assert.deepEqual(host.payToLabels.map((entry) => entry.label), expected, `${testCase.name}: labels`);
      } else {
        assert.deepEqual(host[key], expected, `${testCase.name}: host.${key}`);
      }
    }
  }
});

test("a host payee is recorded once with a sample count, and a second distinct payTo flips multiPayee", () => {
  const same = aggregateHostPayee([
    { url: "https://h.example/a", status: 402, payees: [A] },
    { url: "https://h.example/b", status: 402, payees: [A] },
    { url: "https://h.example/free", status: 200 },
  ]);
  assert.equal(same.payee, A);
  assert.deepEqual(same.payees, [A]);
  assert.equal(same.sampleCount, 2);
  assert.equal(same.multiPayee, false);

  const multi = aggregateHostPayee([
    { url: "https://m.example/a", status: 402, payees: [A] },
    { url: "https://m.example/b", status: 402, payees: [B] },
  ]);
  assert.equal(multi.payee, null);
  assert.deepEqual(multi.payees, [A, B]);
  assert.equal(multi.sampleCount, 2);
  assert.equal(multi.multiPayee, true);
});

test("one route alone is never called multi-payee, even with two accepts", () => {
  const oneRoute = aggregateHostPayee([
    { url: "https://one.example/a", status: 402, payees: [A, B] },
  ]);
  assert.equal(oneRoute.multiPayee, false);
  assert.equal(oneRoute.sampleCount, 1);

  const zeroOnly = aggregateHostPayee([
    { url: "https://api.cleave.fi/paid", status: 402, payees: [], zeroPayTo: true, payToLabel: PAY_TO_ZERO_LABEL },
  ]);
  assert.equal(zeroOnly.payee, null);
  assert.equal(zeroOnly.multiPayee, false);
  assert.equal(zeroOnly.zeroPayToRoutes, 1);
  assert.deepEqual(zeroOnly.payToLabels, [{ url: "https://api.cleave.fi/paid", label: "payTo: zero" }]);
});

test("the guard rejects a zero address in a payee and a multi-payee flag without a second sample", () => {
  assert.throws(
    () => assertHostPayeeRecord({ payee: ZERO, payees: [], sampleCount: 1, multiPayee: false }),
    /zero address is not a payee/,
  );
  assert.throws(
    () => assertHostPayeeRecord({ payee: null, payees: [A, ZERO], sampleCount: 2, multiPayee: true }),
    /zero address appears/,
  );
  assert.throws(
    () => assertHostPayeeRecord({ payee: null, payees: [A, B], sampleCount: 1, multiPayee: true }),
    /fewer than two sampled routes/,
  );
  assert.throws(
    () => assertHostPayeeRecord({ payee: null, payees: [A], sampleCount: 2, multiPayee: true }),
    /without a second distinct payTo/,
  );
  assert.doesNotThrow(() => assertHostPayeeRecord({ payee: A, payees: [A], sampleCount: 1, multiPayee: false }));
});

test("a 402 records whether it carried a challenge, and names the Vercel disabled header", () => {
  const wall = recordRoute402({
    url: "https://disabled.vercel.app/api/extract",
    status: 402,
    headers: new Headers({ "content-type": "application/json", "x-vercel-error": "DEPLOYMENT_DISABLED" }),
    body: JSON.stringify({ error: { code: "402", message: "Payment required" } }),
  });
  assert.equal(wall.paymentChallenge, false);
  assert.equal(wall.xVercelError, "DEPLOYMENT_DISABLED");
  assert.equal(wall.payTo, null);

  const quota = recordRoute402({
    url: "https://quota.example/v1/run",
    status: 402,
    headers: new Headers({ "content-type": "application/json" }),
    body: JSON.stringify({ type: "router_limit_exceeded", message: "This project has exceeded its limit" }),
  });
  assert.equal(quota.paymentChallenge, false);
  assert.equal(quota.xVercelError, null);

  const header = recordRoute402({
    url: "https://seller.example/paid",
    status: 402,
    headers: new Headers({ "payment-required": b64({ x402Version: 2, accepts: [{ payTo: A, amount: "1" }] }) }),
    body: "",
  });
  assert.equal(header.paymentChallenge, true);

  /* A challenge in the body alone is still a challenge (zambo.dev's shape: accepts[], no header). */
  const bodyOnly = recordRoute402({
    url: "https://zambo.example/paid",
    status: 402,
    headers: new Headers(),
    body: JSON.stringify({ x402Version: 2, accepts: [{ payTo: A, amount: "1" }] }),
  });
  assert.equal(bodyOnly.paymentChallenge, true);

  const not402 = recordRoute402({ url: "https://seller.example/free", status: 200 });
  assert.equal(not402.paymentChallenge, false);
  assert.equal(not402.xVercelError, null);
});
