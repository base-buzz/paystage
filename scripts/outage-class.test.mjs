#!/usr/bin/env node
/**
 * Tests for the #1627 outage class and its guard.
 *
 * The rules: a 5xx paid route with a serving root/discovery is an outage, never dead; a 402 re-probe
 * clears it; a root+discovery 404 is dead; and a host whose observatory lastCheck says 402 while its
 * latest probe is 502 is not live. These run the same functions the guard and the page read.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  DISCOVERY_FILES,
  OUTAGE_CLASSES,
  OUTAGE_STATEMENT,
  REPROBE_STATES,
  assertOutageClassRecord,
  classifyOutageHost,
  classifyOutageRecord,
  deriveLiveFlag,
  discoveryAllUp,
  liveFlagSentence,
  outageSentence,
  summarizeOutageClass,
} from "./lib/outage-class.mjs";
import { evaluateOutageClass, loadOutageClassSite } from "./check-outage-class.mjs";
import { readFileSync } from "node:fs";

const record = JSON.parse(readFileSync(new URL("../data/host-liveness/outage-themonexus-2026-12-18.json", import.meta.url), "utf8"));

const outageHost = (overrides = {}) => ({
  host: "terminal.themonexus.com",
  rootStatus: 200,
  discoveryStatus: 200,
  discovery: { "/llms.txt": 200, "/openapi.json": 200, "/.well-known/x402": 200 },
  paidRoute: { method: "GET", path: "/api/v1/agentpay/latest", status: 502, at: "2026-12-18T21:24:48.975Z" },
  first5xxDate: "2026-12-16",
  last402Date: "2026-12-14",
  origin: "187.77.71.153",
  payee: "CVWxHvN9MdWRGN6mEfDtUjmoypMtkTJX4mBRrhmhzKk2",
  ...overrides,
});

test("a 5xx paid route with root 200 and all three discovery files 200 is an outage, not dead", () => {
  const row = classifyOutageHost(outageHost());
  assert.equal(row.class, OUTAGE_CLASSES.OUTAGE);
  assert.equal(row.dead, false);
  assert.equal(row.notDead, true);
  assert.equal(row.live, false);
  assert.equal(row.liveFrom, "latest-probe");
  assert.equal(row.liveProbeStatus, 502);
  assert.equal(row.discoveryAllUp, true);
  assert.equal(row.origin, "187.77.71.153");
  assert.equal(row.payee, "CVWxHvN9MdWRGN6mEfDtUjmoypMtkTJX4mBRrhmhzKk2");
});

test("a root 403 with discovery 200 and a 502 paid route is still an outage", () => {
  const row = classifyOutageHost(outageHost({ host: "agentvet.themonexus.com", rootStatus: 403 }));
  assert.equal(row.class, OUTAGE_CLASSES.OUTAGE);
  assert.equal(row.dead, false);
});

test("a root-404 host with a serving discovery file and a 502 paid route is an outage", () => {
  const row = classifyOutageHost(
    outageHost({ host: "api.sevenfourone.studio", rootStatus: 404, discovery: { "/llms.txt": 404, "/openapi.json": 200, "/.well-known/x402": 200 } }),
  );
  assert.equal(row.class, OUTAGE_CLASSES.OUTAGE);
  assert.equal(row.dead, false);
  assert.equal(row.discoveryAllUp, false);
});

test("a 402 re-probe clears an outage and never makes it dead", () => {
  const row = classifyOutageHost(outageHost({ reprobe: { at: "2026-12-26T00:17:17.859Z", paidRouteStatus: 402, rootStatus: 200, discoveryStatus: 200 } }));
  assert.equal(row.class, OUTAGE_CLASSES.OUTAGE);
  assert.equal(row.reprobeState, REPROBE_STATES.CLEARED);
  assert.equal(row.dead, false);
  assert.equal(row.notDead, true);
});

test("a 5xx re-probe keeps the host an outage, never dead", () => {
  const row = classifyOutageHost(outageHost({ reprobe: { at: "2026-12-19T04:49:52.974Z", paidRouteStatus: 502, rootStatus: 200, discoveryStatus: 200 } }));
  assert.equal(row.reprobeState, REPROBE_STATES.STILL_OUTAGE);
  assert.equal(row.dead, false);
});

test("root and discovery both 404 is dead, never an outage", () => {
  const row = classifyOutageHost({
    host: "gone.example",
    rootStatus: 404,
    discoveryStatus: 404,
    discovery: { "/llms.txt": 404, "/openapi.json": 404, "/.well-known/x402": 404 },
    paidRoute: { status: 404 },
  });
  assert.equal(row.class, OUTAGE_CLASSES.DEAD);
  assert.equal(row.dead, true);
  assert.equal(row.notDead, false);
  assert.equal(row.live, false);
});

test("the live flag is the latest probe, and a stale lastCheck 402 is carried but not used", () => {
  const flag = deriveLiveFlag({
    latestProbeStatus: 502,
    latestProbeAt: "2026-12-18T21:24:48.975Z",
    observatoryLastCheck: { httpStatus: 402, at: "2026-12-07T21:17:37.407Z" },
  });
  assert.equal(flag.value, false);
  assert.equal(flag.from, "latest-probe");
  assert.equal(flag.observatoryLastCheck.httpStatus, 402);
  const row = classifyOutageHost(outageHost({ observatoryLastCheck: { httpStatus: 402, at: "2026-12-07T21:17:37.407Z" } }));
  assert.equal(row.live, false);
  assert.match(liveFlagSentence([row]), /terminal\.themonexus\.com's live flag comes from its paid-route probe \(502 on 2026-12-18\), not the 2026-12-07 lastCheck/);
});

test("discoveryAllUp needs every one of the three files at 200", () => {
  assert.equal(discoveryAllUp({ "/llms.txt": 200, "/openapi.json": 200, "/.well-known/x402": 200 }), true);
  assert.equal(discoveryAllUp({ "/llms.txt": 404, "/openapi.json": 200, "/.well-known/x402": 200 }), false);
  assert.equal(discoveryAllUp({ "/llms.txt": 200, "/openapi.json": 200 }), false);
  assert.equal(DISCOVERY_FILES.length, 3);
});

test("the committed record is six themonexus hosts, one origin, one payee, all outage and none dead", () => {
  const summary = assertOutageClassRecord(record);
  assert.equal(summary.hosts, 6);
  assert.equal(summary.outage, 6);
  assert.equal(summary.dead, 0);
  assert.equal(summary.originCount, 1);
  assert.equal(summary.payeeCount, 1);
  assert.equal(summary.origins[0], "187.77.71.153");
  assert.equal(summary.payees[0], "CVWxHvN9MdWRGN6mEfDtUjmoypMtkTJX4mBRrhmhzKk2");
  assert.equal(summary.first5xxDate, "2026-12-16");
  assert.equal(summary.last402Date, "2026-12-14");
  for (const host of ["agentvet", "basketprice", "botcheck", "regradar", "rentcheck", "terminal"]) {
    assert.ok(record.hosts.some((row) => row.host === `${host}.themonexus.com`), `${host} is not in the class`);
  }
  assert.equal(record.statement, OUTAGE_STATEMENT);
});

test("terminal.themonexus.com is not live: its 12-07 lastCheck 402 loses to its 502 probe", () => {
  const rows = classifyOutageRecord(record);
  const terminal = rows.find((row) => row.host === "terminal.themonexus.com");
  assert.equal(terminal.observatoryLastCheck.httpStatus, 402);
  assert.equal(terminal.observatoryLastCheck.at, "2026-12-07T21:17:37.407Z");
  assert.equal(terminal.liveProbeStatus, 502);
  assert.equal(terminal.live, false);
  assert.equal(terminal.liveFrom, "latest-probe");
});

test("the record's later re-probe is read, and a cleared host is not dead", () => {
  const rows = classifyOutageRecord(record);
  const summary = summarizeOutageClass(rows);
  const latest = record.reprobes.at(-1);
  assert.ok(latest.at >= "2026-12-19T04:49:52.974Z");
  assert.equal(summary.cleared + summary.stillOutage, 6);
  for (const row of rows) {
    if (row.reprobeState === REPROBE_STATES.CLEARED) assert.equal(row.dead, false);
  }
  assert.match(outageSentence(record), /outage/);
});

test("the guard passes on the committed tree", () => {
  const site = loadOutageClassSite();
  assert.deepEqual(evaluateOutageClass(site), []);
});
