/**
 * #1305 — the census host rows carry the payee addresses the discovery indexes publish.
 *
 * The observatory snapshot behind the census is one row per host with a `payoutAddressShared`
 * boolean and no address. A boolean can say a payout address is shared but cannot say with whom,
 * so it is **not** a payee set and is never read as one here. The Coinbase CDP and Circle discovery
 * snapshots do publish the `payTo` addresses inside every resource's `accepts[]`; this module joins
 * those rows back to the census hostnames and stores, per host:
 *
 *   - `payee_count` — the number of distinct lower-cased payTo addresses on that host (`null` when
 *     neither index has any row for the host, so "unknown" is never printed as zero payees);
 *   - `payee_set` — those addresses, sorted and lower-cased (`null` for the same unknown case);
 *   - `top_payee` — the address accepting the most distinct resources on that host, ties broken by
 *     address (`null` when the host has no address).
 *
 * Two hosts sharing a payee is a shared settlement address, not proof of one operator or company.
 * The output carries that caveat beside the shared-payee table.
 */

export const HOST_CENSUS_SCHEMA = "paystage-host-census/v1";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Keep only usable, lower-cased payTo strings; zero-length values are no address. */
function payeesOf(row) {
  const out = new Set();
  for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) {
    const payee = typeof accept?.payTo === "string" ? accept.payTo.trim().toLowerCase() : "";
    if (payee) out.add(payee);
  }
  if (typeof row?.payTo === "string" && row.payTo.trim()) out.add(row.payTo.trim().toLowerCase());
  return out;
}

function hostOfRow(row) {
  if (typeof row?.host === "string" && row.host.trim()) return row.host.trim().toLowerCase();
  if (typeof row?.url === "string" && row.url.trim()) {
    try {
      return new URL(row.url).hostname.toLowerCase().replace(/\.$/, "");
    } catch {
      return null;
    }
  }
  return null;
}

function hostsOfInput(input) {
  const rows = Array.isArray(input?.hosts)
    ? input.hosts
    : Array.isArray(input?.rows)
      ? input.rows
      : Array.isArray(input)
        ? input
        : null;
  if (!rows) throw new TypeError("host-census: the census has no hosts[] or rows[] array");
  const hosts = new Set();
  for (const entry of rows) {
    const host = typeof entry === "string" ? entry : entry?.host;
    const clean = typeof host === "string" ? host.trim().toLowerCase().replace(/\.$/, "") : "";
    if (clean) hosts.add(clean);
  }
  if (hosts.size === 0) throw new Error("host-census: the census has no hostnames");
  return [...hosts].sort();
}

/**
 * Derive the per-host payee census from the dated discovery snapshot and the census host list.
 *
 * `snapshot` is the stored discovery capture (`rows[]` carry `index`, `host`, `accepts[]`).
 * `censusHosts` is the census host file or host name array.
 */
