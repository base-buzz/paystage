/**
 * The pure half of #795: the three states, the last status and the copy guard's data rules.
 *
 * The fixtures are local and cannot go down. A 402 with an amount is `confirmed`; a 402 without one,
 * a 200 and a 404 are `visited-unpriced`; a timeout / DNS / TLS failure is a *visit* that recorded no
 * status; and a host with no listed path stays `never-visited` rather than being called at its root.
 *
 *   node --test scripts/host-visits.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  VISIT_STATES,
  auditProviderVisits,
  classifyProbeFailure,
  deriveProviderVisits,
  parseObservatoryStatus,
  probeLastStatus,
} from "./lib/host-visits.mjs";

const listings = {
  generatedAt: "2026-11-30T00:00:00Z",
  listings: [
    {
      host: "probe-priced.example",
      live: false,
      checkedAt: null,
      cheapestUsd: 0.01,
      verifiedBy: null,
    },
    {
      host: "probe-200.example",
      live: false,
      checkedAt: null,
      cheapestUsd: 0.02,
      verifiedBy: null,
    },
    {
      host: "probe-timeout.example",
      live: false,
      checkedAt: null,
      cheapestUsd: 0.03,
      verifiedBy: null,
    },
    {
      host: "no-path.example",
      live: false,
      checkedAt: null,
      cheapestUsd: 0.04,
      verifiedBy: null,
    },
    {
      host: "observatory-confirmed.example",
      live: true,
      checkedAt: "2026-11-20T07:00:00Z",
      cheapestUsd: 0.05,
      verifiedBy: "valid x402 v2 terms",
    },
    {
      host: "observatory-unpriced.example",
      live: false,
      checkedAt: "2026-11-20T07:00:00Z",
      cheapestUsd: 0.06,
      verifiedBy: "HTTP 200 instead of 402",
    },
  ],
};

const probe = (overrides) => ({
  url: "https://listed.example/paid",
  method: "GET",
  status: 402,
  error: null,
  errorCode: null,
  outcome: "ok",
  challenge: { status: 402, amountsMicroUsd: [1000], source: "body" },
  readOn: "2026-12-06",
  ...overrides,
});

const capture = {
  id: "r137",
  sampledOn: "2026-12-06",
  source: { name: "fixture" },
  targets: [
    {
      host: "probe-priced.example",
      listedPath: { method: "GET", url: "https://probe-priced.example/paid", path: "/paid", source: "provider-resource" },
      probe: probe({ url: "https://probe-priced.example/paid" }),
    },
    {
      host: "probe-200.example",
      listedPath: { method: "GET", url: "https://probe-200.example/data", path: "/data", source: "provider-resource" },
      probe: probe({ url: "https://probe-200.example/data", status: 200, challenge: null }),
    },
    {
      host: "probe-timeout.example",
      listedPath: { method: "GET", url: "https://probe-timeout.example/paid", path: "/paid", source: "provider-resource" },
      probe: probe({
        url: "https://probe-timeout.example/paid",
        status: null,
        outcome: "timeout",
        error: "no answer within 8000 ms",
        challenge: null,
      }),
    },
    { host: "no-path.example", listedPath: null, page: null, probe: null },
  ],
};

test("the state vocabulary is exactly the three states", () => {
  assert.deepEqual(VISIT_STATES, ["confirmed", "visited-unpriced", "never-visited"]);
});

test("a readable 402 is confirmed; a 200, a 404 and a 402 without terms are visited-unpriced", () => {
  const record = deriveProviderVisits({ capture, listings });
  const byHost = Object.fromEntries(record.providers.map((row) => [row.host, row]));
  assert.equal(byHost["probe-priced.example"].visitState, "confirmed");
  assert.equal(byHost["probe-200.example"].visitState, "visited-unpriced");
  assert.equal(byHost["probe-200.example"].lastStatus.code, 200);
  assert.equal(byHost["probe-200.example"].lastStatus.url, "https://probe-200.example/data");
  assert.equal(byHost["observatory-confirmed.example"].visitState, "confirmed");
  assert.equal(byHost["observatory-unpriced.example"].visitState, "visited-unpriced");
  assert.equal(byHost["observatory-unpriced.example"].lastStatus.code, 200);
  assert.equal(byHost["observatory-unpriced.example"].lastStatus.url, null, "the observatory publishes no URL");
});

test("a failed probe is a visit, never never-visited, and keeps its failure kind", () => {
  const record = deriveProviderVisits({ capture, listings });
  const row = record.providers.find((provider) => provider.host === "probe-timeout.example");
  assert.equal(row.visitState, "visited-unpriced");
  assert.equal(row.lastStatus.kind, "timeout");
  assert.equal(row.lastStatus.code, null);
  assert.equal(row.lastStatus.date, "2026-12-06");
});

test("a host with no listed path stays never-visited, with a reason and no status", () => {
  const record = deriveProviderVisits({ capture, listings });
  const row = record.providers.find((provider) => provider.host === "no-path.example");
  assert.equal(row.visitState, "never-visited");
  assert.equal(row.lastStatus, null);
  assert.match(row.neverVisitedReason, /no path|no listed path/);
});

test("the three states close against the priced population", () => {
  const record = deriveProviderVisits({ capture, listings });
  const { priced, confirmed, visitedUnpriced, neverVisited, probed } = record.population;
  assert.equal(priced, 6);
  assert.equal(confirmed + visitedUnpriced + neverVisited, priced);
  assert.equal(probed, 3);
  assert.deepEqual(auditProviderVisits(record, capture, listings), []);
});

test("the audit refuses a record that collapses the states back into a boolean", () => {
  const record = deriveProviderVisits({ capture, listings });
  record.providers.find((row) => row.host === "no-path.example").visitState = "not-live";
  const problems = auditProviderVisits(record, capture, listings);
  assert.ok(problems.some((problem) => /expected one of/.test(problem)));
});

test("the audit refuses a never-visited host that carries a status", () => {
  const record = deriveProviderVisits({ capture, listings });
  const row = record.providers.find((provider) => provider.host === "no-path.example");
  row.lastStatus = { code: 404, url: null, date: "2026-12-06", kind: "http", note: null };
  const problems = auditProviderVisits(record, capture, listings);
  assert.ok(problems.some((problem) => /never-visited carries a last status/.test(problem)));
});

test("failure kinds stay apart: timeout, DNS, TLS, refused and HTTP", () => {
  assert.equal(classifyProbeFailure({ status: null, outcome: "timeout", error: "no answer within 8000 ms" }), "timeout");
  assert.equal(classifyProbeFailure({ status: null, outcome: "fetch_failure", error: "fetch failed", errorCode: "ENOTFOUND" }), "dns");
  assert.equal(
    classifyProbeFailure({ status: null, outcome: "fetch_failure", error: "fetch failed", errorCode: "ERR_TLS_CERT_ALTNAME_INVALID" }),
    "tls",
  );
  assert.equal(classifyProbeFailure({ status: null, outcome: "fetch_failure", error: "fetch failed", errorCode: "ECONNREFUSED" }), "network");
  assert.equal(classifyProbeFailure({ status: 404, outcome: "not_found", error: "HTTP 404 not found" }), "http");
});

test("a 402 without a readable amount is a status, not a price", () => {
  const status = probeLastStatus(probe({ status: 402, challenge: { status: 402, amountsMicroUsd: [], source: null } }));
  assert.equal(status.kind, "http");
  assert.equal(status.code, 402);
  assert.match(status.note, /without a readable amount/);
});

test("the observatory's verifiedBy keeps its own finding", () => {
  assert.equal(parseObservatoryStatus("valid x402 v1 terms").kind, "priced-402");
  assert.equal(parseObservatoryStatus("HTTP 404 instead of 402").code, 404);
  assert.equal(parseObservatoryStatus("timed out after 8000 ms").kind, "timeout");
  assert.equal(parseObservatoryStatus("getaddrinfo ENOTFOUND a.example").kind, "dns");
  assert.equal(parseObservatoryStatus("write EPROTO ssl/tls alert handshake failure").kind, "tls");
  assert.equal(parseObservatoryStatus("Parse Error: Header overflow").kind, "other");
});
