/**
 * #1298: x402-list.com capture rules, offline.
 *
 * Fixtures inject `fetchJson`, so the walker is exercised with no socket: an exact walk passes, a
 * partial page fails the walk, a moving total fails, a licence/attribution change fails, and the
 * request budget refuses before the next page. Normalisation, the host census diff, the status
 * field (carried as a status, never a liveness claim) and the snapshot proof are pinned.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ASSESSMENT_EXCLUDED_FAMILIES,
  ASSESSMENT_FAMILIES,
  ASSESSMENT_NOTE,
  AssessmentError,
  PartialPageError,
  ProvenanceError,
  RequestBudgetError,
  SourceUnreachableError,
  TotalChangedError,
  X402_LIST_ATTRIBUTION,
  buildX402ListSnapshot,
  censusFromInputs,
  deriveCensusDiff,
  deriveHosts,
  deriveSummaryFromSnapshot,
  diffOutsideCensus,
  normalizeService,
  pageUrl,
  seriesLineFromSummary,
  walkX402List,
} from "./lib/x402-list.mjs";

const PROVENANCE = {
  license: "CC-BY-4.0",
  attribution_required: true,
  attribution: "Data: x402-list.com (CC BY 4.0)",
  cite_as: "https://x402-list.com/api/v1/services",
  source: "https://x402-list.com",
};

function rawAssessment(n, { tractionStatus = "measured", volume = 0, tx = 0 } = {}) {
  const measured = tractionStatus === "measured";
  return {
    compliance_grade: n % 3 === 0 ? "C" : "A",
    compliance_passed: 14,
    compliance_total: 14,
    compliance_failed_checks: [],
    compliance_staleness: { probe_failing: false, last_success_at: "2026-12-15T00:00:00.000Z", envelope_captured_at: "2026-12-15T00:00:00.000Z" },
    reliability_uptime_30d: 99.5,
    response_p95_ms: 110,
    price_usd: 0.01,
    category_percentile: 40,
    price_stability: 1,
    price_max_usd: 0.01,
    category_percentile_max: 20,
    endpoint_count: 3,
    distinct_price_count: 1,
    risk_level: "clean",
    capability_tags: null,
    // AI-labelled synthesis — must never be stored as a measured family.
    summary: "AI-written synthesis that must be dropped",
    traction: {
      status: tractionStatus,
      volume_usd_30d: measured ? volume : 0,
      tx_count_30d: measured ? tx : 0,
      unique_buyers_30d: measured ? 1 : 0,
      last_settlement_at: measured ? "2026-12-14T00:00:00.000Z" : null,
      top_buyer_share_30d: measured ? 1 : 0,
      top_3_buyers_share_30d: measured ? 1 : 0,
      concentrated_volume: false,
      trend_7d_vs_30d: null,
      shared_payout: false,
      shared_with: 0,
      measured_networks: measured ? ["eip155:8453"] : [],
      first_settlement_at: measured ? "2026-12-01T00:00:00.000Z" : null,
      volume_usd_all_time: measured ? volume : 0,
      tx_count_all_time: measured ? tx : 0,
      median_settlement_usd_30d: null,
      max_settlement_usd_30d: null,
      settled_via: [],
      settled_via_detail: [],
      shared_with_services: [],
      pro_quota_share: 1,
      caveat: "Conservative undercount.",
      all_time_caveat: "All-time is floored at the start of our harvest window.",
    },
    updated_at: "2026-12-15T00:10:00.000Z",
  };
}

function rawService(n, { host = `api${n}.example.com`, website = null, status = "online", assessment = {} } = {}) {
  return {
    slug: `svc-${n}`,
    name: `Service ${n}`,
    description: `Service ${n} description`,
    base_url: `https://${host}`,
    website_url: website,
    category: "Data",
    source: "submitted",
    status,
    verified: n % 2 === 0,
    payment_ready: true,
    endpoint_count: 3,
    min_price_usd: 0.01,
    networks: ["BSE"],
    networks_caip2: ["eip155:8453"],
    uptime_24h: 100,
    avg_response_time_ms: 120,
    last_checked_at: "2026-12-15T00:00:00.000Z",
    created_at: "2026-12-01T00:00:00.000Z",
    assessment: rawAssessment(n, assessment),
  };
}

function pagesOf(total, rows, perPage, provenance = PROVENANCE) {
  const calls = [];
  const fetchJson = async (url, { page, perPage: pageSize }) => {
    calls.push({ url, page, perPage: pageSize });
    const start = (page - 1) * pageSize;
    return {
      data: rows.slice(start, start + pageSize),
      meta: {
        total,
        page,
        per_page: pageSize,
        total_pages: Math.ceil(total / pageSize),
        traction_data_as_of: "2026-12-15T09:01:00.673Z",
        traction_data_stale: false,
      },
      provenance,
    };
  };
  return { fetchJson, calls };
}

test("an exact walk fetches only pages, paced, and honours the shared budget", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawService(i + 1));
  const { fetchJson, calls } = pagesOf(250, rows, 100);
  const sleeps = [];
  const budget = { used: 0, max: 10 };
  const walk = await walkX402List({
    fetchJson,
    budget,
    perPage: 100,
    delayMs: 50,
    sleep: async (ms) => sleeps.push(ms),
  });
  assert.equal(walk.complete, true);
  assert.equal(walk.total, 250);
  assert.equal(walk.rawRows.length, 250);
  assert.equal(walk.pages.length, 3);
  assert.equal(calls.length, 3, "one request per page, never per row");
  assert.deepEqual(calls.map((call) => call.page), [1, 2, 3]);
  assert.equal(calls[0].url, pageUrl("https://x402-list.com/api/v1/services", { page: 1, perPage: 100 }));
  assert.equal(budget.used, 3);
  assert.deepEqual(sleeps, [50, 50]);
  assert.equal(walk.provenance.attribution, X402_LIST_ATTRIBUTION);
});

test("a partial page fails the walk, not a snapshot", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawService(i + 1));
  const fetchJson = async (url, { page, perPage }) => {
    const start = (page - 1) * perPage;
    const slice = page === 2 ? rows.slice(start, start + 40) : rows.slice(start, start + perPage);
    return {
      data: slice,
      meta: { total: 250, page, per_page: perPage, total_pages: 3 },
      provenance: PROVENANCE,
    };
  };
  await assert.rejects(
    () => walkX402List({ fetchJson, budget: { used: 0, max: 10 }, perPage: 100, delayMs: 0 }),
    (error) => {
      assert.ok(error instanceof PartialPageError);
      assert.equal(error.page, 2);
      assert.equal(error.expected, 100);
      assert.equal(error.got, 40);
      return true;
    },
  );
});

test("a total that moves mid-walk fails the run", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawService(i + 1));
  let page = 0;
  const fetchJson = async (url, { page: pageNo, perPage }) => {
    const total = page++ === 0 ? 250 : 249;
    const start = (pageNo - 1) * perPage;
    return {
      data: rows.slice(start, start + perPage),
      meta: { total, page: pageNo, per_page: perPage, total_pages: Math.ceil(total / perPage) },
      provenance: PROVENANCE,
    };
  };
  await assert.rejects(
    () => walkX402List({ fetchJson, budget: { used: 0, max: 10 }, perPage: 100, delayMs: 0 }),
    TotalChangedError,
  );
});

test("changed licence or attribution fails the run loudly", async () => {
  const rows = [rawService(1)];
  for (const [label, provenance] of [
    ["licence", { ...PROVENANCE, license: "CC-BY-SA-4.0" }],
    ["attribution_required", { ...PROVENANCE, attribution_required: false }],
    ["attribution", { ...PROVENANCE, attribution: "Data: someone else" }],
    ["cite_as", { ...PROVENANCE, cite_as: "https://example.com/api" }],
  ]) {
    const { fetchJson } = pagesOf(1, rows, 100, provenance);
    await assert.rejects(
      () => walkX402List({ fetchJson, budget: { used: 0, max: 10 }, perPage: 100, delayMs: 0 }),
      (error) => {
        assert.ok(error instanceof ProvenanceError, `expected ProvenanceError for ${label}`);
        assert.match(error.message, /x402-list/);
        return true;
      },
    );
  }
});

test("an unreachable page rejects with status, byte count and attempts", async () => {
  const fetchJson = async () => {
    throw new SourceUnreachableError({
      url: "https://x402-list.com/api/v1/services?per_page=100&page=1",
      status: 503,
      bytes: 0,
      outcome: "fetch_failure",
      attempts: 4,
      error: "HTTP 503",
    });
  };
  await assert.rejects(
    () => walkX402List({ fetchJson, budget: { used: 0, max: 30 }, delayMs: 0 }),
    (error) => {
      assert.ok(error instanceof SourceUnreachableError);
      assert.match(error.message, /UNREACHABLE/);
      assert.equal(error.status, 503);
      assert.equal(error.attempts, 4);
      return true;
    },
  );
});

test("the request budget refuses a walk that would exceed it", async () => {
  const rows = Array.from({ length: 250 }, (_, i) => rawService(i + 1));
  const { fetchJson, calls } = pagesOf(250, rows, 100);
  const budget = { used: 0, max: 2 };
  await assert.rejects(
    () => walkX402List({ fetchJson, budget, perPage: 100, delayMs: 0 }),
    (error) => {
      assert.ok(error instanceof RequestBudgetError);
      assert.equal(error.max, 2);
      return true;
    },
  );
  assert.equal(calls.length, 1, "the walk stops after the first page when the remaining budget cannot finish it");
  assert.equal(budget.used, 1);
});

test("normalisation keeps both URL hosts, the verbatim status and the x402-list source", () => {
  const raw = rawService(1, { host: "API1.EXAMPLE.COM", website: "https://www.example.org/home", status: "degraded" });
  const row = normalizeService(raw, { fetchedAt: "2026-12-15T00:00:00.000Z" });
  assert.deepEqual(row.hosts, ["api1.example.com", "www.example.org"]);
  assert.equal(row.status, "degraded");
  assert.equal(row.statusSource, "x402-list.com");
  assert.equal(row.listedSource, "submitted");
  assert.deepEqual(row.source, ["x402-list"]);
  assert.equal(row.endpointCount, 3);
  assert.equal(row.fetchedAt, "2026-12-15T00:00:00.000Z");
  assert.equal(Object.hasOwn(row, "live"), false, "a third-party status must not become a live flag");
  assert.equal(Object.hasOwn(row, "alive"), false);

  const hosts = deriveHosts([
    row,
    normalizeService(rawService(2, { host: "api1.example.com", status: "offline" }), { fetchedAt: "2026-12-15T00:00:00.000Z" }),
  ]);
  const host = hosts.find((entry) => entry.host === "api1.example.com");
  assert.deepEqual(host.source, ["x402-list"]);
  assert.equal(host.serviceCount, 2);
  assert.deepEqual(host.statuses, { degraded: 1, offline: 1 });
  assert.equal(host.endpointCount, 6);
  assert.equal(Object.hasOwn(host, "live"), false);
});

test("the five list-exposed assessment families carry source x402-list and the read date; synthesis is not stored", () => {
  const row = normalizeService(rawService(1), { fetchedAt: "2026-12-15T10:21:17.186Z" });
  const assessment = row.assessment;
  assert.ok(assessment, "assessment must be stored on the row");
  assert.deepEqual(assessment.families, [...ASSESSMENT_FAMILIES]);
  assert.deepEqual(assessment.families, ["reliability", "compliance", "economics", "risk", "traction"]);
  assert.deepEqual(assessment.excludedFamilies, [...ASSESSMENT_EXCLUDED_FAMILIES]);
  assert.equal(assessment.note, ASSESSMENT_NOTE);
  for (const family of ["reliability", "compliance", "economics", "risk", "traction"]) {
    assert.equal(assessment[family].source, "x402-list", `${family} source`);
    assert.equal(assessment[family].readAt, "2026-12-15T10:21:17.186Z", `${family} readAt`);
    assert.equal(assessment[family].readDate, "2026-12-15", `${family} readDate`);
  }
  assert.equal(assessment.reliability.uptime30d, 99.5);
  assert.equal(assessment.compliance.grade, "A");
  assert.equal(assessment.economics.priceUsd, 0.01);
  assert.equal(assessment.risk.level, "clean");
  assert.match(assessment.risk.note, /not a PayStage verdict/i);
  assert.equal(assessment.synthesis, undefined, "synthesis is not stored as a measured family");
  assert.equal(assessment.summary, undefined, "AI summary is not stored as a measured family");
  assert.equal(assessment.site, undefined, "site is not stored without the metered detail read");
  assert.equal(assessment.domain, undefined, "domain is not stored without the metered detail read");
});

test("an unmeasured traction status is stored as its status and never as zero", () => {
  for (const status of ["no-payto", "unmeasured-network", "unresponsive"]) {
    const row = normalizeService(rawService(2, { assessment: { tractionStatus: status, volume: 0, tx: 0 } }), {
      fetchedAt: "2026-12-15T10:21:17.186Z",
    });
    const traction = row.assessment.traction;
    assert.equal(traction.status, status);
    assert.equal(traction.measured, false);
    for (const field of ["volumeUsd30d", "txCount30d", "uniqueBuyers30d", "volumeUsdAllTime", "txCountAllTime", "proQuotaShare"]) {
      assert.equal(traction[field], null, `${status} ${field} must be null, never zero`);
    }
  }
  const measured = normalizeService(rawService(3, { assessment: { tractionStatus: "measured", volume: 0, tx: 0 } }), {
    fetchedAt: "2026-12-15T10:21:17.186Z",
  }).assessment.traction;
  assert.equal(measured.status, "measured");
  assert.equal(measured.measured, true);
  assert.equal(measured.volumeUsd30d, 0, "a measured zero is a real measured zero");
  assert.equal(measured.txCount30d, 0);
});

test("a list row missing an assessment family fails the capture loudly", () => {
  const withoutTraction = rawService(1);
  delete withoutTraction.assessment.traction;
  assert.throws(
    () => normalizeService(withoutTraction, { fetchedAt: "2026-12-15T00:00:00.000Z" }),
    (error) => error instanceof AssessmentError && /traction/.test(error.message),
  );
  const withoutAssessment = rawService(2);
  delete withoutAssessment.assessment;
  assert.throws(
    () => normalizeService(withoutAssessment, { fetchedAt: "2026-12-15T00:00:00.000Z" }),
    (error) => error instanceof AssessmentError && /missing/.test(error.message),
  );
});

test("the census diff names the hosts outside the census and keeps the source tag on every host", () => {
  const services = ["a.example.com", "b.example.com", "C.EXAMPLE.COM"].map((host, i) =>
    normalizeService(rawService(i + 1, { host }), { fetchedAt: "2026-12-15T00:00:00.000Z" }),
  );
  const hosts = deriveHosts(services);
  const census = censusFromInputs({
    censusDoc: { schema: "paystage-census-hosts/v1", at: "2026-12-15", hosts: ["a.example.com"] },
    hostSource: "data/x402-list/census-hosts-2026-12-15.json",
  });
  const diff = deriveCensusDiff(hosts, census);
  assert.equal(diff.hosts, 1);
  assert.equal(diff.hostsInCensus, 1);
  assert.equal(diff.hostsOutsideCensus, 2);
  assert.deepEqual(diff.outsideCensus, ["b.example.com", "c.example.com"]);
  for (const row of hosts) assert.deepEqual(row.source, ["x402-list"]);
});

test("a snapshot closes its proof, re-derives its summary and diffs the outside-census list", () => {
  const rows = [rawService(1, { host: "a.example.com" }), rawService(2, { host: "b.example.com", status: "offline" })];
  const { fetchJson } = pagesOf(2, rows, 100);
  return walkX402List({ fetchJson, budget: { used: 0, max: 10 }, perPage: 100, delayMs: 0 }).then((walk) => {
    const census = censusFromInputs({
      censusDoc: { schema: "paystage-census-hosts/v1", at: "2026-12-15", hosts: ["a.example.com"] },
      hostSource: "data/x402-list/census-hosts-2026-12-15.json",
    });
    const snapshot = buildX402ListSnapshot({ at: "2026-12-15", fetchedAt: "2026-12-15T00:00:00.000Z", walk, census });
    assert.equal(snapshot.sourceTotal, 2);
    assert.equal(snapshot.fetched, 2);
    assert.equal(snapshot.complete, true);
    assert.equal(snapshot.attribution, X402_LIST_ATTRIBUTION);
    assert.equal(snapshot.census.hostsOutsideCensus, 1);
    assert.deepEqual(snapshot.census.outsideCensus, ["b.example.com"]);
    assert.equal(snapshot.diff.previousAt, null);
    assert.match(snapshot.diff.note, /baseline/);

    const summary = deriveSummaryFromSnapshot(snapshot, census);
    assert.equal(summary.counts.services, 2);
    assert.equal(summary.counts.endpoints, 6);
    assert.equal(summary.counts.hosts, 2);
    assert.deepEqual(summary.counts.status, { offline: 1, online: 1 });
    assert.equal(summary.attribution, X402_LIST_ATTRIBUTION);
    assert.equal(summary.assessmentNote, ASSESSMENT_NOTE);
    assert.equal(summary.assessments.source, "x402-list");
    assert.equal(summary.assessments.servicesWithAssessment, 2);
    assert.equal(summary.assessments.readAt, "2026-12-15T00:00:00.000Z");
    assert.deepEqual(summary.assessments.tractionStatuses, { measured: 2 });
    assert.deepEqual(summary.outsideCensus, ["b.example.com"]);
    for (const host of summary.hosts) assert.ok(host.source.includes("x402-list"));
    assert.match(summary.statusNote, /not a liveness/i);

    const line = seriesLineFromSummary(summary);
    assert.equal(line.attribution, X402_LIST_ATTRIBUTION);
    assert.equal(line.license, "CC-BY-4.0");
    assert.equal(line.services, 2);
    assert.equal(line.census.hostsOutsideCensus, 1);

    const nextDiff = diffOutsideCensus(snapshot.census.outsideCensus, ["b.example.com", "c.example.com"], "2026-12-15");
    assert.deepEqual(nextDiff.added, ["c.example.com"]);
    assert.deepEqual(nextDiff.removed, []);
  });
});
