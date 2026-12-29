/**
 * #1299 — derive the coverage line's union from source host sets, and validate a committed snapshot.
 *
 * The failure this prevents: a union total typed into a JSON file and never re-derived. The board
 * reads `host-coverage.generated.json`; `scripts/gen-host-coverage.mjs` can rebuild every per-source
 * count, the outside-census count and the union itself from dated host sets as soon as the source
 * ingests (#1286 CDP/Circle, #1298 x402-list) leave their snapshots in the tree. A source host is a
 * lower-cased URL hostname; a host outside the census is counted once in the union even when several
 * sources list it.
 */

export const HOST_COVERAGE_SCHEMA = "paystage-host-coverage/v1";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The lower-cased hostname of a URL, or `null` when the value is not a usable host. Never invents a host. */
export function hostOfUrl(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "") return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    const host = new URL(withScheme).hostname.toLowerCase().replace(/\.$/, "");
    return host === "" ? null : host;
  } catch {
    return null;
  }
}

/** A stable, de-duplicated host set from any iterable of hosts or URLs. */
export function hostSet(values) {
  const out = new Set();
  for (const value of values ?? []) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim().toLowerCase().replace(/\.$/, "");
    if (trimmed === "") continue;
    out.add(trimmed);
  }
  return out;
}

/**
 * Recompute a complete snapshot from dated host sets.
 *
 * @param {object} input
 * @param {string} input.at
 * @param {{id?:string,name:string,url:string,date:string,hosts:Iterable<string>,note?:string}} input.census
 * @param {Array<object & {hosts:Iterable<string>}>} input.sources
 * @param {string} [input.method]
 * @param {string} [input.note]
 */
export function deriveHostCoverageFromSets({ at, census, sources, method, note }) {
  if (!DATE.test(String(at ?? ""))) throw new Error("host-coverage: `at` must be a YYYY-MM-DD date");
  const censusHosts = hostSet(census?.hosts);
  if (censusHosts.size === 0) throw new Error("host-coverage: the census has no hosts — refusing to derive a union without a denominator");
  if (!Array.isArray(sources) || sources.length === 0) throw new Error("host-coverage: no sources supplied");

  const union = new Set(censusHosts);
  const rendered = [];
  for (const source of sources) {
    if (!source || typeof source.id !== "string" || source.id.trim() === "") throw new Error("host-coverage: a source has no id");
    const sourceHosts = hostSet(source.hosts);
    const outside = [...sourceHosts].filter((host) => !censusHosts.has(host));
    for (const host of sourceHosts) union.add(host);
    const { hosts: _rawHosts, ...meta } = source;
    rendered.push({
      ...meta,
      hosts: sourceHosts.size,
      hostsOutsideCensus: outside.length,
    });
  }

  const snapshot = {
    schema: HOST_COVERAGE_SCHEMA,
    at,
    census: {
      ...census,
      hosts: censusHosts.size,
    },
    sources: rendered,
    union: {
      hosts: union.size,
      hostsOutsideCensus: union.size - censusHosts.size,
    },
    ...(method ? { method } : {}),
    ...(note ? { note } : {}),
  };
  const problems = validateHostCoverage(snapshot);
  if (problems.length > 0) {
    throw new Error(`host-coverage: derived snapshot is invalid — ${problems.join("; ")}`);
  }
  return snapshot;
}

