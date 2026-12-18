#!/usr/bin/env node
/**
 * Offline tests for the daily x402helper discovery check (#1321).
 * No socket is opened: fetch and sleep are injected, fixtures are in-memory Responses.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  APP_MARKER,
  MANIFEST_URL,
  DISCOVERY_URL,
  inspectManifestResponse,
  parse429Body,
  readEntries,
  runDailyCheck,
  validateEntries,
} from "./check-x402helper-discovery.mjs";

const NOW = Date.parse("2026-12-16T20:37:00.000Z");
const TODAY = "2026-12-16";

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const discoveryNoApp = () =>
  json(
    {
      status: "ok",
    // Echoes the query, which contains "paystage": the matcher must not count this.
    queries: [{ id: "q1", text: "paystage evaluate mcp payment" }],
    plan: [
      {
        step: 1,
        routes: [
          {
            routeId: "39a743:r3",
            route: {
              method: "GET",
              url: "https://x402helper.xyz/39a743/mpp/probe",
              price: 0.013,
              description: "Probes a payment gateway.",
            },
          },
        ],
      },
    ],
      meta: { routesConsidered: 1, routesRecommended: 1 },
    },
    200,
    {
      "RateLimit-Policy": "200;w=10",
      "RateLimit-Limit": "200",
      "RateLimit-Remaining": "199",
      "RateLimit-Reset": "10",
    },
  );

const manifestText = (generatedAt = "2026-11-25T16:59:52.095Z", extra = "") =>
  `{"generatedAt":"${generatedAt}","resources":[]${extra}}`;

const manifestNoApp = () =>
  new Response(manifestText("2026-11-25T16:59:52.095Z", ',"note":"x402 payment safety"'), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

const manifestWithApp = () =>
  new Response(manifestText("2026-12-17T01:00:00.000Z", ',"description":"PayStage evaluate_mcp_payment"'), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function tempLog() {
  const dir = mkdtempSync(join(tmpdir(), "x402helper-"));
  return { dir, path: join(dir, "x402helper-discovery.jsonl"), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("parse429Body reads until (epoch ms) and the rate-limit headers", () => {
  const until = NOW + 38 * 60 * 1000;
  const headers = new Headers({
    "RateLimit-Policy": "200;w=10",
    "RateLimit-Limit": "200",
    "RateLimit-Remaining": "0",
    "RateLimit-Reset": "10",
  });
  const parsed = parse429Body(
    JSON.stringify({ error: "banned", scope: "ip", until }),
    headers,
    NOW,
  );
  assert.equal(parsed.until, until);
  assert.equal(parsed.waitMs, 38 * 60 * 1000);
  assert.equal(parsed.error, "banned");
  assert.equal(parsed.scope, "ip");
  assert.equal(parsed.rateLimit.policy, "200;w=10");
  assert.equal(parsed.rateLimit.limit, 200);
  assert.equal(parsed.rateLimit.remaining, 0);
  assert.equal(parsed.rateLimit.reset, 10);
  assert.equal(parsed.untilIso, new Date(until).toISOString());
});

test("a 429 waits until `until` and makes at most one deferred attempt", async () => {
  const log = tempLog();
  const until = NOW + 60_000;
  const sleeps = [];
  const calls = [];
  let discoveryAttempts = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET" });
    if (url === DISCOVERY_URL) {
      discoveryAttempts += 1;
      if (discoveryAttempts === 1) {
        return json({ error: "banned", scope: "ip", until }, 429, {
          "RateLimit-Policy": "200;w=10",
          "RateLimit-Limit": "200",
          "RateLimit-Remaining": "0",
          "RateLimit-Reset": "10",
        });
      }
      return discoveryNoApp();
    }
    if (url === MANIFEST_URL) return manifestNoApp();
    throw new Error(`unexpected URL ${url}`);
  };
  try {
    const result = await runDailyCheck({
      statePath: log.path,
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now: () => NOW,
      log: () => {},
    });
    assert.equal(result.skipped, false);
    // No immediate retry: the only wait is the 60 s the 429 named, then exactly one retry.
    assert.deepEqual(sleeps, [60_000]);
    assert.equal(discoveryAttempts, 2);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [`POST ${DISCOVERY_URL}`, `POST ${DISCOVERY_URL}`, `GET ${MANIFEST_URL}`],
    );
    const entry = readEntries(log.path)[0];
    assert.equal(entry.date, TODAY);
    assert.equal(entry.inDiscovery, false);
    assert.equal(entry.manifestContainsApp, false);
    assert.equal(entry.rateLimitEvents.length, 1);
    assert.equal(entry.rateLimitEvents[0].status, 429);
    assert.equal(entry.rateLimitEvents[0].until, until);
    assert.equal(entry.rateLimitEvents[0].waitMs, 60_000);
    assert.equal(entry.rateLimitEvents[0].rateLimit.policy, "200;w=10");
    assert.equal(entry.rateLimit.discovery.remaining, 199);
    assert.equal(entry.rateLimit.manifest.policy, null);
  } finally {
    log.cleanup();
  }
});

test("a 429 with no until or reset is recorded and never retried", async () => {
  const log = tempLog();
  const sleeps = [];
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return json({ error: "banned", scope: "ip" }, 429);
  };
  try {
    const result = await runDailyCheck({
      statePath: log.path,
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now: () => NOW,
      log: () => {},
    });
    assert.equal(result.skipped, false);
    assert.equal(calls, 1, "no retry without an instructed wait");
    assert.deepEqual(sleeps, []);
    const entry = readEntries(log.path)[0];
    assert.equal(entry.inDiscovery, null);
    assert.equal(entry.manifestContainsApp, null);
    assert.equal(entry.rateLimitEvents.length, 1);
    assert.equal(entry.rateLimitEvents[0].waitMs, null);
  } finally {
    log.cleanup();
  }
});

test("one dated line exists per day and a same-day rerun sends no request", async () => {
  const log = tempLog();
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    if (url === DISCOVERY_URL) return discoveryNoApp();
    if (url === MANIFEST_URL) return manifestNoApp();
    throw new Error(`unexpected URL ${url}`);
  };
  try {
    const first = await runDailyCheck({ statePath: log.path, fetchImpl, now: () => NOW, log: () => {} });
    assert.equal(first.skipped, false);
    assert.equal(calls, 2);

    const second = await runDailyCheck({
      statePath: log.path,
      fetchImpl,
      now: () => NOW + 3_600_000, // still the same UTC date
      log: () => {},
    });
    assert.equal(second.skipped, true);
    assert.equal(second.reason, "already-checked-today");
    assert.equal(calls, 2, "the second run made no network request");

    const lines = readFileSync(log.path, "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0]);
    assert.equal(entry.date, TODAY);
    assert.equal(entry.inDiscovery, false);
    assert.equal(entry.manifestContainsApp, false);
    assert.equal(entry.query, "paystage evaluate mcp payment");
    assert.deepEqual(entry.firstAppearance, { discovery: null, manifest: null });
  } finally {
    log.cleanup();
  }
});

test("the echoed query is not mistaken for a returned route", async () => {
  const log = tempLog();
  const fetchImpl = async (url) => (url === DISCOVERY_URL ? discoveryNoApp() : manifestNoApp());
  try {
    const result = await runDailyCheck({ statePath: log.path, fetchImpl, now: () => NOW, log: () => {} });
    assert.equal(result.entry.inDiscovery, false);
    assert.equal(result.entry.routesConsidered, 1);
    assert.deepEqual(result.entry.matchedRoutes, []);
  } finally {
    log.cleanup();
  }
});

test("first appearance date is recorded, and a changed manifest generatedAt marks a rebuild", async () => {
  const log = tempLog();
  writeFileSync(
    log.path,
    `${JSON.stringify({
      date: "2026-12-16",
      checkedAt: "2026-12-16T20:37:00.000Z",
      query: "paystage evaluate mcp payment",
      inDiscovery: false,
      discoveryStatus: 200,
      routesConsidered: 5,
      matchedRoutes: [],
      manifestContainsApp: false,
      manifestStatus: 200,
      manifestGeneratedAt: "2026-11-25T16:59:52.095Z",
      manifestBytes: 101422584,
      manifestRebuilt: null,
      firstAppearance: { discovery: null, manifest: null },
      rateLimit: { discovery: null, manifest: null },
      rateLimitEvents: [],
      waitedForPrior429Ms: 0,
      errors: [],
    })}\n`,
    "utf8",
  );
  const manifest = manifestWithApp();
  const fetchImpl = async (url) => {
    if (url === DISCOVERY_URL) {
      return json({
        status: "ok",
        queries: [{ text: "paystage evaluate mcp payment" }],
        plan: [
          {
            routes: [
              {
                routeId: "abc123:r1",
                route: {
                  method: "POST",
                  url: "https://x402helper.xyz/abc123/v1/evaluate_mcp_payment",
                  price: 0.002,
                  description: "Evaluate an x402 challenge against the caller's policy.",
                },
              },
            ],
          },
        ],
        meta: { routesConsidered: 1 },
      });
    }
    if (url === MANIFEST_URL) return manifest;
    throw new Error(`unexpected URL ${url}`);
  };
  try {
    const result = await runDailyCheck({
      statePath: log.path,
      fetchImpl,
      now: () => Date.parse("2026-12-17T20:37:00.000Z"),
      log: () => {},
    });
    const entry = result.entry;
    assert.equal(entry.date, "2026-12-17");
    assert.equal(entry.inDiscovery, true);
    assert.equal(entry.manifestContainsApp, true);
    assert.deepEqual(entry.firstAppearance, { discovery: "2026-12-17", manifest: "2026-12-17" });
    assert.equal(entry.manifestGeneratedAt, "2026-12-17T01:00:00.000Z");
    assert.equal(entry.manifestRebuilt, true);
    assert.equal(entry.matchedRoutes.length, 1);
    assert.equal(entry.matchedRoutes[0].routeId, "abc123:r1");
    const entries = readEntries(log.path);
    assert.equal(entries.length, 2);
    assert.deepEqual(validateEntries(entries), []);
  } finally {
    log.cleanup();
  }
});

test("the manifest grep finds the marker across a streamed chunk boundary", async () => {
  const generated = '{"generatedAt":"2026-11-25T16:59:52.095Z","resources":[';
  const middle = '{"description":"our PaY';
  const tail = 'StAgE route"}]}';
  const chunks = [generated + middle, tail];
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  const response = new Response(stream, { status: 200 });
  const result = await inspectManifestResponse(response, APP_MARKER);
  assert.equal(result.containsApp, true);
  assert.equal(result.markerOccurrences, 1);
  assert.equal(result.generatedAt, "2026-11-25T16:59:52.095Z");
  assert.equal(result.bytes, Buffer.byteLength(chunks.join(""), "utf8"));
});

test("validateEntries rejects duplicate dates and a firstAppearance that contradicts history", () => {
  const base = {
    date: "2026-12-16",
    inDiscovery: false,
    manifestContainsApp: false,
    firstAppearance: { discovery: null, manifest: null },
  };
  const duplicate = validateEntries([base, { ...base }]);
  assert.ok(duplicate.some((p) => /duplicate date/.test(p)));

  const wrongFirst = validateEntries([
    { ...base, date: "2026-12-16", inDiscovery: true, firstAppearance: { discovery: null, manifest: null } },
  ]);
  assert.ok(wrongFirst.some((p) => /firstAppearance\.discovery/.test(p)));
});
