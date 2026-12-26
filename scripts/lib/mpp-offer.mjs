/**
 * #1623 — the MPP offer class per MPP directory service host, derived from a dated probe.
 *
 * `https://mpp.dev/api/services` is the MPP services directory: one row per service with its
 * `serviceUrl`, but no x402 method field. R601 (2026-12-18) probed every service in the
 * 2026-12-18 snapshot unauthenticated at one or two paid endpoints and read the response:
 *
 *   - `mpp-only`     a 402 with `WWW-Authenticate: Payment`, no `PAYMENT-REQUIRED` header and no
 *                    x402 accepts in the body;
 *   - `both`         both an MPP challenge and an x402 challenge;
 *   - `x402-only`    an x402 challenge and no MPP one;
 *   - `unclassified` no payment challenge (a request-validation error, a 404, a dead service,
 *                    a network error) — unknown, never counted as any of the other three.
 *
 * A second pass with required fields filled moved 27 services from a 400 to a 402, so the final
 * class is the pass-2 class where it exists and the first-pass class otherwise. The result is
 * 54 mpp-only, 15 both, 1 x402-only and 73 unclassified of 143 services, on 102 distinct hosts.
 *
 * The class is **per service**, reported at that service's host. Crossing the mpp-only service
 * hosts with the x402 census (exact host, then registrable domain) names the hosts the census
 * does not hold at all: 8 of them, and they belong to the MPP class rather than the x402 host
 * count. The census here is the union of the board's census host list and the hosts in its
 * payTo snapshot, because both are published views of the same census.
 *
 * Pure and offline: every function takes its inputs. `scripts/gen-mpp-offer.mjs` writes the
 * console record from the committed evidence and `scripts/check-mpp-offer.mjs` re-reads the
 * live directory and the census against it.
 */

export const MPP_OFFER_SCHEMA = "paystage-mpp-offer/v1";

/** The four offer classes, in the order the page prints them. */
export const MPP_OFFER_CLASSES = Object.freeze(["mpp-only", "both", "x402-only", "unclassified"]);

/**
 * The strength of a class when one host's services disagree, strongest first: a host that offers
 * both rails says more than one that offers MPP alone, and `unclassified` says least.
 */
export const MPP_OFFER_PRIORITY = Object.freeze(["both", "mpp-only", "x402-only", "unclassified"]);

/** The probe's own name for "no payment challenge seen" maps onto the published `unclassified`. */
const PROBE_CLASS_ALIASES = Object.freeze({ "none-or-unclassified": "unclassified" });

/**
 * Multi-tenant suffixes where the tenant label is part of the registrable domain. The same rule
 * as the census builder, so a sibling match means the same thing on both sides.
 */
const MULTI_TENANT = Object.freeze([
  "workers.dev",
  "pages.dev",
  "vercel.app",
  "netlify.app",
  "fly.dev",
  "github.io",
  "web.app",
  "mcp.so",
]);

const lower = (value) => (typeof value === "string" ? value.trim().toLowerCase().replace(/\.$/, "") : "");

/** The registrable domain of a host, with the census's multi-tenant rule. */
export function registrableDomain(host) {
  const clean = lower(host);
  if (!clean) return "";
  const suffix = MULTI_TENANT.find((entry) => clean === entry || clean.endsWith(`.${entry}`));
  if (suffix) {
    const head = clean.slice(0, -(suffix.length + 1));
    return head ? `${head}.${suffix}` : clean;
  }
  const parts = clean.split(".");
  if (parts.length <= 2) return clean;
  return parts.slice(-2).join(".");
}

/** The final class of a probe row: pass 2 when it resolved one, else the first pass. */
export function finalClass(row) {
  const raw = row?.pass2?.finalClass ?? row?.class;
  if (typeof raw !== "string") return "unclassified";
  const stripped = raw.replace(":(pass2)", "");
  return PROBE_CLASS_ALIASES[stripped] ?? stripped;
}

/** Count the 143 services by class. */
export function classCounts(results) {
  const counts = Object.fromEntries(MPP_OFFER_CLASSES.map((name) => [name, 0]));
  for (const row of Array.isArray(results) ? results : []) {
    const name = finalClass(row);
    if (!(name in counts)) throw new Error(`mpp-offer: probe row ${String(row?.id)} has unknown class ${name}`);
    counts[name] += 1;
  }
  return counts;
}

/** One host per service row, lower-cased and deduplicated. */
export function serviceHosts(results) {
  return [...new Set((Array.isArray(results) ? results : []).map((row) => lower(row?.host)).filter(Boolean))].sort();
}

