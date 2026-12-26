/**
 * Capture, normalise and join x402-list.com's public service list (#1298).
 *
 * The source is a third-party directory under CC BY 4.0. Its API publishes 1,770 services across
 * 18 pages of 100, with `endpoint_count` per service (14,951 endpoints in total on 2026-12-15).
 * Two rules matter more than the counts:
 *
 *  - **Attribution is part of the payload.** Every page must publish the CC BY 4.0 provenance block
 *    and the capture refuses to write anything if the licence or attribution changes. The exact
 *    attribution string travels in the snapshot, the generated summary and the series line.
 *  - **`status` is x402-list.com's own status field, not a liveness claim.** The values (`online`,
 *    `offline`, `degraded`) are carried verbatim as `status` with `statusSource: "x402-list.com"`;
 *    no row acquires a `live` or `alive` flag of ours.
 *
 * A page walk must close against `meta.total` and `meta.total_pages`: a short page, a moving total
 * or a page count that disagrees fails the whole run. Tests inject `fetchJson`, so no test opens
 * a socket.
 */

export const X402_LIST_SCHEMA = "paystage-x402-list/v1";
export const SUMMARY_SCHEMA = "paystage-x402-list-summary/v1";
export const SERIES_SCHEMA = "paystage-x402-list-series/v1";
export const CENSUS_HOSTS_SCHEMA = "paystage-census-hosts/v1";
export const AGREEMENT_SCHEMA = "paystage-x402-list-agreement/v1";
export const TRACTION_SCHEMA = "paystage-x402-list-traction/v1";
export const SETTLEMENT_SCHEMA = "paystage-x402-list-settlement/v1";

export const X402_LIST_SOURCE = Object.freeze({
  name: "x402-list.com",
  site: "https://x402-list.com",
  url: "https://x402-list.com/api/v1/services",
  license: "CC-BY-4.0",
  attributionRequired: true,
  attribution: "Data: x402-list.com (CC BY 4.0)",
  citeAs: "https://x402-list.com/api/v1/services",
});

export const X402_LIST_ATTRIBUTION = X402_LIST_SOURCE.attribution;
export const X402_LIST_LICENSE = X402_LIST_SOURCE.license;
export const X402_LIST_HOST_SOURCE = "x402-list";
export const DEFAULT_PER_PAGE = 100;

/** The sentence shared by snapshot, summary and any page that ever renders these rows. */
export const UNITS_SENTENCE =
  "A service is one x402-list.com listing; its endpoints count is the source's own endpoint_count, " +
  "not a count of routes observed by PayStage; a host is a hostname taken from the service's base_url " +
  "or website_url; status is x402-list.com's own status field, not a liveness or payment claim.";

export const STATUS_NOTE =
  "status is x402-list.com's own third-party status field, carried as published; it is not a liveness or payment claim by PayStage.";

export const ASSESSMENT_NOTE =
  "x402-list.com's five list-exposed assessment families (reliability, compliance, economics, risk, traction) are stored with source x402-list and the read date. synthesis/summary is AI-labelled and not stored as a measured family; site and domain require the metered detail record and are not fetched. risk 'clean' is x402-list.com's own flag, not a PayStage verdict; an unmeasured traction status carries null measures, never zero.";

export const ASSESSMENT_FAMILIES = Object.freeze(["reliability", "compliance", "economics", "risk", "traction"]);
export const ASSESSMENT_EXCLUDED_FAMILIES = Object.freeze(["synthesis"]);

/** Traction measures that must stay null (never zero) while the traction status is not `measured`. */
export const TRACTION_MEASURE_FIELDS = Object.freeze([
  "volumeUsd30d",
  "txCount30d",
  "uniqueBuyers30d",
  "topBuyerShare30d",
  "top3BuyersShare30d",
  "concentratedVolume",
  "trend7dVs30d",
  "proQuotaShare",
  "volumeUsdAllTime",
  "txCountAllTime",
  "medianSettlementUsd30d",
  "maxSettlementUsd30d",
]);

export class X402ListError extends Error {
  constructor(name, message, details = {}) {
    super(message);
    this.name = name;
    Object.assign(this, details);
  }
}

export class PartialPageError extends X402ListError {
  constructor({ page, expected, got, total, url }) {
    super(
      "PartialPageError",
      `x402-list: PARTIAL PAGE ${page} — expected ${expected} of ${total} row(s), got ${got} from ${url}; refusing the run`,
      { page, expected, got, total, url },
    );
  }
}

export class PartialWalkError extends X402ListError {
  constructor({ fetched, total, url }) {
    super(
      "PartialWalkError",
      `x402-list: PARTIAL WALK — fetched ${fetched} of ${total} row(s) from ${url}; refusing a short read`,
      { fetched, total, url },
    );
  }
}

export class MissingTotalError extends X402ListError {
  constructor({ url, field }) {
    super("MissingTotalError", `x402-list: ${url} publishes no usable meta.${field}`, { url, field });
  }
}

export class TotalChangedError extends X402ListError {
  constructor({ first, seen, url }) {
    super(
      "TotalChangedError",
      `x402-list: meta.total moved mid-walk (${first} then ${seen}) from ${url}; refusing pages computed against the first total`,
      { first, seen, url },
    );
  }
}

export class PageCountError extends X402ListError {
  constructor({ total, perPage, totalPages, expected, url }) {
    super(
      "PageCountError",
      `x402-list: meta.total_pages is ${totalPages} but meta.total ${total} at ${perPage}/page needs ${expected} from ${url}`,
      { total, perPage, totalPages, expected, url },
    );
  }
}

export class ProvenanceError extends X402ListError {
  constructor({ message, url, provenance }) {
    super("ProvenanceError", `x402-list: ${message} from ${url}`, { url, provenance });
  }
}

export class RequestBudgetError extends X402ListError {
  constructor({ used, max, needed, url }) {
    super(
      "RequestBudgetError",
      `x402-list: REQUEST BUDGET — ${needed} request(s) needed, budget allows ${Math.max(0, max - used)} of ${max} total from ${url}`,
      { used, max, needed, url },
    );
  }
}

export class AssessmentError extends X402ListError {
  constructor({ slug, message, field, raw }) {
    super("AssessmentError", `x402-list: assessment ${message} on ${slug ?? "unknown service"}`, { slug, field, raw });
  }
}

export class SourceUnreachableError extends X402ListError {
  constructor({ url, status, bytes, outcome, attempts, error }) {
    const statusText = status === null || status === undefined ? "no HTTP status" : `HTTP ${status}`;
    super(
      "SourceUnreachableError",
      `x402-list.com is UNREACHABLE — ${url} answered ${statusText}, ${Number.isFinite(bytes) ? bytes : 0} byte(s), ${outcome ?? "fetch_failure"} after ${attempts ?? 0} attempt(s)${error ? ` (${error})` : ""}`,
      { url, status, bytes, outcome, attempts, error },
    );
  }
}

/** Build one page URL without dropping existing query parameters. */
export function pageUrl(url, { page, perPage = DEFAULT_PER_PAGE }) {
  const target = new URL(url);
  target.searchParams.set("per_page", String(perPage));
  target.searchParams.set("page", String(page));
  return target.toString();
}

const isCount = (value) => Number.isInteger(value) && value >= 0;
const text = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

