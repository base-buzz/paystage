/**
 * Capture, normalise and join the two public x402 discovery indexes.
 *
 * The Coinbase CDP and Circle discovery endpoints both publish `pagination.total` and page their
 * resources with `limit` / `offset`. They are **two different index counts of resources**, and a
 * resource is not a host and a host is not a payee. The three units stay separate everywhere:
 * `resources` is distinct resource URLs after dedupe, `hosts` is distinct URL hostnames, `payees`
 * is distinct lower-cased payTo addresses across every `accepts` entry.
 *
 * Rules this module encodes instead of leaving to the caller:
 *
 *  - **A page must be whole.** Every page is checked against the total the API reported. A short
 *    page, a missing page or a total that moves mid-walk throws a named pager error; the capture
 *    script writes nothing when the walk does not close.
 *  - **A request budget is part of the capture.** The two endpoints are requested one page at a
 *    time, with a pause between pages, never once per resource. The budget is checked before the
 *    next request and a capture that would exceed it fails loudly instead of hammering.
 *  - **Dedupe is by resource URL, inside each index.** A duplicate URL is merged (accepts unioned)
 *    and counted; cross-index overlap is reported separately, never folded into either index.
 *  - **The census join is on host and payTo.** Both sides are lower-cased for the join, so an EVM
 *    checksum-cased payee is one address and a hostname suffix has no special meaning. The join is
 *    stored as counts and the resources that matched; it never creates a combined market total.
 *
 * There is no network in tests: `fetchJson` is injected.
 */

export const DISCOVERY_SCHEMA = "paystage-discovery-index/v1";
export const SUMMARY_SCHEMA = "paystage-discovery-index-summary/v1";
export const SERIES_SCHEMA = "paystage-discovery-index-series/v1";

/** The two public indexes, their live-verified page caps, and how each spells rows/total. */
export const INDEX_CONFIG = Object.freeze({
  cdp: Object.freeze({
    id: "cdp",
    name: "Coinbase CDP",
    url: "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources",
    pageSize: 1000,
    /** Measured 2026-12-15: limit=1000 answers 1000 items; the row's documented limit=100 also works. */
    pageNote: "limit up to 1000 accepted by the endpoint on 2026-12-15; limit=100 is the documented floor",
  }),
  circle: Object.freeze({
    id: "circle",
    name: "Circle",
    url: "https://api.circle.com/v2/x402/discovery/resources",
    pageSize: 200,
    pageNote: "limit 200 is the endpoint's maximum on 2026-12-15 (201 returns 400 'Too big')",
  }),
});

export const INDEX_IDS = Object.freeze(["cdp", "circle"]);

/** The exact unit sentence shared by the snapshot, the series and the board copy. */
export const UNITS_SENTENCE =
  "Resources, hosts and payees are three different counts: a resource is one advertised URL, a host is one " +
  "hostname, and a payee is one lower-cased payTo address across its accepts. They are never summed into a " +
  "single market-size number.";

export class DiscoveryPagerError extends Error {
  constructor(name, message, details = {}) {
    super(message);
    this.name = name;
    Object.assign(this, details);
  }
}

export class PartialPageError extends DiscoveryPagerError {
  constructor({ index, offset, limit, expected, got, total, url }) {
    super(
      "PartialPageError",
      `${index}: PARTIAL PAGE at offset ${offset} (limit ${limit}) — expected ${expected} row(s) of ${total} total, got ${got} from ${url}; refusing the run`,
      { index, offset, limit, expected, got, total, url },
    );
  }
}

export class PartialWalkError extends DiscoveryPagerError {
  constructor({ index, fetched, total, url }) {
    super(
      "PartialWalkError",
      `${index}: PARTIAL WALK — fetched ${fetched} of ${total} rows from ${url}; refusing to return a short read`,
      { index, fetched, total, url },
    );
  }
}

export class MissingTotalError extends DiscoveryPagerError {
  constructor({ index, url }) {
    super("MissingTotalError", `${index}: response from ${url} publishes no numeric pagination.total`, { index, url });
  }
}

