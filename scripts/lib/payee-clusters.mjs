/**
 * Income by payee cluster (#1789 / R725 / R726).
 *
 * The market page ranks payees one address at a time, which is the wrong unit for a seller that
 * publishes several addresses (an EVM and a Solana address on one host) and for the repeat warning:
 * `income7dUsd` is the payee's own 7-day USDC inflow, repeated on *every* host that shares the
 * payee (R726: kopachelli's 363 hosts all show $1.652848; x402tookit's 160 all show $2.70). Summing
 * that column over hosts counts one seller once per hostname; the 12-20 capture's raw host sum is
 * $563,701,967 and almost all of it is one zero-address host (R725).
 *
 * So this module does two things, and states both:
 *
 *   1. **A cluster is R724's seller unit**: payees named on the same host are one seller,
 *      transitively (connected components of the host-payee graph). One payee on many hosts is
 *      still one cluster; an operator's EVM+Solana addresses on one host are one cluster.
 *   2. **Income is de-duplicated per payee, never per host**: one host contributes its inflow once,
 *      to its primary `payTo` (the market's rule), and a payee's identical value repeated on many
 *      hosts is one figure (R148/R726). A cluster's income is the sum of its payees' de-duplicated
 *      incomes.
 *
 * The result is the point of the row: **host count and income are anti-correlated at the top**.
 * The 1-host `developers.ethos.network` cluster is the largest income; the 124-host kopachelli
 * fleet earns $1.65. A list ranked by host count would put the fleet first and be wrong about the
 * market.
 *
 * Every input is a committed or dated row array; no network, no re-sweep.
 */

/** The zero EVM address in any case. */
export const ZERO_ADDRESS = /^0x0{40}$/;

/**
 * Non-receivable sinks, lower-case: the zero address and the canonical burn sentinel. The same two
 * addresses `@paystage/preflight` refuses as `NON_RECEIVABLE`; a host naming one has no payable
 * address, so its inflow is unattributed and is not a seller's income (R674/R676).
 */
export const NON_RECEIVABLE_ADDRESSES = Object.freeze([
  "0x0000000000000000000000000000000000000000",
  "0x000000000000000000000000000000000000dead",
]);

const NON_RECEIVABLE_SET = new Set(NON_RECEIVABLE_ADDRESSES);

/** The same two addresses are refused by `@paystage/preflight` and counted by `LISTS.nonReceivable`. */

/** True for any address in the non-receivable set, in any case. */
export function isNonReceivableAddress(value) {
  return typeof value === "string" && NON_RECEIVABLE_SET.has(value.trim().toLowerCase());
}

/**
 * R724's seller rule, verbatim in meaning and kept as one exported string so the page cannot print
 * a cluster count without it. The seller count on `/price-index/advertised` uses the same rule.
 */
export const SELLER_CLUSTER_RULE =
  "A seller is a co-occurrence cluster of payees: payees named on the same host are one seller, " +
  "transitively (connected components of the host-payee graph), so an operator's EVM and Solana addresses " +
  "on one host count as one seller, and one payee appearing on many hosts is still one seller. " +
  "Payees whose hosts never share an address stay separate sellers.";

/** R726's income rule, printed beside every cluster figure. */
export const CLUSTER_INCOME_RULE =
  "income7dUsd is the payee's own 7-day USDC inflow, repeated on every host that shares the payee. " +
  "A cluster's income is the sum of its payees' de-duplicated incomes: one host contributes once, to its " +
  "primary payTo, and an identical value on several hosts is one figure. It is never the host count times a value.";

/** The schema of the committed cluster artefact. */
export const PAYEE_CLUSTERS_SCHEMA = "paystage-payee-clusters/v1";

/** How many income clusters and host fleets the artefact publishes. */
export const CLUSTER_LIST_SIZE = 10;
export const HOST_FLEET_SIZE = 5;

/** A host with more than this many hosts in its cluster is a fleet worth counting (R725's ">20"). */
export const FLEET_HOST_THRESHOLD = 20;

/** The capture writes its figures as strings ("14625.847361"); a number is accepted too. */
const finite = (value) => {
  const parsed = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(parsed) ? parsed : 0;
};
const round2 = (value) => Math.round(value * 100) / 100;
const round4 = (value) => Math.round(value * 10000) / 10000;

/** One advertised address, normalised; null for empty or a non-receivable sink. */
export function normalisePayee(value) {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  if (address === "" || NON_RECEIVABLE_SET.has(address)) return null;
  return address;
}