function normalizeProvenance(raw, url) {
  if (raw === null || typeof raw !== "object") {
    throw new ProvenanceError({ message: "the page carries no provenance block", url, provenance: raw });
  }
  const licenseRaw = text(raw.license);
  const license = licenseRaw ? licenseRaw.replace(/[\s_]+/g, "-").toUpperCase() : null;
  if (license !== "CC-BY-4.0") {
    throw new ProvenanceError({
      message: `licence is ${JSON.stringify(raw.license ?? null)}, expected CC-BY-4.0`,
      url,
      provenance: raw,
    });
  }
  if (raw.attribution_required !== true) {
    throw new ProvenanceError({
      message: "provenance.attribution_required is not true — refusing to store data whose attribution term changed",
      url,
      provenance: raw,
    });
  }
  const attribution = text(raw.attribution);
  if (!attribution || !/x402-list\.com/i.test(attribution) || !/CC BY 4\.0/i.test(attribution)) {
    throw new ProvenanceError({
      message: `provenance.attribution is ${JSON.stringify(raw.attribution ?? null)}, expected it to name x402-list.com and CC BY 4.0`,
      url,
      provenance: raw,
    });
  }
  const citeAs = text(raw.cite_as) ?? text(raw.source);
  if (!citeAs || !/x402-list\.com/i.test(citeAs)) {
    throw new ProvenanceError({
      message: `provenance.cite_as is ${JSON.stringify(raw.cite_as ?? null)}, expected a URL on x402-list.com`,
      url,
      provenance: raw,
    });
  }
  return {
    license: "CC-BY-4.0",
    attributionRequired: true,
    attribution,
    citeAs,
    source: text(raw.source) ?? X402_LIST_SOURCE.site,
  };
}

/**
 * Walk every page of the x402-list service list, checking each page against `meta.total`,
 * `meta.total_pages` and the CC BY 4.0 provenance block. One request per page, paced, under a
 * shared budget. A short page, a moving total or a licence change throws a named error.
 */
export async function walkX402List({
  fetchJson,
  url = X402_LIST_SOURCE.url,
  budget = { used: 0, max: 30 },
  perPage = DEFAULT_PER_PAGE,
  delayMs = 500,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  maxPages = 100,
} = {}) {
  if (typeof fetchJson !== "function") throw new TypeError("x402-list: fetchJson must be a function");
  if (!isCount(perPage) || perPage <= 0) throw new TypeError("x402-list: perPage must be a positive integer");
  if (!Number.isInteger(budget.max) || budget.max < 1) throw new TypeError("x402-list: budget.max must be a positive integer");
  if (!isCount(budget.used)) throw new TypeError("x402-list: budget.used must be a non-negative integer");

  const rawRows = [];
  const pages = [];
  let total = null;
  let totalPages = null;
  let provenance = null;
  let tractionDataAsOf = null;
  let tractionDataStale = null;
  let page = 1;
  let requests = 0;

  while (true) {
    if (page > maxPages) {
      throw new X402ListError("PageCapError", `x402-list: page cap of ${maxPages} reached at page ${page}`, { page, maxPages });
    }
    if (pages.length > 0 && delayMs > 0) await sleep(delayMs);
    if (budget.used + 1 > budget.max) {
      throw new RequestBudgetError({ used: budget.used, max: budget.max, needed: 1, url: pageUrl(url, { page, perPage }) });
    }
    const target = pageUrl(url, { page, perPage });
    budget.used += 1;
    requests += 1;
    const body = await fetchJson(target, { page, perPage });

    if (!body || typeof body !== "object") {
      throw new PartialPageError({ page, expected: 0, got: 0, total: total ?? 0, url: target });
    }
    const reportedTotal = Number(body.meta?.total);
    if (!Number.isFinite(reportedTotal) || reportedTotal < 0 || !Number.isInteger(reportedTotal)) {
      throw new MissingTotalError({ url: target, field: "total" });
    }
    total = total === null ? reportedTotal : total;
    if (reportedTotal !== total) throw new TotalChangedError({ first: total, seen: reportedTotal, url: target });

    const reportedPerPage = Number(body.meta?.per_page);
    if (!Number.isInteger(reportedPerPage) || reportedPerPage <= 0) {
      throw new MissingTotalError({ url: target, field: "per_page" });
    }
    if (reportedPerPage !== perPage) {
      throw new X402ListError(
        "PageSizeError",
        `x402-list: page ${page} reports per_page ${reportedPerPage}, walked with ${perPage} from ${target}`,
        { page, reportedPerPage, perPage, url: target },
      );
    }
    const reportedPages = Number(body.meta?.total_pages);
    if (!Number.isInteger(reportedPages) || reportedPages < 1) {
      throw new MissingTotalError({ url: target, field: "total_pages" });
    }
    const expectedPages = Math.ceil(total / perPage);
    if (reportedPages !== expectedPages) {
      throw new PageCountError({ total, perPage, totalPages: reportedPages, expected: expectedPages, url: target });
    }
    totalPages = totalPages === null ? reportedPages : totalPages;
    if (reportedPages !== totalPages) {
      throw new TotalChangedError({ first: totalPages, seen: reportedPages, url: target });
    }
    if (Number.isInteger(Number(body.meta?.page)) && Number(body.meta.page) !== page) {
      throw new X402ListError("PageOrderError", `x402-list: asked for page ${page}, response says page ${body.meta.page}`, {
        page,
        reportedPage: body.meta.page,
        url: target,
      });
    }
    if (pages.length === 0) {
      // Before spending the rest of the walk: does the whole walk fit the budget?
      if (totalPages > budget.max) {
        throw new RequestBudgetError({ used: budget.used - 1, max: budget.max, needed: totalPages, url: target });
      }
      tractionDataAsOf = text(body.meta?.traction_data_as_of);
      tractionDataStale = typeof body.meta?.traction_data_stale === "boolean" ? body.meta.traction_data_stale : null;
    }

    const pageProvenance = normalizeProvenance(body.provenance, target);
    if (provenance === null) provenance = pageProvenance;
    else if (
      pageProvenance.license !== provenance.license ||
      pageProvenance.attribution !== provenance.attribution ||
      pageProvenance.attributionRequired !== provenance.attributionRequired
    ) {
      throw new ProvenanceError({
        message: `provenance changed mid-walk on page ${page}: ${JSON.stringify(pageProvenance)} vs ${JSON.stringify(provenance)}`,
        url: target,
        provenance: body.provenance,
      });
    }

    const rows = body.data;
    if (!Array.isArray(rows)) {
      throw new PartialPageError({ page, expected: 0, got: 0, total, url: target });
    }
    const offset = (page - 1) * perPage;
    const expected = Math.min(perPage, Math.max(0, total - offset));
    if (rows.length !== expected) {
      throw new PartialPageError({ page, expected, got: rows.length, total, url: target });
    }
    rawRows.push(...rows);
    pages.push({
      page,
      perPage,
      rows: rows.length,
      total,
      url: target,
      fetchedAt: new Date().toISOString(),
    });

    if (page * perPage >= total) break;
    page += 1;
  }

  if (rawRows.length !== total) {
    throw new PartialWalkError({ fetched: rawRows.length, total, url });
  }
  return {
    total,
    perPage,
    totalPages,
    rawRows,
    pages,
    requests,
    complete: true,
    provenance,
    tractionDataAsOf,
    tractionDataStale,
  };
}

function hostOf(url) {
  if (typeof url !== "string" || url.trim() === "") return null;
  try {
    const parsed = new URL(url.trim());
    if (!/^https?:$/.test(parsed.protocol)) return null;
    return parsed.hostname ? parsed.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

const finiteOrNull = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const integerOrNull = (value) => (Number.isInteger(value) && value >= 0 ? value : null);
const recordOrNull = (value) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, entry]))
    : null;

