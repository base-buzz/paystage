/**
 * #790 / R132 — the reader reads both x402 versions, and the three named findings stay separate.
 *
 * Offline fixtures only: a stored body, a stored header and the `fetchRecorded` fields that produced
 * it. No test opens a socket. The point is not that a happy path parses; it is that a v1 challenge
 * is not reported as "no price", a page-listed 404 is not reported as a price failure, and an
 * unparseable v2 answer is its own class rather than a bucket called `failed`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHALLENGE_CLASSES,
  READER_CLASSES,
  X402_VERSIONS,
  challengeVersionOf,
  classifyChallenge,
  readChallenge,
  summariseChallenges,
} from "./lib/challenge-reader.mjs";

/** R132's actual v1 payload: the price is in maxAmountRequired, and the network is the v1 bare label. */
const V1_BODY = JSON.stringify({
  x402Version: 1,
  error: "X-PAYMENT header is required",
  accepts: [
    {
      scheme: "exact",
      network: "base",
      maxAmountRequired: "10000",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: "0x66FA000000000000000000000000000000000001",
      resource: "https://pay.lnpay.ai/resource",
      maxTimeoutSeconds: 60,
    },
  ],
});

const V2_BODY = JSON.stringify({
  x402Version: 2,
  accepts: [
    {
      scheme: "exact",
      network: "eip155:8453",
      amount: "20000",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: "0x6600000000000000000000000000000000000002",
      resource: "https://example.test/paid",
    },
  ],
});

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const headersWith = (value) => new Headers({ "payment-required": value });

test("#790: a v1 body challenge parses with version 1 and its maxAmountRequired amount", () => {
  const challenge = readChallenge({ body: V1_BODY, headers: null });
  assert.equal(challenge.version, 1);
  assert.equal(challenge.source, "body");
  assert.equal(challenge.accepts.length, 1);
  assert.equal(challenge.accepts[0].amountField, "maxAmountRequired");
  assert.equal(challenge.accepts[0].maxAmountRequired, "10000");
  assert.equal(challenge.accepts[0].network, "base");

  const result = classifyChallenge({ status: 402, outcome: "ok" }, challenge);
  assert.equal(result.class, CHALLENGE_CLASSES.READABLE);
  assert.equal(result.version, 1);
});

test("#790: a v2 header challenge parses with version 2 even when the body is empty", () => {
  const challenge = readChallenge({ body: "", headers: headersWith(b64(V2_BODY)) });
  assert.equal(challenge.version, 2);
  assert.equal(challenge.source, "header");
  assert.equal(challenge.accepts[0].amountField, "amount");
  assert.equal(classifyChallenge({ status: 402, outcome: "ok" }, challenge).version, 2);
});

test("#790: a v2 body challenge parses with version 2", () => {
  const challenge = readChallenge({ body: V2_BODY, headers: null });
  assert.equal(challenge.version, 2);
  assert.equal(challenge.source, "body");
  assert.equal(classifyChallenge({ status: 402, outcome: "ok" }, challenge).class, CHALLENGE_CLASSES.READABLE);
});

test("#790: a page-listed 404 is stale_path, never a price failure", () => {
  const challenge = readChallenge({ body: "not found", headers: null });
  const result = classifyChallenge({ status: 404, outcome: "not_found" }, challenge, { listed: true });
  assert.equal(result.class, CHALLENGE_CLASSES.STALE_PATH);
  assert.notEqual(result.class, "failed");
  assert.notEqual(result.class, CHALLENGE_CLASSES.PARSE_FAILURE);
});

test("#790: an unparseable v2 402 is parse_failure, and nothing is called failed", () => {
  const broken = JSON.stringify({ x402Version: 2, accepts: [{ scheme: "exact" }] });
  const challenge = readChallenge({ body: broken, headers: null });
  const result = classifyChallenge({ status: 402, outcome: "fetch_failure" }, challenge);
  assert.equal(result.class, CHALLENGE_CLASSES.PARSE_FAILURE);
  for (const value of Object.values(CHALLENGE_CLASSES)) assert.notEqual(value, "failed");
  for (const value of Object.values(CHALLENGE_CLASSES)) assert.notEqual(value, "price_failure");
});

test("#790: the three reader classes are readable, stale_path and parse_failure", () => {
  assert.deepEqual(READER_CLASSES, ["readable", "stale_path", "parse_failure"]);
  assert.deepEqual(X402_VERSIONS, [1, 2]);
});

test("#790: the R132 split is 51 readable v2 + 1 readable v1 + 8 unreadable, and it closes", () => {
  const rows = [];
  const readable = (version) => ({ challengeClass: "readable", x402Version: version });
  for (let i = 0; i < 51; i += 1) rows.push(readable(2));
  rows.push(readable(1));
  for (let i = 0; i < 3; i += 1) rows.push({ challengeClass: "wrong_state", x402Version: null });
  for (let i = 0; i < 3; i += 1) rows.push({ challengeClass: "stale_path", x402Version: null });
  for (let i = 0; i < 2; i += 1) rows.push({ challengeClass: "unreachable", x402Version: null });

  const split = summariseChallenges(rows);
  assert.equal(split.sampled, 60);
  assert.equal(split.readable, 52);
  assert.equal(split.v2, 51);
  assert.equal(split.v1, 1);
  assert.equal(split.unreadable, 8);
  assert.equal(split.stale_path, 3);
  assert.equal(split.parse_failure, 0);
  assert.equal(split.unreachable, 2);
  assert.equal(split.wrong_state, 3);
  assert.equal(split.readable + split.unreadable, split.sampled);
  assert.equal("failed" in split, false);
  assert.equal("price_failure" in split, false);
});

test("#790: a version is inferred from the field names only when it is not stated", () => {
  assert.equal(challengeVersionOf({ accepts: [{ maxAmountRequired: "1" }] }), 1);
  assert.equal(challengeVersionOf({ accepts: [{ amount: "1" }] }), 2);
  assert.equal(challengeVersionOf({ accepts: [{ scheme: "exact" }] }), null, "no version is guessed as 2");
  assert.equal(challengeVersionOf({ x402Version: 2, accepts: [{ maxAmountRequired: "1" }] }), 2, "the seller's field wins");
});

test("#790: a v1 challenge with a top-level maxAmountRequired is read, not called empty", () => {
  const challenge = readChallenge({
    body: JSON.stringify({ maxAmountRequired: "10000", network: "base", payTo: "0xabc" }),
    headers: null,
  });
  assert.equal(challenge.version, 1);
  assert.equal(challenge.accepts.length, 1);
  assert.equal(challenge.accepts[0].maxAmountRequired, "10000");
  assert.equal(classifyChallenge({ status: 402, outcome: "ok" }, challenge).class, CHALLENGE_CLASSES.READABLE);
});