/** Every distinct receivable payee on a sweep row: its primary payTo plus each advertised accept. */
export function rowPayees(row) {
  const found = new Set();
  const primary = normalisePayee(row?.payTo);
  if (primary !== null) found.add(primary);
  for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) {
    const payee = normalisePayee(accept?.payTo);
    if (payee !== null) found.add(payee);
  }
  for (const value of Array.isArray(row?.payees) ? row.payees : []) {
    const payee = normalisePayee(value);
    if (payee !== null) found.add(payee);
  }
  return [...found].sort();
}

/**
 * The shortest host suffix that names a cluster's family, for a readable label.
 *
 * A cluster is a set of hosts, often a fleet on one domain (`*.kopachelli.workers.dev`) or a pair of
 * related hosts (`*.x402tookit.com` plus one render host). The label is the most common 2- or
 * 3-label suffix, preferring the longer one on a tie, so `kopachelli.workers.dev` beats
 * `workers.dev` when every host shares both. It is a label, not an operator count.
 */
export function hostFamily(hosts) {
  const counts = new Map();
  for (const host of hosts) {
    const labels = String(host).toLowerCase().split(".");
    for (const size of [2, 3]) {
      if (labels.length < size) continue;
      const suffix = labels.slice(-size).join(".");
      counts.set(suffix, (counts.get(suffix) ?? 0) + 1);
    }
  }
  let best = null;
  for (const [suffix, count] of counts) {
    const size = suffix.split(".").length;
    if (best === null || count > best.count || (count === best.count && size > best.size)) {
      best = { suffix, count, size };
    }
  }
  return best === null ? "no host" : best.suffix;
}

/**
 * Derive the cluster record from the dated host sweep and observatory volume rows.
 *
 * `sweepRows` carry `host`, `payTo` and `accepts[].payTo`; `volumeRows` carry `host` and
 * `income7dUsd`. A host whose challenge names a non-receivable address is excluded whole, exactly as
 * the market's income block excludes it.
 */