/** The census host set: the board's census host list joined with the hosts its payTo snapshot names. */
export function censusHostSet(hostLists) {
  const hosts = new Set();
  for (const list of Array.isArray(hostLists) ? hostLists : []) {
    for (const entry of Array.isArray(list) ? list : []) {
      const host = typeof entry === "string" ? lower(entry) : lower(entry?.host);
      if (host) hosts.add(host);
    }
  }
  if (hosts.size === 0) throw new Error("mpp-offer: the census has no hostnames");
  return hosts;
}

/** `exact` host, `sibling` registrable domain, or `absent` from the census. */
export function censusMatch(host, hosts) {
  const clean = lower(host);
  const set = hosts instanceof Set ? hosts : censusHostSet([hosts]);
  if (set.has(clean)) return "exact";
  const domain = registrableDomain(clean);
  for (const candidate of set) {
    if (registrableDomain(candidate) === domain) return "sibling";
  }
  return "absent";
}

/**
 * The mpp-only service hosts with no census host on their exact host or registrable domain.
 * Sorted, unique, and the thing the check fails on when it moves.
 */
export function missedDomains(results, hosts) {
  const missed = new Set();
  for (const row of Array.isArray(results) ? results : []) {
    if (finalClass(row) !== "mpp-only") continue;
    const host = lower(row?.host);
    if (host && censusMatch(host, hosts) === "absent") missed.add(host);
  }
  return [...missed].sort();
}

/**
 * The per-host offer record: a host's services grouped by class. The host's own class is the
 * strongest class among its services (both > mpp-only > x402-only > unclassified), and every
 * class count is kept so a mixed host is visible rather than flattened.
 */
export function hostRows(results, hosts) {
  const byHost = new Map();
  for (const row of Array.isArray(results) ? results : []) {
    const host = lower(row?.host);
    if (!host) continue;
    const entry = byHost.get(host) ?? {
      host,
      services: [],
      classes: Object.fromEntries(MPP_OFFER_CLASSES.map((name) => [name, 0])),
    };
    entry.services.push(String(row.id));
    entry.classes[finalClass(row)] += 1;
    byHost.set(host, entry);
  }
  return [...byHost.values()]
    .map((entry) => ({
      host: entry.host,
      mpp: MPP_OFFER_PRIORITY.find((name) => entry.classes[name] > 0),
      services: entry.services.sort(),
      classes: entry.classes,
      census_match: censusMatch(entry.host, hosts),
      service_count: entry.services.length,
    }))
    .sort((a, b) => a.host.localeCompare(b.host));
}

/** The census-match counts over the mpp-only services: exact hosts, sibling services, missed hosts. */
export function censusSummary(results, hosts) {
  const exact = new Set();
  let sibling = 0;
  for (const row of Array.isArray(results) ? results : []) {
    if (finalClass(row) !== "mpp-only") continue;
    const match = censusMatch(row.host, hosts);
    if (match === "exact") exact.add(lower(row.host));
    else if (match === "sibling") sibling += 1;
  }
  return { exact: [...exact].sort(), sibling, missed: missedDomains(results, hosts) };
}

/** `54 mpp-only · 15 both · 1 x402-only · 73 unclassified of 143 services (probe 2026-12-18)`. */
export function splitLine(record) {
  const classes = record?.classes ?? {};
  const parts = MPP_OFFER_CLASSES.map((name) => `${classes[name]} ${name}`);
  return `${parts.join(" · ")} of ${record?.total} services (probe ${record?.at})`;
}

/** The one-sentence boundary the page prints beside the split. */
export function offerBoundarySentence() {
  return (
    "An offer class is what the service answered to an unauthenticated probe, not a verdict on the service: " +
    "`mpp-only` means an MPP payment challenge and no x402 one, `both` means both, `x402-only` means x402 alone, " +
    "and `unclassified` means no payment challenge was seen at the probed endpoint — unknown, not a fourth market."
  );
}

/**
 * Derive the committed record from the probe and the census host lists.
 *
 * `probe` is the R601 probe file (`results[]`, `probedAt`); `hostLists` are the census host lists
 * as arrays of hostnames or `{ host }` rows. The date comes from the caller so a re-derivation
 * cannot silently claim a different day than the probe it read.
 */