/**
 * Normalise the five list-exposed assessment families x402-list.com attaches to each list row.
 * Reliability, compliance, economics, risk and traction are stored with `source: "x402-list"`
 * and the read date. `synthesis`/`summary` is AI-labelled and deliberately dropped rather than
 * stored as a measured family; site and domain live only in the metered detail record and are
 * not fetched here. An unmeasured traction status (no-payto / unmeasured-network / unresponsive)
 * keeps its `status` and stores every measure as null — never zero.
 */
export function normalizeAssessment(raw, { slug, fetchedAt } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AssessmentError({ slug, message: "block is missing from the service list row", raw: raw ?? null });
  }
  const readAt = text(fetchedAt);
  if (!readAt || !/^\d{4}-\d{2}-\d{2}T/.test(readAt)) {
    throw new AssessmentError({ slug, message: "has no ISO read date to store with its families", field: "fetchedAt", raw: null });
  }
  const readDate = readAt.slice(0, 10);
  const basis = { source: X402_LIST_HOST_SOURCE, readAt, readDate };

  const tractionRaw = raw.traction;
  if (!tractionRaw || typeof tractionRaw !== "object" || Array.isArray(tractionRaw)) {
    throw new AssessmentError({ slug, message: "is missing its traction family", field: "traction", raw: raw.traction ?? null });
  }
  const tractionStatus = text(tractionRaw.status);
  if (!tractionStatus) {
    throw new AssessmentError({ slug, message: "has a traction family with no status", field: "traction.status", raw: tractionRaw });
  }
  const tractionMeasured = tractionStatus === "measured";
  const measure = (value) => (tractionMeasured ? finiteOrNull(value) : null);

  const complianceStaleness = recordOrNull(raw.compliance_staleness);

  return {
    note: ASSESSMENT_NOTE,
    families: [...ASSESSMENT_FAMILIES],
    excludedFamilies: [...ASSESSMENT_EXCLUDED_FAMILIES],
    reliability: {
      ...basis,
      uptime30d: finiteOrNull(raw.reliability_uptime_30d),
      responseP95Ms: finiteOrNull(raw.response_p95_ms),
    },
    compliance: {
      ...basis,
      grade: text(raw.compliance_grade) ?? "unknown",
      passed: integerOrNull(raw.compliance_passed),
      total: integerOrNull(raw.compliance_total),
      failedChecks: Array.isArray(raw.compliance_failed_checks) ? raw.compliance_failed_checks.map(String) : [],
      staleness: complianceStaleness,
    },
    economics: {
      ...basis,
      priceUsd: finiteOrNull(raw.price_usd),
      categoryPercentile: finiteOrNull(raw.category_percentile),
      priceStability: finiteOrNull(raw.price_stability),
      priceMaxUsd: finiteOrNull(raw.price_max_usd),
      categoryPercentileMax: finiteOrNull(raw.category_percentile_max),
      endpointCount: integerOrNull(raw.endpoint_count),
      distinctPriceCount: integerOrNull(raw.distinct_price_count),
    },
    risk: {
      ...basis,
      level: text(raw.risk_level) ?? "unknown",
      note: "x402-list.com's own risk_level flag, carried as the directory's status, not a PayStage verdict.",
    },
    traction: {
      ...basis,
      status: tractionStatus,
      measured: tractionMeasured,
      volumeUsd30d: measure(tractionRaw.volume_usd_30d),
      txCount30d: measure(tractionRaw.tx_count_30d),
      uniqueBuyers30d: measure(tractionRaw.unique_buyers_30d),
      lastSettlementAt: text(tractionRaw.last_settlement_at),
      topBuyerShare30d: measure(tractionRaw.top_buyer_share_30d),
      top3BuyersShare30d: measure(tractionRaw.top_3_buyers_share_30d),
      concentratedVolume: tractionMeasured ? (typeof tractionRaw.concentrated_volume === "boolean" ? tractionRaw.concentrated_volume : null) : null,
      trend7dVs30d: measure(tractionRaw.trend_7d_vs_30d),
      sharedPayout: typeof tractionRaw.shared_payout === "boolean" ? tractionRaw.shared_payout : null,
      sharedWith: integerOrNull(tractionRaw.shared_with),
      measuredNetworks: Array.isArray(tractionRaw.measured_networks) ? tractionRaw.measured_networks.map(String) : [],
      firstSettlementAt: text(tractionRaw.first_settlement_at),
      volumeUsdAllTime: measure(tractionRaw.volume_usd_all_time),
      txCountAllTime: measure(tractionRaw.tx_count_all_time),
      medianSettlementUsd30d: measure(tractionRaw.median_settlement_usd_30d),
      maxSettlementUsd30d: measure(tractionRaw.max_settlement_usd_30d),
      settledVia: Array.isArray(tractionRaw.settled_via) ? tractionRaw.settled_via.map(String) : [],
      sharedWithServices: Array.isArray(tractionRaw.shared_with_services) ? tractionRaw.shared_with_services.map(String) : [],
      proQuotaShare: measure(tractionRaw.pro_quota_share),
      caveat: text(tractionRaw.caveat),
      allTimeCaveat: text(tractionRaw.all_time_caveat),
    },
  };
}

/** One list row -> the compact service record. Status is carried verbatim, never mapped to liveness. */
export function normalizeService(raw, { fetchedAt } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("x402-list: service row is not an object");
  const baseUrl = text(raw.base_url);
  const websiteUrl = text(raw.website_url);
  const hosts = [...new Set([hostOf(baseUrl), hostOf(websiteUrl)].filter(Boolean))].sort();
  const status = text(raw.status);
  return {
    slug: text(raw.slug),
    name: text(raw.name),
    description: typeof raw.description === "string" ? raw.description : "",
    baseUrl,
    websiteUrl,
    hosts,
    category: text(raw.category),
    /** x402-list.com's own status field, verbatim. Never a PayStage liveness claim. */
    status,
    statusSource: "x402-list.com",
    verified: raw.verified === true,
    paymentReady: raw.payment_ready === true,
    endpointCount: Number.isInteger(raw.endpoint_count) && raw.endpoint_count >= 0 ? raw.endpoint_count : null,
    minPriceUsd: Number.isFinite(raw.min_price_usd) ? raw.min_price_usd : null,
    networks: Array.isArray(raw.networks) ? raw.networks.map(String) : [],
    networksCaip2: Array.isArray(raw.networks_caip2) ? raw.networks_caip2.map(String) : [],
    uptime24h: Number.isFinite(raw.uptime_24h) ? raw.uptime_24h : null,
    avgResponseTimeMs: Number.isFinite(raw.avg_response_time_ms) ? raw.avg_response_time_ms : null,
    lastCheckedAt: text(raw.last_checked_at),
    createdAt: text(raw.created_at),
    /** x402-list.com's own listing source (`submitted`, `imported`, …), kept apart from our source tag. */
    listedSource: text(raw.source),
    /** Our provenance tag; every row carries it and every host row's `source` includes it. */
    source: [X402_LIST_HOST_SOURCE],
    fetchedAt: text(fetchedAt),
    /** Five list-exposed assessment families, sourced and dated; synthesis is not stored. */
    assessment: normalizeAssessment(raw.assessment, { slug: text(raw.slug), fetchedAt }),
  };
}

const sortedKeys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a.localeCompare(b)));