export function deriveHostCensus({ snapshot, censusHosts, at, hostSource, snapshotPath }) {
  if (!snapshot || !Array.isArray(snapshot.rows)) {
    throw new TypeError("host-census: the discovery snapshot has no rows[] array");
  }
  const hosts = hostsOfInput(censusHosts);
  const hostSet = new Set(hosts);
  const atDate = String(at ?? snapshot?.at ?? censusHosts?.at ?? "");
  if (!DATE.test(atDate)) throw new Error(`host-census: at "${atDate}" is not a YYYY-MM-DD date`);

  /** host -> { sources:Set, payees: Map<payee, Set<resourceKey>> } */
  const byHost = new Map();
  for (const row of snapshot.rows) {
    const host = hostOfRow(row);
    if (!host || !hostSet.has(host)) continue;
    const entry = byHost.get(host) ?? { sources: new Set(), payees: new Map() };
    if (row.index) entry.sources.add(String(row.index));
    const resourceKey = `${String(row.index ?? "")}|${String(row.url ?? "")}`;
    for (const payee of payeesOf(row)) {
      const resources = entry.payees.get(payee) ?? new Set();
      resources.add(resourceKey);
      entry.payees.set(payee, resources);
    }
    byHost.set(host, entry);
  }

  const rows = [];
  const byPayee = new Map();
  let hostsWithPayeeSet = 0;
  let hostsWithMultiplePayees = 0;
  for (const host of hosts) {
    const entry = byHost.get(host);
    if (!entry) {
      rows.push({
        host,
        payee_count: null,
        payee_set: null,
        top_payee: null,
        payee_sources: [],
      });
      continue;
    }
    const payeeSet = [...entry.payees.keys()].sort();
    const counts = [...entry.payees.entries()].map(([payee, resources]) => [payee, resources.size]);
    counts.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const topPayee = counts.length > 0 ? counts[0][0] : null;
    rows.push({
      host,
      payee_count: payeeSet.length,
      payee_set: payeeSet,
      top_payee: topPayee,
      payee_sources: [...entry.sources].sort(),
    });
    if (payeeSet.length > 0) hostsWithPayeeSet += 1;
    if (payeeSet.length > 1) hostsWithMultiplePayees += 1;
    for (const payee of payeeSet) {
      const list = byPayee.get(payee) ?? [];
      list.push(host);
      byPayee.set(payee, list);
    }
  }

  const sharedPayees = [...byPayee.entries()]
    .filter(([, hostList]) => hostList.length > 1)
    .map(([payee, hostList]) => ({
      payee,
      host_count: hostList.length,
      hosts: [...hostList].sort(),
    }))
    .sort((a, b) => b.host_count - a.host_count || a.payee.localeCompare(b.payee));

  return {
    schema: HOST_CENSUS_SCHEMA,
    at: atDate,
    source: {
      cdp: "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources",
      circle: "https://api.circle.com/v2/x402/discovery/resources",
    },
    census: {
      hosts: hosts.length,
      hostSource: hostSource ?? null,
      snapshot: snapshotPath ?? null,
      payeeSources: ["cdp", "circle"],
    },
    boundaries: {
      payoutAddressShared:
        "the observatory's payoutAddressShared is a boolean that names no address; it is not a payee_set and is never used as one here",
      shared_payee:
        "two hostnames sharing a payee is a shared settlement address, not proof of the same operator or company",
    },
    summary: {
      hosts: hosts.length,
      hosts_with_payee_set: hostsWithPayeeSet,
      hosts_without_payee_set: hosts.length - hostsWithPayeeSet,
      hosts_with_multiple_payees: hostsWithMultiplePayees,
      distinct_payees: byPayee.size,
      shared_payees: sharedPayees.length,
    },
    rows,
    shared_payees: sharedPayees,
  };
}