export function derivePayeeClusters(sweepRows, volumeRows) {
  if (!Array.isArray(sweepRows)) throw new Error("payee-clusters: the sweep rows are not an array");
  if (!Array.isArray(volumeRows)) throw new Error("payee-clusters: the volume rows are not an array");

  const volumeByHost = new Map();
  for (const row of volumeRows) {
    if (!row || typeof row.host !== "string") continue;
    volumeByHost.set(row.host.trim().toLowerCase(), row);
  }

  const hostPayees = new Map();
  let volumeRows_ = 0;
  let excludedNonReceivable = 0;
  let noPayee = 0;
  let rawHostSum = 0;
  let excludedIncome = 0;
  const excludedHosts = [];

  for (const row of sweepRows) {
    if (!row || typeof row.host !== "string") continue;
    const host = row.host.trim().toLowerCase();
    if (!volumeByHost.has(host)) continue;
    volumeRows_ += 1;
    const income = finite(volumeByHost.get(host)?.income7dUsd);
    rawHostSum += income;
    const advertised = [row.payTo, ...(Array.isArray(row.accepts) ? row.accepts.map((accept) => accept?.payTo) : [])];
    const namesNonReceivable = advertised.some(isNonReceivableAddress);
    if (namesNonReceivable) {
      excludedNonReceivable += 1;
      excludedIncome += income;
      excludedHosts.push({
        host: String(row.host).trim(),
        payees: [...new Set(advertised.filter((value) => typeof value === "string" && value.trim() !== "").map((value) => value.trim().toLowerCase()))].sort(),
        incomeUsd: round4(income),
      });
      continue;
    }
    const payees = rowPayees(row);
    if (payees.length === 0) {
      noPayee += 1;
      continue;
    }
    const primary = normalisePayee(row.payTo) ?? payees[0];
    hostPayees.set(host, { payees, primary });
  }

  const parent = new Map();
  const find = (address) => {
    let root = address;
    while (parent.get(root) !== root) root = parent.get(root);
    let current = address;
    while (parent.get(current) !== root) {
      const next = parent.get(current);
      parent.set(current, root);
      current = next;
    }
    return root;
  };
  const add = (address) => {
    if (!parent.has(address)) parent.set(address, address);
  };
  const union = (a, b) => {
    add(a);
    add(b);
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootA, rootB);
  };

  for (const { payees } of hostPayees.values()) {
    add(payees[0]);
    for (const payee of payees.slice(1)) union(payees[0], payee);
  }

  /**
   * Per cluster: the distinct income values its hosts report. A cluster is one seller (R724), so the
   * same value repeated on several of its hosts is one figure (R726) and a different value is a
   * separately-accounted product, exactly as R148 says one level down.
   */
  const clusterValues = new Map();
  const clusterHosts = new Map();
  for (const [host, { primary }] of hostPayees) {
    const income = finite(volumeByHost.get(host)?.income7dUsd);
    const root = find(primary);
    if (!clusterValues.has(root)) clusterValues.set(root, new Set());
    clusterValues.get(root).add(income);
    if (!clusterHosts.has(root)) clusterHosts.set(root, new Set());
    clusterHosts.get(root).add(host);
  }

  const clusterMembers = new Map();
  for (const payee of parent.keys()) {
    const root = find(payee);
    if (!clusterMembers.has(root)) clusterMembers.set(root, []);
    clusterMembers.get(root).push(payee);
  }

  /** The exact income per cluster; rounded once in the published rows, so the total is not a sum of roundings. */
  const exact = new Map();
  const clusters = [...clusterMembers.entries()].map(([root, members]) => {
    const hosts = [...(clusterHosts.get(root) ?? [])].sort();
    const income = [...(clusterValues.get(root) ?? [])].reduce((sum, value) => sum + value, 0);
    exact.set(root, income);
    return {
      root,
      hosts,
      hostCount: hosts.length,
      payees: members.sort(),
      incomeUsd: round2(income),
      label: hostFamily(hosts),
    };
  });

  const totalIncome = round2([...exact.values()].reduce((sum, value) => sum + value, 0));
  if (totalIncome <= 0) throw new Error("payee-clusters: the joined capture has no income");

  const byIncome = [...clusters].sort((a, b) => exact.get(b.root) - exact.get(a.root) || b.hostCount - a.hostCount || a.label.localeCompare(b.label));
  const topClusters = byIncome.slice(0, CLUSTER_LIST_SIZE).map((cluster, index) => ({
    rank: index + 1,
    label: cluster.label,
    payees: cluster.payees,
    hosts: cluster.hostCount,
    incomeUsd: cluster.incomeUsd,
    share: round4(cluster.incomeUsd / totalIncome),
  }));
  const topTenUsd = round2(topClusters.reduce((sum, row) => sum + row.incomeUsd, 0));

  const byHosts = [...clusters].sort((a, b) => b.hostCount - a.hostCount || exact.get(b.root) - exact.get(a.root) || a.label.localeCompare(b.label));
  const hostFleets = byHosts.slice(0, HOST_FLEET_SIZE).map((cluster, index) => ({
    rank: index + 1,
    label: cluster.label,
    payees: cluster.payees,
    hosts: cluster.hostCount,
    incomeUsd: cluster.incomeUsd,
    share: round4(cluster.incomeUsd / totalIncome),
  }));

  return {
    schema: PAYEE_CLUSTERS_SCHEMA,
    rule: SELLER_CLUSTER_RULE,
    incomeRule: CLUSTER_INCOME_RULE,
    population: {
      volumeRows: volumeRows_,
      hostsWithReceivablePayee: hostPayees.size,
      excludedNonReceivableHosts: excludedNonReceivable,
      noPayeeHosts: noPayee,
      payees: parent.size,
      clusters: clusters.length,
      singleHostClusters: clusters.filter((cluster) => cluster.hostCount === 1).length,
      clustersOverHostThreshold: clusters.filter((cluster) => cluster.hostCount > FLEET_HOST_THRESHOLD).length,
    },
    income7dUsd: {
      totalUsd: totalIncome,
      rawHostSumUsd: round2(rawHostSum),
      excludedUsd: round2(excludedIncome),
      excludedShareOfRawSum: rawHostSum > 0 ? round4(excludedIncome / rawHostSum) : null,
      topTenUsd,
      topTenShare: round4(topTenUsd / totalIncome),
    },
    excluded: excludedHosts.sort((a, b) => b.incomeUsd - a.incomeUsd || a.host.localeCompare(b.host)),
    topClusters,
    hostFleets,
  };
}