/** Aggregate one row per host from the service rows. Every host row's `source` includes `x402-list`. */
export function deriveHosts(services) {
  const map = new Map();
  for (const service of services) {
    for (const host of service.hosts ?? []) {
      const key = String(host).trim().toLowerCase();
      if (!key) continue;
      const row =
        map.get(key) ??
        {
          host: key,
          source: [X402_LIST_HOST_SOURCE],
          serviceSlugs: [],
          statuses: {},
          endpointCount: 0,
          verifiedServices: 0,
          lastCheckedAt: null,
        };
      if (service.slug && !row.serviceSlugs.includes(service.slug)) row.serviceSlugs.push(service.slug);
      const status = service.status ?? "unknown";
      row.statuses[status] = (row.statuses[status] ?? 0) + 1;
      if (Number.isInteger(service.endpointCount)) row.endpointCount += service.endpointCount;
      if (service.verified === true) row.verifiedServices += 1;
      if (service.lastCheckedAt && (!row.lastCheckedAt || service.lastCheckedAt > row.lastCheckedAt)) {
        row.lastCheckedAt = service.lastCheckedAt;
      }
      map.set(key, row);
    }
  }
  return [...map.values()]
    .map((row) => ({
      ...row,
      serviceSlugs: [...row.serviceSlugs].sort(),
      serviceCount: row.serviceSlugs.length,
      statuses: sortedKeys(row.statuses),
    }))
    .sort((a, b) => a.host.localeCompare(b.host));
}

/** Load a dated census host list (our compact file or a providers capture with `rows[]`). */
export function censusFromInputs({ censusDoc, hostSource } = {}) {
  if (!censusDoc) throw new TypeError("x402-list: census input is required");
  const rawHosts = Array.isArray(censusDoc.hosts)
    ? censusDoc.hosts
    : Array.isArray(censusDoc.rows)
      ? censusDoc.rows.map((row) => row?.host)
      : Array.isArray(censusDoc)
        ? censusDoc
        : null;
  if (!rawHosts) throw new TypeError("x402-list: census input has no hosts[] or rows[]");
  const hosts = new Set(
    rawHosts
      .map((value) => String(typeof value === "object" && value !== null ? value.host ?? "" : value ?? "").trim().toLowerCase())
      .filter(Boolean),
  );
  if (hosts.size === 0) throw new Error("x402-list: the census host set is empty — refusing a join without a denominator");
  return {
    at: censusDoc.at ?? null,
    source: censusDoc.source ?? null,
    snapshot: censusDoc.snapshot ?? null,
    hostSource: hostSource ?? null,
    hosts,
  };
}

/** The hosts outside the census, as a sorted list plus the counts. */
export function deriveCensusDiff(hosts, census) {
  const censusHosts = new Set([...(census?.hosts ?? [])].map((host) => String(host).trim().toLowerCase()));
  const inside = [];
  const outside = [];
  for (const row of hosts) {
    const host = String(row.host).trim().toLowerCase();
    if (!host) continue;
    if (censusHosts.has(host)) inside.push(host);
    else outside.push(host);
  }
  inside.sort();
  outside.sort();
  return {
    at: census?.at ?? null,
    source: census?.source ?? null,
    snapshot: census?.snapshot ?? null,
    hostSource: census?.hostSource ?? null,
    hosts: censusHosts.size,
    hostsInCensus: inside.length,
    hostsOutsideCensus: outside.length,
    outsideCensus: outside,
  };
}

/** Day-over-day diff of the hosts outside the census. A first capture is an explicit baseline. */
export function diffOutsideCensus(previousOutside, currentOutside, previousAt = null) {
  if (!Array.isArray(previousOutside)) {
    return { previousAt: null, added: [], removed: [], note: "baseline — no previous snapshot to diff against" };
  }
  const previous = new Set(previousOutside);
  const current = new Set(currentOutside);
  return {
    previousAt,
    added: currentOutside.filter((host) => !previous.has(host)),
    removed: previousOutside.filter((host) => !current.has(host)),
    note: null,
  };
}

/** Build the dated snapshot envelope from a verified walk and the dated census input. */
export function buildX402ListSnapshot({ at, fetchedAt, walk, census }) {
  if (!walk || walk.complete !== true || !Array.isArray(walk.rawRows)) {
    throw new PartialWalkError({ fetched: walk?.rawRows?.length ?? 0, total: walk?.total ?? 0, url: walk?.url ?? X402_LIST_SOURCE.url });
  }
  if (walk.rawRows.length !== walk.total) {
    throw new PartialWalkError({ fetched: walk.rawRows.length, total: walk.total, url: X402_LIST_SOURCE.url });
  }
  if (!walk.provenance || walk.provenance.license !== "CC-BY-4.0" || walk.provenance.attributionRequired !== true) {
    throw new ProvenanceError({ message: "the walk carries no CC BY 4.0 provenance", url: X402_LIST_SOURCE.url, provenance: walk.provenance });
  }
  const normalized = walk.rawRows.map((row) => normalizeService(row, { fetchedAt }));
  const seen = new Map();
  const services = [];
  let duplicatesDropped = 0;
  for (const [index, service] of normalized.entries()) {
    const key = service.slug ?? `__row_${index}`;
    if (seen.has(key)) {
      duplicatesDropped += 1;
      continue;
    }
    seen.set(key, service);
    services.push(service);
  }
  const hosts = deriveHosts(services);
  const censusDiff = deriveCensusDiff(hosts, census);
  return {
    schema: X402_LIST_SCHEMA,
    at,
    fetchedAt,
    source: {
      name: X402_LIST_SOURCE.name,
      site: X402_LIST_SOURCE.site,
      url: X402_LIST_SOURCE.url,
      pages: walk.pages.length,
      license: "CC-BY-4.0",
      attributionRequired: true,
      attribution: walk.provenance.attribution,
      citeAs: walk.provenance.citeAs,
    },
    attribution: walk.provenance.attribution,
    license: "CC-BY-4.0",
    sourceTotal: walk.total,
    fetched: walk.rawRows.length,
    complete: true,
    meta: {
      total: walk.total,
      perPage: walk.perPage,
      totalPages: walk.totalPages,
      tractionDataAsOf: walk.tractionDataAsOf ?? null,
      tractionDataStale: walk.tractionDataStale ?? null,
    },
    units: UNITS_SENTENCE,
    statusNote: STATUS_NOTE,
    assessmentNote: ASSESSMENT_NOTE,
    census: censusDiff,
    diff: diffOutsideCensus(null, censusDiff.outsideCensus),
    pages: walk.pages,
    duplicatesDropped,
    hosts,
    services,
  };
}

/** Attach the day-over-day outside-census diff computed against the previous dated snapshot. */
export function withOutsideCensusDiff(snapshot, previousSnapshot) {
  const previousOutside = previousSnapshot?.census?.outsideCensus ?? null;
  return {
    ...snapshot,
    diff: diffOutsideCensus(previousOutside, snapshot.census?.outsideCensus ?? [], previousSnapshot?.at ?? null),
  };
}

const countBy = (rows, keyOf) => {
  const counts = {};
  for (const row of rows) {
    const key = keyOf(row);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return sortedKeys(counts);
};

/**
 * Phrases the x402-list copy must never claim (#1691): independent verification (unless denied
 * as "not/never independent verification"), "confirms", the stale "1,811 measured" count, and
 * audit figures typed into source instead of read from the generated snapshot.
 */
export function copyGuardProblems(text, label = "copy") {
  const problems = [];
  const value = String(text ?? "");
  const scrubbed = value.replace(/\b(?:not|never)\s+independent\s+verification\b/gi, "");
  if (/\bindependent\s+verification\b/i.test(scrubbed)) {
    problems.push(`${label}: claims "independent verification" without the "second observation, not ..." denial`);
  }
  if (/\bconfirms?\b/i.test(value)) {
    problems.push(`${label}: uses "confirms" — x402-list is a second observation, not a confirmation`);
  }
  if (/\b1,?811\s+measured\b/i.test(value)) {
    problems.push(`${label}: quotes "1,811 measured" — no current x402-list count is 1,811 measured`);
  }
  if (/\b1,157\b|\b1,169\b|\b1,809\b|\b1,849\b|\b20\.3%|\b97\.8%|\b18\s+of\s+20\b/.test(value)) {
    problems.push(`${label}: types an agreement audit figure that must come from the generated snapshot`);
  }
  if (/\$?347,?584|\$?398,?646|\b35\.0%|\b64\.7%|\b72\.7%|\b205,?161|\b24,?940|\b95\.6%|\b639,?216|\b2,096,237|\b2,114,080|\$1,?840\b/.test(value)) {
    problems.push(`${label}: types an R656 traction figure that must come from the generated snapshot`);
  }
  if (/\$?386,?979|\$?2,562,?775|\b15\.1%|\b18\.3%|\b21\.2%\b/.test(value)) {
    problems.push(`${label}: types an R551 settlement-share figure that must come from the generated snapshot`);
  }
  if (/\blike-for-like\b/i.test(value)) {
    problems.push(`${label}: presents x402-list traction as like-for-like with our Base-USDC count`);
  }
  return problems;
}

const round1 = (value) => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);
const isInt = (value) => Number.isInteger(value) && value >= 0;