export class TotalChangedError extends DiscoveryPagerError {
  constructor({ index, first, seen, url }) {
    super(
      "TotalChangedError",
      `${index}: pagination.total moved mid-walk (${first} then ${seen}) from ${url}; refusing offsets computed against the first total`,
      { index, first, seen, url },
    );
  }
}

export class RequestBudgetError extends DiscoveryPagerError {
  constructor({ index, used, max, needed, url }) {
    super(
      "RequestBudgetError",
      `${index}: REQUEST BUDGET — ${needed} request(s) needed, budget allows ${Math.max(0, max - used)} of ${max} total from ${url}`,
      { index, used, max, needed, url },
    );
  }
}

/** Build a page URL without dropping existing query parameters. */
export function pageUrl(url, { offset, limit }) {
  const target = new URL(url);
  target.searchParams.set("limit", String(limit));
  target.searchParams.set("offset", String(offset));
  return target.toString();
}

const isCount = (value) => Number.isInteger(value) && value >= 0;

/**
 * Walk every page of one index, verifying each page against the API's total and the shared budget.
 *
 * `budget` is `{ used: 0, max: N }`, shared across both indexes by the capture script. `sleep` is
 * injected so tests do not wait. The optional `delayMs` is the pause between pages. The walk never
 * requests an individual resource: one request per page, nothing else.
 */
export async function walkDiscoveryIndex({
  index,
  fetchJson,
  budget = { used: 0, max: Infinity },
  delayMs = 0,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pageSize = INDEX_CONFIG[index]?.pageSize,
  maxPages = 1000,
} = {}) {
  const config = INDEX_CONFIG[index];
  if (!config) throw new TypeError(`discovery-index: unknown index ${String(index)}`);
  if (typeof fetchJson !== "function") throw new TypeError("discovery-index: fetchJson must be a function");
  if (!isCount(pageSize) || pageSize <= 0) throw new TypeError("discovery-index: pageSize must be a positive integer");
  if (!Number.isInteger(budget.max) || budget.max < 1) throw new TypeError("discovery-index: budget.max must be a positive integer");
  if (!Number.isInteger(budget.used) || budget.used < 0) throw new TypeError("discovery-index: budget.used must be a non-negative integer");

  const rawRows = [];
  const pages = [];
  let total = null;
  let offset = 0;
  let requests = 0;

  while (true) {
    if (pages.length >= maxPages) {
      throw new DiscoveryPagerError("PageCapError", `${index}: page cap of ${maxPages} reached at offset ${offset}`, {
        index,
        offset,
        maxPages,
      });
    }
    if (budget.used + 1 > budget.max) {
      throw new RequestBudgetError({
        index,
        used: budget.used,
        max: budget.max,
        needed: 1,
        url: pageUrl(config.url, { offset, limit: pageSize }),
      });
    }
    if (requests > 0 && delayMs > 0) await sleep(delayMs);

    budget.used += 1;
    requests += 1;
    const url = pageUrl(config.url, { offset, limit: pageSize });
    const body = await fetchJson(url, { index, offset, limit: pageSize });

    const reported = Number(body?.pagination?.total);
    if (!Number.isFinite(reported) || reported < 0) throw new MissingTotalError({ index, url });
    total = total === null ? reported : total;
    if (reported !== total) throw new TotalChangedError({ index, first: total, seen: reported, url });

    // Before spending the rest of the walk: does the total fit inside the remaining budget?
    if (pages.length === 0 && Number.isInteger(total)) {
      const needed = Math.ceil(total / pageSize);
      if (needed > budget.max - budget.used + 1) {
        throw new RequestBudgetError({ index, used: budget.used, max: budget.max, needed, url });
      }
    }

    const rows = body?.items;
    if (!Array.isArray(rows)) {
      throw new PartialPageError({ index, offset, limit: pageSize, expected: 0, got: 0, total, url });
    }
    const expected = Math.min(pageSize, Math.max(0, total - offset));
    if (rows.length !== expected) {
      throw new PartialPageError({ index, offset, limit: pageSize, expected, got: rows.length, total, url });
    }
    rawRows.push(...rows);
    pages.push({
      offset,
      limit: pageSize,
      rows: rows.length,
      total,
      url,
      fetchedAt: new Date().toISOString(),
    });

    if (offset + pageSize >= total) break;
    offset += pageSize;
  }

  if (rawRows.length !== total) throw new PartialWalkError({ index, fetched: rawRows.length, total, url: config.url });
  return { index, total, rawRows, pages, requests, complete: true };
}

