import assert from "node:assert/strict";
import { test } from "node:test";

import { call, json, makeEnv } from "./helpers/env.mjs";

const IP_A = "203.0.113.10"; // 203.0.113.0/24
const IP_B = "203.0.113.11";
const IP_C = "203.0.113.12";
const IP_D = "203.0.113.13";
const IP_OTHER = "198.51.100.10"; // 198.51.100.0/24
const NOW = new Date("2026-12-30T10:00:00.000Z");

function trialFrom(env, ip, body = {}) {
  return call(env, "/v1/keys/trial", {
    method: "POST",
    headers: ip ? { "cf-connecting-ip": ip } : {},
    body,
  });
}

test("default limit is 3 keys per IP per day, then 429 with a Retry-After hint", async () => {
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => NOW });
  for (let i = 0; i < 3; i += 1) {
    const response = await trialFrom(env, IP_A);
    assert.equal(response.status, 201, `key ${i + 1} should be issued`);
  }

  const blocked = await trialFrom(env, IP_A);
  assert.equal(blocked.status, 429);
  const body = await json(blocked);
  assert.equal(body.error.code, "rate_limited");
  assert.equal(body.error.scope, "ip");
  assert.equal(body.error.limit, 3);
  assert.equal(body.error.retry_after_seconds, 14 * 60 * 60);
  assert.equal(body.error.retry_at, "2026-12-31T00:00:00.000Z");
  assert.equal(blocked.headers.get("retry-after"), String(14 * 60 * 60));
  assert.match(body.error.message, /3 keys per day/);

  // The refused request minted and stored nothing.
  assert.equal(env.RECORDSEAL_KEYS.map.size, 3);
});

test("the IP limit is per address: another network still gets keys", async () => {
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => NOW });
  for (let i = 0; i < 3; i += 1) assert.equal((await trialFrom(env, IP_A)).status, 201);
  assert.equal((await trialFrom(env, IP_A)).status, 429);
  assert.equal((await trialFrom(env, IP_OTHER)).status, 201);
});

test("the network limit (IPv4 /24) applies across different IPs in the same network", async () => {
  const env = makeEnv({
    RECORDSEAL_TRIAL_NOW: () => NOW,
    RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY: "10",
    RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY: "3",
  });
  for (const ip of [IP_A, IP_B, IP_C]) {
    assert.equal((await trialFrom(env, ip)).status, 201, `${ip} should get one key`);
  }

  const blocked = await trialFrom(env, IP_D);
  assert.equal(blocked.status, 429);
  const body = await json(blocked);
  assert.equal(body.error.code, "rate_limited");
  assert.equal(body.error.scope, "network");
  assert.equal(body.error.limit, 3);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(body.error.retry_at, "2026-12-31T00:00:00.000Z");

  // A different /24 is unaffected.
  assert.equal((await trialFrom(env, IP_OTHER)).status, 201);
});

test("the per-IP limit is configurable", async () => {
  const env = makeEnv({
    RECORDSEAL_TRIAL_NOW: () => NOW,
    RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY: "2",
    RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY: "10",
  });
  assert.equal((await trialFrom(env, IP_A)).status, 201);
  assert.equal((await trialFrom(env, IP_A)).status, 201);
  const blocked = await trialFrom(env, IP_A);
  assert.equal(blocked.status, 429);
  const body = await json(blocked);
  assert.equal(body.error.scope, "ip");
  assert.equal(body.error.limit, 2);
});

test("IPv6 addresses are limited per address and per /64 network, with canonical parsing", async () => {
  const env = makeEnv({
    RECORDSEAL_TRIAL_NOW: () => NOW,
    RECORDSEAL_TRIAL_KEYS_PER_IP_PER_DAY: "10",
    RECORDSEAL_TRIAL_KEYS_PER_NETWORK_PER_DAY: "3",
  });
  // The same IPv6 address in two textual forms counts once against the IP bucket.
  assert.equal((await trialFrom(env, "2001:db8:1:2::1")).status, 201);
  assert.equal((await trialFrom(env, "2001:0db8:0001:0002:0000:0000:0000:0001")).status, 201);
  assert.equal((await trialFrom(env, "2001:db8:1:2::2")).status, 201);

  const blocked = await trialFrom(env, "2001:db8:1:2::3");
  assert.equal(blocked.status, 429);
  const body = await json(blocked);
  assert.equal(body.error.scope, "network");
  assert.equal(body.error.limit, 3);

  // Another /64 is a different network.
  assert.equal((await trialFrom(env, "2001:db8:1:3::1")).status, 201);
});

test("the daily window resets at UTC midnight and the retry hint counts down", async () => {
  let now = new Date("2026-12-30T23:59:00.000Z");
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => now });
  for (let i = 0; i < 3; i += 1) assert.equal((await trialFrom(env, IP_A)).status, 201);

  const blocked = await trialFrom(env, IP_A);
  assert.equal(blocked.status, 429);
  assert.equal((await json(blocked)).error.retry_after_seconds, 60);

  now = new Date("2026-12-31T00:00:01.000Z");
  assert.equal((await trialFrom(env, IP_A)).status, 201);
});

test("concurrent trial requests cannot exceed the limit", async () => {
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => NOW });
  const responses = await Promise.all(Array.from({ length: 8 }, () => trialFrom(env, IP_A)));
  const issued = responses.filter((response) => response.status === 201);
  const refused = responses.filter((response) => response.status === 429);
  assert.equal(issued.length, 3);
  assert.equal(refused.length, 5);
  assert.equal(env.RECORDSEAL_KEYS.map.size, 3);
});

test("invalid requests are rejected before consuming quota", async () => {
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => NOW });
  for (let i = 0; i < 5; i += 1) {
    const bad = await trialFrom(env, IP_A, { email: "not-an-email" });
    assert.equal(bad.status, 400);
  }
  for (let i = 0; i < 3; i += 1) assert.equal((await trialFrom(env, IP_A)).status, 201);
  assert.equal((await trialFrom(env, IP_A)).status, 429);
});

test("X-Forwarded-For is used when CF-Connecting-IP is absent", async () => {
  const env = makeEnv({ RECORDSEAL_TRIAL_NOW: () => NOW });
  for (let i = 0; i < 3; i += 1) {
    const response = await call(env, "/v1/keys/trial", {
      method: "POST",
      headers: { "x-forwarded-for": `${IP_A}, 10.0.0.1` },
      body: {},
    });
    assert.equal(response.status, 201);
  }
  const blocked = await call(env, "/v1/keys/trial", {
    method: "POST",
    headers: { "x-forwarded-for": IP_A },
    body: {},
  });
  assert.equal(blocked.status, 429);
});