/**
 * Normalise the dated agreement audit input (#1691) into the block stored in the generated
 * summary. The audit is our join of the x402-list snapshot to our 402 host census plus the
 * sampled live-402 price checks; every published share is derived from the raw buckets/probes
 * here, never typed in a page.
 */
export function normalizeAgreement(raw, snapshot = null) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("x402-list: agreement input is not an object");
  }
  if (raw.schema !== AGREEMENT_SCHEMA) {
    throw new Error(`x402-list: agreement schema is ${String(raw.schema)}, expected ${AGREEMENT_SCHEMA}`);
  }
  if (typeof raw.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.at)) {
    throw new Error("x402-list: agreement input has no YYYY-MM-DD at date");
  }
  const b = raw.buckets;
  if (!b || typeof b !== "object") throw new Error("x402-list: agreement input has no buckets");
  for (const key of ["inCensus", "our402Ready", "our402NotReady", "nullCheckedReady", "not402Ready", "notInCensusReady"]) {
    if (!isInt(b[key])) throw new Error(`x402-list: agreement bucket ${key} is ${JSON.stringify(b[key])}, expected a non-negative integer`);
  }
  const overlap = b.our402Ready + b.our402NotReady;
  if (overlap <= 0) throw new Error("x402-list: agreement has no 402 overlap denominator");
  const agreeSharePct = round1((b.our402Ready / overlap) * 100);
  const probes = Array.isArray(raw.priceProbes) ? raw.priceProbes : null;
  if (!probes || probes.length === 0) throw new Error("x402-list: agreement input has no priceProbes");
  const normalizedProbes = probes.map((probe) => {
    if (!probe || typeof probe.slug !== "string" || !Number.isFinite(probe.listMinUsd)) {
      throw new Error(`x402-list: agreement price probe is malformed: ${JSON.stringify(probe)}`);
    }
    const probeUsd = Number.isFinite(probe.probeUsd) ? probe.probeUsd : null;
    return {
      slug: probe.slug,
      listMinUsd: probe.listMinUsd,
      probeUsd,
      ...(probeUsd === null ? {} : { differenceUsd: Math.round((probeUsd - probe.listMinUsd) * 1e9) / 1e9 }),
      ...(probeUsd !== null && probe.listMinUsd > 0 && probeUsd > probe.listMinUsd
        ? { percentHigher: round1(((probeUsd / probe.listMinUsd) - 1) * 100) }
        : {}),
      ...(probe.error ? { error: String(probe.error) } : {}),
    };
  });
  const exact = normalizedProbes.filter((probe) => probe.probeUsd !== null && probe.probeUsd === probe.listMinUsd).length;
  const higherAtProbe = normalizedProbes
    .filter((probe) => probe.probeUsd !== null && probe.probeUsd > probe.listMinUsd)
    .map((probe) => ({ slug: probe.slug, listMinUsd: probe.listMinUsd, probeUsd: probe.probeUsd, percentHigher: probe.percentHigher }));
  const lowerAtProbe = normalizedProbes
    .filter((probe) => probe.probeUsd !== null && probe.probeUsd < probe.listMinUsd)
    .map((probe) => ({ slug: probe.slug, listMinUsd: probe.listMinUsd, probeUsd: probe.probeUsd }));
  const unparsed = normalizedProbes
    .filter((probe) => probe.probeUsd === null)
    .map((probe) => ({ slug: probe.slug, listMinUsd: probe.listMinUsd, ...(probe.error ? { error: probe.error } : {}) }));
  const assessmentRaw = raw.assessments;
  if (!assessmentRaw || typeof assessmentRaw !== "object" || !assessmentRaw.grades || typeof assessmentRaw.grades !== "object") {
    throw new Error("x402-list: agreement input has no assessments.grades");
  }
  const grades = Object.fromEntries(
    Object.entries(assessmentRaw.grades).map(([grade, n]) => {
      if (!isInt(n)) throw new Error(`x402-list: agreement grade ${grade} is ${JSON.stringify(n)}, expected a non-negative integer`);
      return [grade, n];
    }),
  );
  const graded = Object.entries(grades).filter(([grade]) => grade !== "unknown").reduce((sum, [, n]) => sum + n, 0);
  if (graded <= 0) throw new Error("x402-list: agreement has no graded services denominator");
  const gradeA = grades.A ?? 0;
  const assessments = {
    source: X402_LIST_HOST_SOURCE,
    envelopeChecks: isInt(assessmentRaw.envelopeChecks) ? assessmentRaw.envelopeChecks : null,
    grades: sortedKeys(grades),
    graded,
    gradeA,
    gradeASharePct: round1((gradeA / graded) * 100),
    gradeAWithFailedCheck: isInt(assessmentRaw.gradeAWithFailedCheck) ? assessmentRaw.gradeAWithFailedCheck : null,
  };
  const bodyRaw = raw.bodyOnlyV1;
  if (!bodyRaw || typeof bodyRaw !== "object" || typeof bodyRaw.slug !== "string") {
    throw new Error("x402-list: agreement input has no bodyOnlyV1 example");
  }
  const bodyOnlyV1 = {
    slug: bodyRaw.slug,
    paymentReady: bodyRaw.paymentReady === true,
    grade: String(bodyRaw.grade ?? "unknown"),
    passed: isInt(bodyRaw.passed) ? bodyRaw.passed : null,
    total: isInt(bodyRaw.total) ? bodyRaw.total : null,
    failedChecks: Array.isArray(bodyRaw.failedChecks) ? bodyRaw.failedChecks.map(String) : [],
    liveStatus: isInt(bodyRaw.liveStatus) ? bodyRaw.liveStatus : null,
    paymentRequiredHeader: bodyRaw.paymentRequiredHeader === true,
    x402Version: Number.isFinite(bodyRaw.x402Version) ? bodyRaw.x402Version : null,
  };
  return {
    schema: AGREEMENT_SCHEMA,
    at: raw.at,
    measuredAt: text(raw.measuredAt),
    remeasured: snapshot ? raw.at === snapshot.at : null,
    sources: recordOrNull(raw.sources),
    note: text(raw.note),
    list: recordOrNull(raw.list),
    census: recordOrNull(raw.census),
    buckets: {
      inCensus: b.inCensus,
      our402Ready: b.our402Ready,
      our402NotReady: b.our402NotReady,
      nullCheckedReady: b.nullCheckedReady,
      not402Ready: b.not402Ready,
      notInCensusReady: b.notInCensusReady,
    },
    overlap,
    agreeSharePct,
    paymentReadyInBuckets: b.our402Ready + b.nullCheckedReady + b.not402Ready + b.notInCensusReady,
    priceAgreement: {
      sampled: normalizedProbes.length,
      exact,
      higherAtProbe,
      lowerAtProbe,
      unparsed,
    },
    priceProbes: normalizedProbes,
    assessments,
    bodyOnlyV1,
  };
}