function text(value) {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function acceptOf(entry) {
  if (entry === null || typeof entry !== "object") return null;
  return {
    payTo: text(entry.payTo),
    asset: text(entry.asset),
    amount: text(entry.amount ?? entry.maxAmountRequired),
    network: text(entry.network),
  };
}

function acceptKey(accept) {
  return [
    String(accept.network ?? "").toLowerCase(),
    String(accept.payTo ?? "").toLowerCase(),
    String(accept.asset ?? "").toLowerCase(),
    String(accept.amount ?? ""),
  ].join("|");
}

/**
 * One compact resource row with exactly the fields the row asked for. `payTo` / `asset` / `amount` /
 * `network` are the Base-mainnet accept when one exists (else the first accept), while `accepts`
 * carries every payment option so host and payee counts can be re-derived without the raw payload.
 */
export function normalizeResource(raw, { index, fetchedAt }) {
  const url = text(raw?.resource) ?? "";
  let host = null;
  try {
    host = url ? new URL(url).hostname.toLowerCase() : null;
  } catch {
    host = null;
  }
  const accepts = (Array.isArray(raw?.accepts) ? raw.accepts : [])
    .map(acceptOf)
    .filter((accept) => accept !== null && (accept.payTo || accept.network || accept.asset || accept.amount));
  const primary = accepts.find((accept) => accept.network === "eip155:8453") ?? accepts[0] ?? {};
  const metadata = raw?.metadata && typeof raw.metadata === "object" ? raw.metadata : {};
  const providerMeta = metadata.provider && typeof metadata.provider === "object" ? metadata.provider : {};
  const provider = text(providerMeta.name) ?? text(raw?.provider) ?? text(raw?.serviceName);
  const category =
    text(providerMeta.category) ??
    text(metadata.category) ??
    text(raw?.category) ??
    (Array.isArray(raw?.tags) ? text(raw.tags[0]) : null);
  return {
    index,
    url,
    host,
    payTo: primary.payTo ?? null,
    asset: primary.asset ?? null,
    amount: primary.amount ?? null,
    network: primary.network ?? null,
    accepts,
    category,
    provider,
    type: text(raw?.type),
    fetchedAt,
  };
}

/** Dedupe one index's normalized rows by exact resource URL; duplicate accepts are unioned. */
export function dedupeResources(rows) {
  const byUrl = new Map();
  const out = [];
  let duplicates = 0;
  let noUrl = 0;
  for (const row of rows) {
    const key = row.url;
    if (!key) {
      noUrl += 1;
      out.push(row);
      continue;
    }
    if (!byUrl.has(key)) {
      const copy = { ...row, accepts: row.accepts.map((accept) => ({ ...accept })) };
      byUrl.set(key, copy);
      out.push(copy);
      continue;
    }
    duplicates += 1;
    const existing = byUrl.get(key);
    const seen = new Set(existing.accepts.map(acceptKey));
    for (const accept of row.accepts) {
      const keyOfAccept = acceptKey(accept);
      if (!seen.has(keyOfAccept)) {
        existing.accepts.push({ ...accept });
        seen.add(keyOfAccept);
      }
    }
  }
  return { rows: out, duplicatesDropped: duplicates, noUrl };
}

export function payeesOf(row) {
  const found = new Set();
  for (const accept of row?.accepts ?? []) {
    const payee = text(accept?.payTo)?.toLowerCase();
    if (payee) found.add(payee);
  }
  const top = text(row?.payTo)?.toLowerCase();
  if (top) found.add(top);
  return found;
}

/** The three units plus the re-derivable accept/pair counts for one index's deduped rows. */
export function summarizeResources(rows) {
  const hosts = new Set();
  const payees = new Set();
  const networks = new Set();
  let accepts = 0;
  let payeeResourcePairs = 0;
  let noAccepts = 0;
  let noHost = 0;
  let noPayee = 0;
  for (const row of rows) {
    if (!row.host) noHost += 1;
    else hosts.add(row.host);
    const rowPayees = payeesOf(row);
    if (rowPayees.size === 0) noPayee += 1;
    payeeResourcePairs += rowPayees.size;
    for (const payee of rowPayees) payees.add(payee);
    if (!Array.isArray(row.accepts) || row.accepts.length === 0) noAccepts += 1;
    for (const accept of row.accepts ?? []) {
      accepts += 1;
      if (accept.network) networks.add(accept.network);
    }
  }
  return {
    resources: rows.length,
    hosts: hosts.size,
    payees: payees.size,
    accepts,
    payeeResourcePairs,
    networks: networks.size,
    noHost,
    noPayee,
    noAccepts,
  };
}

export function hostSetOf(rows) {
  const hosts = new Set();
  for (const row of rows) if (row.host) hosts.add(String(row.host).toLowerCase());
  return hosts;
}

export function payeeSetOf(rows) {
  const payees = new Set();
  for (const row of rows) for (const payee of payeesOf(row)) payees.add(payee);
  return payees;
}

function intersection(left, right) {
  const out = [];
  for (const value of left) if (right.has(value)) out.push(value);
  return out;
}

/**
 * Join one index's rows to our census on host and payTo, and compute overlap between the two
 * indexes. Every count is a set size over lower-cased values; nothing here creates a merged total.
 */
export function deriveOverlap(rowsByIndex, census) {
  const censusHosts = new Set([...census.hosts].map((host) => String(host).toLowerCase()));
  const censusPayees = new Set([...census.payees].map((payee) => String(payee).toLowerCase()));
  const indexSets = {};
  for (const id of INDEX_IDS) {
    const rows = rowsByIndex[id] ?? [];
    const hosts = hostSetOf(rows);
    const payees = payeeSetOf(rows);
    const hostsInCensus = intersection(hosts, censusHosts).sort();
    const payeesInCensus = intersection(payees, censusPayees).sort();
    const hostsOutsideCensus = [...hosts].filter((host) => !censusHosts.has(host)).sort();
    const payeesOutsideCensus = [...payees].filter((payee) => !censusPayees.has(payee)).sort();
    let resourcesWithCensusHost = 0;
    let resourcesWithCensusPayee = 0;
    let resourcesWithCensusHostOrPayee = 0;
    for (const row of rows) {
      const hostMatch = Boolean(row.host && censusHosts.has(String(row.host).toLowerCase()));
      const payeeMatch = [...payeesOf(row)].some((payee) => censusPayees.has(payee));
      if (hostMatch) resourcesWithCensusHost += 1;
      if (payeeMatch) resourcesWithCensusPayee += 1;
      if (hostMatch || payeeMatch) resourcesWithCensusHostOrPayee += 1;
    }
    indexSets[id] = {
      hosts,
      payees,
      resources: new Set(rows.map((row) => row.url).filter(Boolean)),
      overlap: {
        censusHosts: censusHosts.size,
        censusPayees: censusPayees.size,
        hostsInCensus: hostsInCensus.length,
        hostsNotInCensus: hostsOutsideCensus.length,
        payeesInCensus: payeesInCensus.length,
        payeesNotInCensus: payeesOutsideCensus.length,
        resourcesWithCensusHost,
        resourcesWithCensusPayee,
        resourcesWithCensusHostOrPayee,
        hostsNotInCensusSample: hostsOutsideCensus.slice(0, 25),
      },
    };
  }
  // #1305: the census host rows carry the distinct payees the two indexes publish for them.
  const hostPayees = new Map();
  const payeeOnHosts = new Map();
  for (const id of INDEX_IDS) {
    for (const row of rowsByIndex[id] ?? []) {
      const host = row?.host ? String(row.host).toLowerCase() : "";
      if (!host || !censusHosts.has(host)) continue;
      const entry = hostPayees.get(host) ?? new Set();
      for (const payee of payeesOf(row)) {
        entry.add(payee);
        const hosts = payeeOnHosts.get(payee) ?? new Set();
        hosts.add(host);
        payeeOnHosts.set(payee, hosts);
      }
      hostPayees.set(host, entry);
    }
  }
  const hostsWithPayeeSet = [...hostPayees.values()].filter((set) => set.size > 0).length;
  const hostsWithMultiplePayees = [...hostPayees.values()].filter((set) => set.size > 1).length;
  const distinctHostPayees = payeeOnHosts.size;
  const sharedPayees = [...payeeOnHosts.values()].filter((hosts) => hosts.size > 1).length;
  const cdp = indexSets.cdp;
  const circle = indexSets.circle;
  return {
    census: {
      at: census.at ?? null,
      hosts: censusHosts.size,
      payees: censusPayees.size,
      hostSource: census.hostSource ?? null,
      payeeSource: census.payeeSource ?? null,
      hostAt: census.hostAt ?? null,
      payeeAt: census.payeeAt ?? null,
      hostsWithPayeeSet,
      hostsWithoutPayeeSet: censusHosts.size - hostsWithPayeeSet,
      hostsWithMultiplePayees,
      hostPayees: distinctHostPayees,
      sharedPayees,
    },
    indexes: {
      cdp: indexSets.cdp.overlap,
      circle: indexSets.circle.overlap,
    },
    between: {
      resources: intersection(cdp.resources, circle.resources).length,
      hosts: intersection(cdp.hosts, circle.hosts).length,
      payees: intersection(cdp.payees, circle.payees).length,
      hostsInBoth: intersection(cdp.hosts, circle.hosts).sort().slice(0, 25),
      payeesInBoth: intersection(cdp.payees, circle.payees).sort().slice(0, 25),
    },
  };
}

/** Build the snapshot envelope (proof fields) from the two verified walks and the census join. */
export function buildDiscoverySnapshot({ at, fetchedAt, walks, census }) {
  const sourceTotal = INDEX_IDS.reduce((sum, id) => sum + walks[id].total, 0);
  const fetched = INDEX_IDS.reduce((sum, id) => sum + walks[id].rawRows.length, 0);
  if (fetched !== sourceTotal) {
    throw new PartialWalkError({
      index: "combined",
      fetched,
      total: sourceTotal,
      url: "both discovery indexes",
    });
  }
  const rowsByIndex = {};
  const indexes = {};
  for (const id of INDEX_IDS) {
    const config = INDEX_CONFIG[id];
    const normalized = walks[id].rawRows.map((raw) =>
      normalizeResource(raw, { index: id, fetchedAt: walks[id].pages[0]?.fetchedAt ?? fetchedAt }),
    );
    const deduped = dedupeResources(normalized);
    rowsByIndex[id] = deduped.rows;
    const counts = summarizeResources(deduped.rows);
    indexes[id] = {
      name: config.name,
      url: config.url,
      pageSize: config.pageSize,
      pageNote: config.pageNote,
      reportedTotal: walks[id].total,
      fetchedRows: walks[id].rawRows.length,
      pages: walks[id].pages,
      requests: walks[id].requests,
      duplicatesDropped: deduped.duplicatesDropped,
      noUrlRows: deduped.noUrl,
      ...counts,
    };
  }
  const overlap = deriveOverlap(rowsByIndex, census);
  for (const id of INDEX_IDS) indexes[id].overlap = overlap.indexes[id];
  const rows = [...rowsByIndex.cdp, ...rowsByIndex.circle];
  return {
    schema: DISCOVERY_SCHEMA,
    at,
    fetchedAt,
    source: { cdp: INDEX_CONFIG.cdp.url, circle: INDEX_CONFIG.circle.url },
    sourceTotal,
    fetched,
    complete: true,
    units: UNITS_SENTENCE,
    census: overlap.census,
    between: overlap.between,
    indexes,
    rows,
  };
}

/** Load the compact census inputs: provider hosts from the observatory capture, payees from the supply capture. */
export function censusFromInputs({ providers, payees, hostSource, payeeSource }) {
  const providerRows = Array.isArray(providers?.rows)
    ? providers.rows
    : Array.isArray(providers?.hosts)
      ? providers.hosts
      : Array.isArray(providers)
        ? providers
        : null;
  if (!providerRows) throw new TypeError("discovery-index: provider census has no rows[] or hosts[]");
  const payeeRows = Array.isArray(payees?.payees) ? payees.payees : Array.isArray(payees) ? payees : null;
  if (!payeeRows) throw new TypeError("discovery-index: payee census has no payees[]");
  return {
    at: providers?.at ?? payees?.at ?? null,
    hostAt: providers?.at ?? null,
    payeeAt: payees?.at ?? null,
    hostSource: hostSource ?? null,
    payeeSource: payeeSource ?? null,
    hosts: new Set(
      providerRows
        .map((row) => String(typeof row === "string" ? row : (row?.host ?? "")).trim().toLowerCase())
        .filter(Boolean),
    ),
    payees: new Set(payeeRows.map((payee) => String(payee ?? "").trim().toLowerCase()).filter(Boolean)),
  };
}

/** Re-derive the published summary from a stored snapshot and the census inputs. */
export function deriveSummaryFromSnapshot(snapshot, census) {
  const rowsByIndex = { cdp: [], circle: [] };
  for (const row of snapshot?.rows ?? []) {
    if (!rowsByIndex[row?.index]) throw new Error(`discovery-index: snapshot row has unknown index ${String(row?.index)}`);
    rowsByIndex[row.index].push(row);
  }
  const overlap = deriveOverlap(rowsByIndex, census);
  const indexes = {};
  for (const id of INDEX_IDS) {
    const stored = snapshot.indexes?.[id] ?? {};
    const counts = summarizeResources(rowsByIndex[id]);
    if (stored.reportedTotal !== undefined && counts.resources + (stored.duplicatesDropped ?? 0) !== stored.fetchedRows) {
      throw new Error(
        `discovery-index: ${id} snapshot rows ${counts.resources} + duplicates ${stored.duplicatesDropped ?? 0} != fetched ${stored.fetchedRows}`,
      );
    }
    indexes[id] = {
      name: INDEX_CONFIG[id].name,
      url: INDEX_CONFIG[id].url,
      reportedTotal: stored.reportedTotal ?? null,
      fetchedRows: stored.fetchedRows ?? null,
      pages: Array.isArray(stored.pages) ? stored.pages.length : null,
      requests: stored.requests ?? null,
      duplicatesDropped: stored.duplicatesDropped ?? 0,
      ...counts,
      overlap: overlap.indexes[id],
    };
  }
  return {
    schema: SUMMARY_SCHEMA,
    note: "Generated by scripts/capture-discovery-index.mjs from the dated snapshot and the committed census — do not edit.",
    at: snapshot.at,
    fetchedAt: snapshot.fetchedAt ?? null,
    sources: { cdp: INDEX_CONFIG.cdp.url, circle: INDEX_CONFIG.circle.url },
    units: UNITS_SENTENCE,
    census: overlap.census,
    indexes,
    between: overlap.between,
  };
}

/** One line for the discovery index series (and the market-series embed). */
export function seriesLineFromSummary(summary) {
  return {
    schema: SERIES_SCHEMA,
    at: summary.at,
    fetchedAt: summary.fetchedAt,
    units: UNITS_SENTENCE,
    cdp: {
      resources: summary.indexes.cdp.resources,
      hosts: summary.indexes.cdp.hosts,
      payees: summary.indexes.cdp.payees,
      reportedTotal: summary.indexes.cdp.reportedTotal,
    },
    circle: {
      resources: summary.indexes.circle.resources,
      hosts: summary.indexes.circle.hosts,
      payees: summary.indexes.circle.payees,
      reportedTotal: summary.indexes.circle.reportedTotal,
    },
    census: summary.census,
    overlap: {
      cdp: {
        hostsInCensus: summary.indexes.cdp.overlap.hostsInCensus,
        payeesInCensus: summary.indexes.cdp.overlap.payeesInCensus,
      },
      circle: {
        hostsInCensus: summary.indexes.circle.overlap.hostsInCensus,
        payeesInCensus: summary.indexes.circle.overlap.payeesInCensus,
      },
      between: {
        resources: summary.between.resources,
        hosts: summary.between.hosts,
        payees: summary.between.payees,
      },
    },
  };
}