/** Validate a derived or committed host-census record; empty array means publishable. */
export function validateHostCensus(record) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!record || typeof record !== "object") return ["the host census is not an object"];
  if (record.schema !== HOST_CENSUS_SCHEMA) fail(`schema is "${record.schema}", expected ${HOST_CENSUS_SCHEMA}`);
  if (!DATE.test(String(record.at ?? ""))) fail("at is not a YYYY-MM-DD date");
  if (!Array.isArray(record.rows) || record.rows.length === 0) fail("rows[] is missing or empty");
  if (!Array.isArray(record.shared_payees)) fail("shared_payees[] is missing");
  const seenHosts = new Set();
  const payeeHosts = new Map();
  let withSet = 0;
  let multi = 0;
  for (const row of record.rows ?? []) {
    if (!row || typeof row !== "object") {
      fail("a row is not an object");
      continue;
    }
    if (typeof row.host !== "string" || row.host.trim() === "") {
      fail("a row has no host");
      continue;
    }
    if (row.host !== row.host.toLowerCase()) fail(`${row.host}: host is not lower-cased`);
    if (seenHosts.has(row.host)) fail(`${row.host}: duplicate host row`);
    seenHosts.add(row.host);
    if ("payoutAddressShared" in row) fail(`${row.host}: payoutAddressShared is not a payee set and must not be stored as one`);
    const set = row.payee_set;
    const count = row.payee_count;
    if (set === null || count === null) {
      if (set !== null || count !== null || row.top_payee !== null) {
        fail(`${row.host}: unknown payee row mixes null and non-null fields`);
      }
      if (!Array.isArray(row.payee_sources) || row.payee_sources.length !== 0) {
        fail(`${row.host}: unknown payee row must have no payee_sources`);
      }
      continue;
    }
    if (!Array.isArray(set)) {
      fail(`${row.host}: payee_set is not an array`);
      continue;
    }
    if (!Number.isInteger(count) || count < 0) fail(`${row.host}: payee_count is not a non-negative integer`);
    if (count !== set.length) fail(`${row.host}: payee_count ${count} != payee_set length ${set.length}`);
    const unique = new Set();
    for (const payee of set) {
      if (typeof payee !== "string" || payee.trim() === "") fail(`${row.host}: payee_set has an empty or non-string entry`);
      else if (payee !== payee.toLowerCase()) fail(`${row.host}: payee "${payee}" is not lower-cased`);
      else if (unique.has(payee)) fail(`${row.host}: payee "${payee}" appears twice in payee_set`);
      else unique.add(payee);
    }
    if (set.length > 0 && typeof row.top_payee !== "string") fail(`${row.host}: top_payee is missing while payee_set is non-empty`);
    if (typeof row.top_payee === "string" && !unique.has(row.top_payee)) fail(`${row.host}: top_payee is not in payee_set`);
    if (!Array.isArray(row.payee_sources)) fail(`${row.host}: payee_sources is not a list`);
    if (set.length > 0) withSet += 1;
    if (set.length > 1) multi += 1;
    for (const payee of unique) {
      const list = payeeHosts.get(payee) ?? [];
      list.push(row.host);
      payeeHosts.set(payee, list);
    }
  }
  const derivedShared = [...payeeHosts.entries()].filter(([, list]) => list.length > 1).length;
  const summary = record.summary;
  if (!summary || typeof summary !== "object") fail("summary is missing");
  else {
    if (summary.hosts !== seenHosts.size) fail(`summary.hosts ${summary.hosts} != rows ${seenHosts.size}`);
    if (summary.hosts_with_payee_set !== withSet) fail(`summary.hosts_with_payee_set ${summary.hosts_with_payee_set} != rows ${withSet}`);
    if (summary.hosts_without_payee_set !== seenHosts.size - withSet) fail("summary.hosts_without_payee_set disagrees with rows");
    if (summary.hosts_with_multiple_payees !== multi) fail(`summary.hosts_with_multiple_payees ${summary.hosts_with_multiple_payees} != rows ${multi}`);
    if (summary.distinct_payees !== payeeHosts.size) fail(`summary.distinct_payees ${summary.distinct_payees} != rows ${payeeHosts.size}`);
    if (summary.shared_payees !== derivedShared) fail(`summary.shared_payees ${summary.shared_payees} != rows ${derivedShared}`);
  }
  for (const entry of record.shared_payees ?? []) {
    if (!entry || typeof entry.payee !== "string" || entry.payee !== entry.payee.toLowerCase()) {
      fail("shared_payees has a missing or non-lower-cased payee");
      continue;
    }
    const expected = payeeHosts.get(entry.payee)?.length ?? 0;
    if (entry.host_count !== expected) fail(`shared payee ${entry.payee}: host_count ${entry.host_count} != rows ${expected}`);
    if (!Array.isArray(entry.hosts) || entry.hosts.length !== entry.host_count) fail(`shared payee ${entry.payee}: hosts[] does not match host_count`);
  }
  const expectedShared = [...payeeHosts.entries()].filter(([, list]) => list.length > 1).map(([p]) => p).sort();
  const storedShared = (record.shared_payees ?? []).map((entry) => entry?.payee).sort();
  if (JSON.stringify(expectedShared) !== JSON.stringify(storedShared)) fail("shared_payees[] does not list exactly the payees on more than one host");
  if (typeof record.boundaries?.payoutAddressShared !== "string" || !/not a payee_set/i.test(record.boundaries.payoutAddressShared)) {
    fail("boundaries.payoutAddressShared must say the boolean is not a payee_set");
  }
  return problems;
}