const isNum = (value) => typeof value === "number" && Number.isFinite(value);
const moneyNumber = (value, label, { positive = false } = {}) => {
  if (!isNum(value) || value < 0 || (positive && value === 0)) {
    throw new Error(`x402-list: traction ${label} is ${JSON.stringify(value)}, expected a ${positive ? "positive" : "non-negative"} number`);
  }
  return value;
};
const round2 = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : null);

/**
 * Normalise the dated R656 traction reconciliation input (#1691). The list's 30-day volume is
 * facilitator-settled USDC across Base, Solana and Celo — a measured floor, not an ecosystem
 * total — so every published share is derived here from the measured raw figures and the chains
 * and attribution stay named beside the number.
 */
export function normalizeTraction(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("x402-list: traction input is not an object");
  }
  if (raw.schema !== TRACTION_SCHEMA) {
    throw new Error(`x402-list: traction schema is ${String(raw.schema)}, expected ${TRACTION_SCHEMA}`);
  }
  if (typeof raw.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.at)) {
    throw new Error("x402-list: traction input has no YYYY-MM-DD at date");
  }
  const ps = raw.perService;
  if (!ps || typeof ps !== "object") throw new Error("x402-list: traction input has no perService block");
  for (const key of ["services", "measured", "nonzero", "txCount30d"]) {
    if (!isInt(ps[key])) throw new Error(`x402-list: traction perService.${key} is ${JSON.stringify(ps[key])}, expected a non-negative integer`);
  }
  const sumUsd30d = moneyNumber(ps.sumUsd30d, "perService.sumUsd30d", { positive: true });

  const st = raw.stats;
  if (!st || typeof st !== "object") throw new Error("x402-list: traction input has no stats block");
  for (const key of ["settlements30d", "measuredServices", "uniqueBuyers30d"]) {
    if (!isInt(st[key])) throw new Error(`x402-list: traction stats.${key} is ${JSON.stringify(st[key])}, expected a non-negative integer`);
  }
  const volumeUsd30d = moneyNumber(st.volumeUsd30d, "stats.volumeUsd30d", { positive: true });
  for (const key of ["top10SharePct", "top1SharePct", "top1TopBuyerSharePct", "coverageOfMeasuredFlowPct"]) {
    moneyNumber(st[key], `stats.${key}`);
  }

  const classes = raw.byNetworkClass;
  if (!classes || typeof classes !== "object" || Array.isArray(classes)) {
    throw new Error("x402-list: traction input has no byNetworkClass block");
  }
  const byNetworkClass = {};
  for (const [name, entry] of Object.entries(classes).sort(([a], [b]) => a.localeCompare(b))) {
    if (!entry || typeof entry !== "object") throw new Error(`x402-list: traction network class ${name} is not an object`);
    if (!isInt(entry.services) || !isInt(entry.tx)) {
      throw new Error(`x402-list: traction network class ${name} has invalid services/tx`);
    }
    const usd30d = moneyNumber(entry.usd30d, `byNetworkClass.${name}.usd30d`);
    byNetworkClass[name] = { services: entry.services, usd30d, txCount30d: entry.tx, sharePct: round1((usd30d / sumUsd30d) * 100) };
  }

  const hc = raw.hostClass;
  if (!hc || typeof hc !== "object") throw new Error("x402-list: traction input has no hostClass block");
  const hostUsd = {};
  for (const key of ["our402", "neverChecked", "non402", "notInCensus"]) {
    hostUsd[key] = moneyNumber(hc[key], `hostClass.${key}`);
  }
  const hostTotal = Object.values(hostUsd).reduce((sum, value) => sum + value, 0);
  if (Math.abs(hostTotal - sumUsd30d) > Math.max(1, sumUsd30d * 0.001)) {
    throw new Error(`x402-list: traction host classes sum to ${hostTotal}, expected per-service sum ${sumUsd30d}`);
  }
  const hostClass = Object.fromEntries(
    Object.entries(hostUsd).map(([key, usd30d]) => [key, { usd30d, sharePct: round1((usd30d / sumUsd30d) * 100) }]),
  );

  const topRows = Array.isArray(raw.topServices) ? raw.topServices : null;
  if (!topRows || topRows.length === 0) throw new Error("x402-list: traction input has no topServices list");
  const byRole = {};
  for (const row of topRows) {
    if (!row || typeof row !== "object" || typeof row.role !== "string" || typeof row.slug !== "string") {
      throw new Error(`x402-list: traction top service row is malformed: ${JSON.stringify(row)}`);
    }
    byRole[row.role] = row;
  }
  const largestRaw = byRole.largest;
  const outlierRaw = byRole.baseInflowOutlier;
  const agreementRaw = byRole.baseAgreement;
  if (!largestRaw || !outlierRaw || !agreementRaw) {
    throw new Error("x402-list: traction topServices needs largest, baseInflowOutlier and baseAgreement roles");
  }
  const largestUsd = moneyNumber(largestRaw.usd30d, "topServices.largest.usd30d", { positive: true });
  const largestBase = moneyNumber(largestRaw.baseInflow30d, "topServices.largest.baseInflow30d");
  const topBuyerShare = moneyNumber(largestRaw.topBuyerShare, "topServices.largest.topBuyerShare");
  const outlierUsd = moneyNumber(outlierRaw.usd30d, "topServices.baseInflowOutlier.usd30d", { positive: true });
  const outlierBase = moneyNumber(outlierRaw.baseInflow30d, "topServices.baseInflowOutlier.baseInflow30d");
  const agreementUsd = moneyNumber(agreementRaw.usd30d, "topServices.baseAgreement.usd30d", { positive: true });
  const agreementScaled = moneyNumber(agreementRaw.censusScaledBase30d, "topServices.baseAgreement.censusScaledBase30d", { positive: true });
  const topServices = {
    largest: {
      slug: largestRaw.slug,
      usd30d: largestUsd,
      shareOfPerServicePct: round1((largestUsd / sumUsd30d) * 100),
      baseInflow30d: largestBase,
      baseShareOfListPct: round1((largestBase / largestUsd) * 100),
      topBuyerSharePct: round1(topBuyerShare * 100),
      networks: Array.isArray(largestRaw.networks) ? largestRaw.networks.map(String) : [],
    },
    baseInflowOutlier: {
      slug: outlierRaw.slug,
      usd30d: outlierUsd,
      baseInflow30d: outlierBase,
      listShareOfBaseInflowPct: round2((outlierUsd / outlierBase) * 100),
    },
    baseAgreement: {
      slug: agreementRaw.slug,
      usd30d: agreementUsd,
      censusScaledBase30d: agreementScaled,
      agreementPct: round1((Math.min(agreementUsd, agreementScaled) / Math.max(agreementUsd, agreementScaled)) * 100),
    },
  };

  const fac = raw.facilitator;
  if (!fac || typeof fac !== "object") throw new Error("x402-list: traction input has no facilitator block");
  const listFacilitator = moneyNumber(fac.listVolumeUsd30d, "facilitator.listVolumeUsd30d", { positive: true });
  const x402statsRaw = moneyNumber(fac.x402statsRawVolumeUsd30d, "facilitator.x402statsRawVolumeUsd30d", { positive: true });

  return {
    schema: TRACTION_SCHEMA,
    at: raw.at,
    measuredAt: text(raw.measuredAt),
    sources: recordOrNull(raw.sources),
    predicate: text(raw.predicate),
    comparisonCaveat: text(raw.comparisonCaveat),
    perService: {
      services: ps.services,
      measured: ps.measured,
      nonzero: ps.nonzero,
      sumUsd30d,
      txCount30d: ps.txCount30d,
    },
    stats: {
      volumeUsd30d,
      settlements30d: st.settlements30d,
      measuredServices: st.measuredServices,
      uniqueBuyers30d: st.uniqueBuyers30d,
      top10SharePct: st.top10SharePct,
      top1SharePct: st.top1SharePct,
      top1TopBuyerSharePct: st.top1TopBuyerSharePct,
      coverageOfMeasuredFlowPct: st.coverageOfMeasuredFlowPct,
    },
    perServiceShareOfDedupPct: round1((sumUsd30d / volumeUsd30d) * 100),
    byNetworkClass,
    hostClass,
    topServices,
    facilitator: {
      listVolumeUsd30d: listFacilitator,
      x402statsRawVolumeUsd30d: x402statsRaw,
      gapPct: round1((Math.abs(listFacilitator - x402statsRaw) / x402statsRaw) * 100),
      dedupShareOfListVolumePct: round1((volumeUsd30d / listFacilitator) * 100),
    },
  };
}