/** Internal validation. Empty array means publishable. */
export function validateHostCoverage(snapshot) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!snapshot || typeof snapshot !== "object") return ["the snapshot is not an object"];
  if (snapshot.schema !== HOST_COVERAGE_SCHEMA) fail(`schema is "${snapshot.schema}", expected ${HOST_COVERAGE_SCHEMA}`);
  if (!DATE.test(String(snapshot.at ?? ""))) fail("at is not a YYYY-MM-DD date");

  const census = snapshot.census;
  if (!census || typeof census !== "object") fail("census is missing");
  else {
    if (typeof census.name !== "string" || census.name.trim() === "") fail("census has no name");
    if (!/^https:\/\//.test(String(census.url ?? ""))) fail("census has no https source URL");
    if (!DATE.test(String(census.date ?? ""))) fail("census has no YYYY-MM-DD date");
    if (!Number.isInteger(census.hosts) || census.hosts <= 0) fail("census.hosts is not a positive integer");
  }

  const sources = Array.isArray(snapshot.sources) ? snapshot.sources : null;
  if (!sources || sources.length === 0) fail("sources is missing or empty");
  const ids = new Set();
  if (sources) {
    for (const source of sources) {
      if (!source || typeof source !== "object") {
        fail("a source entry is not an object");
        continue;
      }
      const label = typeof source.id === "string" && source.id ? source.id : "(unnamed source)";
      if (typeof source.id !== "string" || source.id.trim() === "") fail("a source has no id");
      else if (ids.has(source.id)) fail(`duplicate source id "${source.id}"`);
      else ids.add(source.id);
      if (typeof source.name !== "string" || source.name.trim() === "") fail(`${label}: no name`);
      if (!/^https:\/\//.test(String(source.url ?? ""))) fail(`${label}: no https source URL`);
      if (!DATE.test(String(source.date ?? ""))) fail(`${label}: no YYYY-MM-DD date`);
      if (!Number.isInteger(source.hosts) || source.hosts <= 0) fail(`${label}: hosts is not a positive integer`);
      if (!Number.isInteger(source.hostsOutsideCensus) || source.hostsOutsideCensus < 0) {
        fail(`${label}: hostsOutsideCensus is not a non-negative integer`);
      } else if (Number.isInteger(source.hosts) && source.hostsOutsideCensus > source.hosts) {
        fail(`${label}: hostsOutsideCensus (${source.hostsOutsideCensus}) exceeds hosts (${source.hosts})`);
      }
      if (!("payees" in source)) {
        fail(`${label}: payees is missing — every source names all three units (hostnames, resources, payees)`);
      } else if (source.payees !== null && (!Number.isInteger(source.payees) || source.payees <= 0)) {
        fail(`${label}: payees must be a positive integer or null (not reported by this source)`);
      }
      if (source.counts !== undefined) {
        if (!Array.isArray(source.counts)) fail(`${label}: counts must be an array`);
        else {
          for (const entry of source.counts) {
            if (!entry || typeof entry.unit !== "string" || entry.unit.trim() === "") fail(`${label}: a count has no unit`);
            if (!entry || !Number.isInteger(entry.value) || entry.value < 0) fail(`${label}: a count has a non-integer value`);
          }
        }
      }
      if (source.id === "x402-list") {
        if (typeof source.attribution !== "string" || !/x402-list\.com/i.test(source.attribution)) {
          fail("x402-list: the CC BY 4.0 attribution line is missing");
        }
        if (source.license !== "CC BY 4.0") fail("x402-list: licence is not CC BY 4.0");
      }
    }
  }

  const union = snapshot.union;
  if (!union || typeof union !== "object") fail("union is missing");
  else {
    if (!Number.isInteger(union.hosts) || union.hosts <= 0) fail("union.hosts is not a positive integer");
    if (!Number.isInteger(union.hostsOutsideCensus) || union.hostsOutsideCensus < 0) {
      fail("union.hostsOutsideCensus is not a non-negative integer");
    }
    if (census && Number.isInteger(census.hosts) && Number.isInteger(union.hostsOutsideCensus) && Number.isInteger(union.hosts)) {
      if (union.hosts !== census.hosts + union.hostsOutsideCensus) {
        fail(`union.hosts (${union.hosts}) != census.hosts (${census.hosts}) + union.hostsOutsideCensus (${union.hostsOutsideCensus})`);
      }
    }
    if (sources && Number.isInteger(union.hostsOutsideCensus)) {
      const outside = sources.map((source) => source?.hostsOutsideCensus).filter(Number.isInteger);
      const sumOutside = outside.reduce((sum, value) => sum + value, 0);
      const maxOutside = outside.length > 0 ? Math.max(...outside) : 0;
      if (union.hostsOutsideCensus > sumOutside) {
        fail(`union.hostsOutsideCensus (${union.hostsOutsideCensus}) exceeds the sum of source outside counts (${sumOutside})`);
      }
      if (union.hostsOutsideCensus < maxOutside) {
        fail(`union.hostsOutsideCensus (${union.hostsOutsideCensus}) is below the largest source outside count (${maxOutside})`);
      }
      for (const source of sources) {
        if (source && Number.isInteger(source.hosts) && Number.isInteger(union.hosts) && source.hosts > union.hosts) {
          fail(`${source.id}: hosts (${source.hosts}) exceeds the union hosts (${union.hosts})`);
        }
      }
    }
  }

  if (typeof snapshot.method !== "string" || snapshot.method.trim().length < 20) fail("method is missing or too short");
  if (typeof snapshot.note !== "string" || snapshot.note.trim().length < 20) fail("note is missing or too short");
  return problems;
}