/** Throw on the first broken promise; the CLI turns it into exit 1 and a printed reason. */
export function assertPayeeClusters(record) {
  const fail = (message) => {
    throw new Error(`payee-clusters: ${message}`);
  };
  if (record === null || typeof record !== "object") fail("the record is not an object");
  if (record.schema !== PAYEE_CLUSTERS_SCHEMA) fail(`schema is ${String(record.schema)}, expected ${PAYEE_CLUSTERS_SCHEMA}`);
  if (record.rule !== SELLER_CLUSTER_RULE) fail("the seller cluster rule is missing or changed");
  if (record.incomeRule !== CLUSTER_INCOME_RULE) fail("the per-payee income rule is missing or changed");

  const population = record.population ?? {};
  const income = record.income7dUsd ?? {};
  for (const field of ["hostsWithReceivablePayee", "payees", "clusters"]) {
    if (!Number.isInteger(population[field]) || population[field] <= 0) fail(`population.${field} is not a positive integer`);
  }
  if (!(population.payees <= population.clusters * 4)) fail("more payees than clusters can account for");
  if (!(income.totalUsd > 0)) fail("the income total is not positive");
  if (!(income.topTenShare > 0 && income.topTenShare <= 1)) fail("the top-ten share is outside (0, 1]");
  if (!Number.isFinite(income.rawHostSumUsd) || !Number.isFinite(income.excludedUsd)) {
    fail("the raw host sum or the excluded income is not a finite number");
  }
  if (income.rawHostSumUsd < income.totalUsd - 0.01) fail("the raw host sum is smaller than the de-duplicated total");
  if (income.excludedUsd < 0) fail("the excluded income is negative");
  if (!Array.isArray(record.excluded)) fail("the excluded non-receivable rows are missing");
  const excludedSum = round2(record.excluded.reduce((sum, row) => sum + Number(row?.incomeUsd ?? 0), 0));
  if (Math.abs(excludedSum - income.excludedUsd) > 0.01) fail("the excluded rows do not sum to the excluded income");
  if (income.rawHostSumUsd > 0) {
    const expectedShare = round4(income.excludedUsd / income.rawHostSumUsd);
    if (Math.abs(income.excludedShareOfRawSum - expectedShare) > 1e-9) fail("the excluded share does not re-derive");
  }
  for (const row of record.excluded) {
    if (typeof row?.host !== "string" || row.host === "") fail("an excluded row has no host");
    if (!Array.isArray(row?.payees) || row.payees.length === 0) fail(`excluded row ${String(row?.host)} names no payee`);
    if (!row.payees.some((address) => NON_RECEIVABLE_SET.has(String(address).toLowerCase()))) {
      fail(`excluded row ${row.host} names no non-receivable address`);
    }
  }

  const top = record.topClusters;
  if (!Array.isArray(top) || top.length < 1 || top.length > CLUSTER_LIST_SIZE) {
    fail(`the top-cluster list is not 1..${CLUSTER_LIST_SIZE} rows`);
  }
  top.forEach((row, index) => {
    if (row.rank !== index + 1) fail(`cluster rank ${row.rank} is not position ${index + 1}`);
    if (index > 0 && row.incomeUsd > top[index - 1].incomeUsd) fail("the top-cluster list is not ranked by income");
    if (!Number.isInteger(row.hosts) || row.hosts < 1) fail(`cluster ${row.rank} has no host count`);
    if (!Array.isArray(row.payees) || row.payees.length < 1) fail(`cluster ${row.rank} has no payee`);
    if (Math.abs(row.share - round4(row.incomeUsd / income.totalUsd)) > 1e-9) fail(`cluster ${row.rank} share does not re-derive`);
  });
  const topSum = round2(top.reduce((sum, row) => sum + row.incomeUsd, 0));
  if (Math.abs(income.topTenUsd - topSum) > 0.01) fail("the top-ten income is not the top-cluster list's sum");
  if (Math.abs(income.topTenShare - round4(topSum / income.totalUsd)) > 1e-9) fail("the top-ten share does not re-derive");

  const fleets = record.hostFleets;
  if (!Array.isArray(fleets) || fleets.length < 1 || fleets.length > HOST_FLEET_SIZE) {
    fail(`the host-fleet list is not 1..${HOST_FLEET_SIZE} rows`);
  }
  fleets.forEach((row, index) => {
    if (row.rank !== index + 1) fail(`fleet rank ${row.rank} is not position ${index + 1}`);
    if (index > 0 && row.hosts > fleets[index - 1].hosts) fail("the host-fleet list is not ranked by host count");
    if (!Number.isInteger(row.hosts) || row.hosts < 1) fail(`fleet ${row.rank} has no host count`);
    if (!(row.incomeUsd >= 0)) fail(`fleet ${row.rank} has no income figure`);
  });

  /** The row's whole point: a 1-host seller can outrank a many-host fleet on income. */
  const biggestFleet = fleets[0];
  const topSeller = top[0];
  if (!(topSeller.incomeUsd > biggestFleet.incomeUsd)) {
    fail("the largest income cluster does not out-earn the biggest host fleet, so the anti-correlation is not shown");
  }
  return record;
}