/** A settlement share is refused when the denominator it is a share of is missing or non-positive. */
export class MissingDenominatorError extends Error {
  constructor(message, { field, denominator } = {}) {
    super(message);
    this.name = "MissingDenominatorError";
    this.field = field;
    this.denominator = denominator;
  }
}

/**
 * The two settlement denominators side by side (#1571). x402-list publishes a share
 * (15.1%) of *its own* facilitator sum, which is a sum per facilitator and not deduplicated;
 * x402stats publishes a 30-day raw total. The two totals are ~21% apart, so the same
 * numerator is ~15.1% of one and ~18.3% of the other, and a share printed without the
 * denominator it belongs to is the defect this refuses.
 */
export function normalizeSettlementShare({ numeratorUsd, sharePct, denominatorUsd, label = "settlement" }) {
  if (!isNum(numeratorUsd) || numeratorUsd <= 0) {
    throw new Error(`x402-list: ${label} numerator is ${JSON.stringify(numeratorUsd)}, expected a positive number`);
  }
  if (!isNum(sharePct) || sharePct <= 0 || sharePct > 100) {
    throw new Error(`x402-list: ${label} share is ${JSON.stringify(sharePct)}, expected a percentage in (0, 100]`);
  }
  if (!isNum(denominatorUsd) || denominatorUsd <= 0) {
    throw new MissingDenominatorError(
      `x402-list: refusing ${label} share ${sharePct}% of ${numeratorUsd} without a positive denominator (got ${JSON.stringify(denominatorUsd)})`,
      { field: "denominatorUsd", denominator: denominatorUsd },
    );
  }
  const rederived = round1((numeratorUsd / denominatorUsd) * 100);
  if (Math.abs(rederived - sharePct) > 0.15) {
    throw new Error(
      `x402-list: ${label} share ${sharePct}% does not re-derive from ${numeratorUsd} / ${denominatorUsd} (${rederived}%)`,
    );
  }
  return { numeratorUsd, sharePct, denominatorUsd, rederivedPct: rederived };
}

/**
 * Normalise the dated R551 settlement-share read (#1571). x402-list's home page states
 * $386,979 paid to listed services over 30 days = 15.1% of all facilitator settlement;
 * that 15.1% is a share of its own ~$2.56M non-deduplicated facilitator sum, not of
 * x402stats' $2,114,080 raw (where it would be 18.3%). Its per-facilitator JSON
 * (`/api/v1/stats`) was metered when read — 402 `metering_fee_required`, $0.01/call.
 */
export function normalizeSettlement(raw, { x402statsRawVolumeUsd30d } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError("x402-list: settlement input is not an object");
  }
  if (raw.schema !== SETTLEMENT_SCHEMA) {
    throw new Error(`x402-list: settlement schema is ${String(raw.schema)}, expected ${SETTLEMENT_SCHEMA}`);
  }
  if (typeof raw.at !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.at)) {
    throw new Error("x402-list: settlement input has no YYYY-MM-DD at date");
  }
  if (typeof raw.readAt !== "string" || raw.readAt.trim() === "") {
    throw new Error("x402-list: settlement input has no readAt timestamp");
  }
  const numerator = moneyNumber(raw.paidToServicesUsd30d, "settlement.paidToServicesUsd30d", { positive: true });
  const share = moneyNumber(raw.shareOfFacilitatorPct, "settlement.shareOfFacilitatorPct", { positive: true });
  if (share > 100) throw new Error(`x402-list: settlement share ${share} is above 100%`);
  const xs = raw.x402stats;
  if (!xs || typeof xs !== "object") throw new Error("x402-list: settlement input has no x402stats block");
  const statsRaw = moneyNumber(xs.volumeUsd30d, "settlement.x402stats.volumeUsd30d", { positive: true });
  if (typeof xs.readAt !== "string" || xs.readAt.trim() === "") {
    throw new Error("x402-list: settlement x402stats block has no readAt timestamp");
  }
  if (x402statsRawVolumeUsd30d !== undefined && x402statsRawVolumeUsd30d !== statsRaw) {
    throw new Error(
      `x402-list: settlement x402stats volume ${statsRaw} disagrees with the traction input's ${x402statsRawVolumeUsd30d} — one denominator, two values`,
    );
  }
  // x402-list's own denominator is not published as a number: it is implied by its share.
  // It is derived here, never typed, and the derivation is stated with the figure.
  const impliedListDenominatorUsd = numerator / (share / 100);
  const own = normalizeSettlementShare({
    numeratorUsd: numerator,
    sharePct: share,
    denominatorUsd: impliedListDenominatorUsd,
    label: "x402-list",
  });
  const againstX402stats = normalizeSettlementShare({
    numeratorUsd: numerator,
    sharePct: round1((numerator / statsRaw) * 100),
    denominatorUsd: statsRaw,
    label: "x402stats",
  });
  const sj = raw.statsJson;
  if (!sj || typeof sj !== "object") throw new Error("x402-list: settlement input has no statsJson block");
  if (!Number.isInteger(sj.status) || sj.status < 400) {
    throw new Error(`x402-list: settlement statsJson.status is ${JSON.stringify(sj.status)}, expected a 4xx refusal`);
  }
  if (typeof sj.error !== "string" || sj.error.trim() === "") {
    throw new Error("x402-list: settlement statsJson has no named error");
  }
  const price = moneyNumber(sj.priceUsd, "settlement.statsJson.priceUsd", { positive: true });
  return {
    schema: SETTLEMENT_SCHEMA,
    at: raw.at,
    measuredAt: text(raw.measuredAt),
    readAt: raw.readAt,
    sourceUrl: text(raw.sourceUrl),
    measuredServices: Number.isInteger(raw.measuredServices) ? raw.measuredServices : null,
    topServiceSharePct: isNum(raw.topServiceSharePct) ? raw.topServiceSharePct : null,
    denominatorNote: text(raw.denominatorNote),
    list: {
      numeratorUsd: own.numeratorUsd,
      sharePct: own.sharePct,
      denominatorUsd: round2(impliedListDenominatorUsd),
      denominatorInferred: true,
    },
    x402stats: {
      numeratorUsd: againstX402stats.numeratorUsd,
      sharePct: againstX402stats.sharePct,
      denominatorUsd: statsRaw,
      denominatorInferred: false,
      readAt: xs.readAt,
    },
    gapPct: round1((Math.abs(impliedListDenominatorUsd - statsRaw) / statsRaw) * 100),
    statsJson: {
      url: text(sj.url),
      readAt: text(sj.readAt),
      status: sj.status,
      error: sj.error,
      priceUsd: price,
      metered: true,
    },
  };
}