export function deriveMppOffer({ probe, hostLists, at }) {
  if (!probe || !Array.isArray(probe.results)) throw new TypeError("mpp-offer: the probe has no results[] array");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(at ?? ""))) throw new Error(`mpp-offer: at "${String(at)}" is not a YYYY-MM-DD date`);
  const hosts = censusHostSet(hostLists);
  const counts = classCounts(probe.results);
  const rows = hostRows(probe.results, hosts);
  const summary = censusSummary(probe.results, hosts);
  return {
    schema: MPP_OFFER_SCHEMA,
    at,
    probedAt: typeof probe.probedAt === "string" ? probe.probedAt : null,
    directory: "https://mpp.dev/api/services",
    census: {
      hosts: hosts.size,
      sources: ["data/discovery-index/census-hosts-*.json", "docs/state/census-payto-*.json"],
      exact: summary.exact,
      sibling: summary.sibling,
      missed: summary.missed,
    },
    total: probe.results.length,
    hosts: serviceHosts(probe.results).length,
    classes: counts,
    host_classes: Object.fromEntries(MPP_OFFER_CLASSES.map((name) => [name, rows.filter((row) => row.mpp === name).length])),
    host_rows: rows,
  };
}

/** Validate a derived record; every count is re-derived from the rows, not trusted. */
export function validateMppOffer(record) {
  const problems = [];
  const push = (message) => problems.push(message);
  if (!record || typeof record !== "object") return ["mpp-offer: the record is not an object"];
  if (record.schema !== MPP_OFFER_SCHEMA) push(`mpp-offer: schema is "${String(record.schema)}", expected ${MPP_OFFER_SCHEMA}`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(record.at ?? ""))) push("mpp-offer: the record has no YYYY-MM-DD date");
  if (!Array.isArray(record.host_rows) || record.host_rows.length === 0) push("mpp-offer: host_rows[] is missing or empty");
  if (!record.classes || typeof record.classes !== "object") push("mpp-offer: classes{} is missing");
  else {
    let sum = 0;
    for (const name of MPP_OFFER_CLASSES) {
      const value = record.classes[name];
      if (!Number.isInteger(value) || value < 0) push(`mpp-offer: classes.${name} is not a non-negative integer`);
      else sum += value;
    }
    if (Number.isInteger(record.total) && sum !== record.total) push(`mpp-offer: classes sum ${sum} != total ${record.total}`);
    for (const name of Object.keys(record.classes)) {
      if (!MPP_OFFER_CLASSES.includes(name)) push(`mpp-offer: classes has unknown key ${name}`);
    }
  }
  if (!Number.isInteger(record.hosts) || record.hosts <= 0) push("mpp-offer: hosts is not a positive integer");
  const rows = Array.isArray(record.host_rows) ? record.host_rows : [];
  if (Number.isInteger(record.hosts) && rows.length !== record.hosts) push(`mpp-offer: hosts ${record.hosts} != host_rows ${rows.length}`);
  const seen = new Set();
  const hostClasses = Object.fromEntries(MPP_OFFER_CLASSES.map((name) => [name, 0]));
  for (const row of rows) {
    if (!row || typeof row.host !== "string" || row.host !== lower(row.host) || !row.host) {
      push("mpp-offer: a host row has no lower-cased host");
      continue;
    }
    if (seen.has(row.host)) push(`mpp-offer: duplicate host row ${row.host}`);
    seen.add(row.host);
    if (!MPP_OFFER_CLASSES.includes(row.mpp)) push(`mpp-offer: ${row.host} has unknown mpp class ${String(row.mpp)}`);
    else hostClasses[row.mpp] += 1;
    if (!["exact", "sibling", "absent"].includes(row.census_match)) push(`mpp-offer: ${row.host} has unknown census_match ${String(row.census_match)}`);
    if (!Array.isArray(row.services) || row.services.length === 0) push(`mpp-offer: ${row.host} lists no services`);
    if (!row.classes || typeof row.classes !== "object") push(`mpp-offer: ${row.host} has no class counts`);
    else {
      const sum = MPP_OFFER_CLASSES.reduce((total, name) => total + (row.classes[name] ?? 0), 0);
      if (Array.isArray(row.services) && sum !== row.services.length) push(`mpp-offer: ${row.host} class counts do not sum to its services`);
      if (row.service_count !== row.services?.length) push(`mpp-offer: ${row.host} service_count != services length`);
    }
  }
  const missed = record.census?.missed;
  if (!Array.isArray(missed)) push("mpp-offer: census.missed[] is missing");
  else {
    const hosts = new Set(rows.map((row) => row.host));
    for (const domain of missed) {
      if (typeof domain !== "string" || domain !== lower(domain)) push(`mpp-offer: census.missed has a non-lower-cased entry ${String(domain)}`);
      else if (!hosts.has(domain)) push(`mpp-offer: census.missed names ${domain}, which is not a host row`);
      else if (rows.find((row) => row.host === domain)?.census_match !== "absent") push(`mpp-offer: census.missed names ${domain}, which is not absent from the census`);
    }
    if (new Set(missed).size !== missed.length) push("mpp-offer: census.missed has a duplicate");
  }
  return problems;
}