/** Re-derive the published summary from a stored snapshot and the dated census input. */
export function deriveSummaryFromSnapshot(snapshot, census, options = {}) {
  if (!snapshot || snapshot.schema !== X402_LIST_SCHEMA) {
    throw new Error(`x402-list: snapshot schema is ${String(snapshot?.schema)}, expected ${X402_LIST_SCHEMA}`);
  }
  const services = Array.isArray(snapshot.services) ? snapshot.services : [];
  if (services.length + Number(snapshot.duplicatesDropped ?? 0) !== snapshot.fetched) {
    throw new Error(
      `x402-list: snapshot rows ${services.length} + duplicates ${Number(snapshot.duplicatesDropped ?? 0)} != fetched ${snapshot.fetched}`,
    );
  }
  const hosts = deriveHosts(services);
  const censusDiff = deriveCensusDiff(hosts, census);
  if (snapshot.census?.hosts !== undefined && snapshot.census.hosts !== censusDiff.hosts) {
    throw new Error(`x402-list: snapshot census hosts ${snapshot.census.hosts} != census input ${censusDiff.hosts}`);
  }
  if (JSON.stringify(snapshot.census?.outsideCensus ?? null) !== JSON.stringify(censusDiff.outsideCensus)) {
    throw new Error("x402-list: snapshot outsideCensus does not re-derive from its rows and the census input");
  }
  const endpoints = services.reduce((sum, service) => sum + (Number.isInteger(service.endpointCount) ? service.endpointCount : 0), 0);
  const assessmentServices = services.filter((service) => service.assessment && typeof service.assessment === "object");
  const complianceGrades = countBy(assessmentServices, (service) => service.assessment.compliance?.grade ?? "unknown");
  const graded = Object.entries(complianceGrades).filter(([grade]) => grade !== "unknown").reduce((sum, [, n]) => sum + n, 0);
  const gradeA = complianceGrades.A ?? 0;
  const gradeAWithFailedCheck = assessmentServices.filter(
    (service) => service.assessment.compliance?.grade === "A" && Array.isArray(service.assessment.compliance?.failedChecks) && service.assessment.compliance.failedChecks.length > 0,
  ).length;
  const envelopeChecks = assessmentServices.reduce((max, service) => {
    const total = service.assessment.compliance?.total;
    return Number.isInteger(total) && total > max ? total : max;
  }, 0);
  const assessmentCounts = {
    source: X402_LIST_HOST_SOURCE,
    readAt: snapshot.fetchedAt ?? null,
    readDate: typeof snapshot.fetchedAt === "string" ? snapshot.fetchedAt.slice(0, 10) : snapshot.at ?? null,
    servicesWithAssessment: assessmentServices.length,
    families: [...ASSESSMENT_FAMILIES],
    excludedFamilies: [...ASSESSMENT_EXCLUDED_FAMILIES],
    reliabilityMeasured: assessmentServices.filter((service) => service.assessment.reliability?.uptime30d !== null && service.assessment.reliability?.uptime30d !== undefined).length,
    economicsMeasured: assessmentServices.filter((service) => service.assessment.economics?.priceUsd !== null && service.assessment.economics?.priceUsd !== undefined).length,
    complianceGrades,
    complianceGraded: graded,
    complianceGradeA: gradeA,
    complianceGradeASharePct: graded > 0 ? round1((gradeA / graded) * 100) : null,
    complianceGradeAWithFailedCheck: gradeAWithFailedCheck,
    complianceEnvelopeChecks: envelopeChecks > 0 ? envelopeChecks : null,
    riskLevels: countBy(assessmentServices, (service) => service.assessment.risk?.level ?? "unknown"),
    tractionStatuses: countBy(assessmentServices, (service) => service.assessment.traction?.status ?? "unknown"),
  };
  const listedSources = countBy(services, (service) => service.listedSource ?? "unknown");
  const imported = Object.entries(listedSources)
    .filter(([source]) => source.startsWith("imported:"))
    .reduce((sum, [, n]) => sum + n, 0);
  const networks = new Set();
  for (const service of services) for (const network of service.networksCaip2 ?? []) networks.add(network);
  return {
    schema: SUMMARY_SCHEMA,
    note: "Generated by scripts/capture-x402-list.mjs from the dated snapshot and the census — do not edit.",
    at: snapshot.at,
    fetchedAt: snapshot.fetchedAt ?? null,
    source: snapshot.source,
    attribution: snapshot.attribution ?? X402_LIST_ATTRIBUTION,
    license: snapshot.license ?? X402_LIST_LICENSE,
    attributionRequired: true,
    statusNote: snapshot.statusNote ?? STATUS_NOTE,
    assessmentNote: snapshot.assessmentNote ?? ASSESSMENT_NOTE,
    units: snapshot.units ?? UNITS_SENTENCE,
    assessments: assessmentCounts,
    agreement: options.agreement ? normalizeAgreement(options.agreement, snapshot) : null,
    traction: options.traction ? normalizeTraction(options.traction) : null,
    settlement: options.settlement
      ? normalizeSettlement(options.settlement, {
          x402statsRawVolumeUsd30d: options.traction
            ? normalizeTraction(options.traction).facilitator.x402statsRawVolumeUsd30d
            : undefined,
        })
      : null,
    counts: {
      services: services.length,
      endpoints,
      hosts: hosts.length,
      verified: services.filter((service) => service.verified === true).length,
      paymentReady: services.filter((service) => service.paymentReady === true).length,
      networks: networks.size,
      status: countBy(services, (service) => service.status ?? "unknown"),
      listedSources,
      imported,
      importSharePct: services.length > 0 ? round1((imported / services.length) * 100) : null,
    },
    census: {
      at: censusDiff.at,
      source: censusDiff.source,
      snapshot: censusDiff.snapshot,
      hostSource: censusDiff.hostSource,
      hosts: censusDiff.hosts,
      hostsInCensus: censusDiff.hostsInCensus,
      hostsOutsideCensus: censusDiff.hostsOutsideCensus,
    },
    outsideCensus: censusDiff.outsideCensus,
    diff: snapshot.diff ?? diffOutsideCensus(null, censusDiff.outsideCensus),
    hosts,
  };
}

/** One append-only series line carrying the counts, the attribution and the status split. */
export function seriesLineFromSummary(summary) {
  return {
    schema: SERIES_SCHEMA,
    at: summary.at,
    fetchedAt: summary.fetchedAt,
    source: summary.source?.url ?? X402_LIST_SOURCE.url,
    license: summary.license,
    attribution: summary.attribution,
    services: summary.counts.services,
    endpoints: summary.counts.endpoints,
    hosts: summary.counts.hosts,
    verified: summary.counts.verified,
    status: summary.counts.status,
    census: {
      at: summary.census.at,
      hosts: summary.census.hosts,
      hostsInCensus: summary.census.hostsInCensus,
      hostsOutsideCensus: summary.census.hostsOutsideCensus,
    },
    outsideCensusDiff: {
      previousAt: summary.diff?.previousAt ?? null,
      added: summary.diff?.added?.length ?? 0,
      removed: summary.diff?.removed?.length ?? 0,
    },
    assessments: {
      source: summary.assessments?.source ?? X402_LIST_HOST_SOURCE,
      readAt: summary.assessments?.readAt ?? summary.fetchedAt ?? null,
      tractionStatuses: summary.assessments?.tractionStatuses ?? {},
      complianceGrades: summary.assessments?.complianceGrades ?? {},
    },
  };
}
