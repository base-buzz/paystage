/**
 * The payee-de-duplicated price distribution beside the host-listing one (#1116 / R323).
 *
 * The price record has one row per observatory **host listing**, so its percentiles count a seller once for
 * every hostname that seller runs. R323 measured that the observatory snapshot repeats the same three
 * 7-day figures (`payers7d`, `income7dUsd`, `transfers7d`) on 3,742 of the 4,529 matched hosts — 329
 * multi-host groups — and collapsing each group to its cheapest endpoint moves p90 from $0.05 to $0.03.
 *
 * The grouping is a **proxy**, and every published figure labels it as one: the capture carries a
 * `payoutAddressShared` boolean and no address, so identical figures can coincide by chance. It is a lower
 * bound on sharing, never a payee census. Two rules keep the arithmetic honest:
 *
 *   1. **Two hosts sharing the three figures are one group in the payee set**, priced at the group's
 *      cheapest quoted endpoint (the same per-provider method the host-listing distribution uses).
 *   2. **A host with no snapshot record is a singleton group, never dropped** — R323 matched 4,529 of
 *      4,723 and kept the remaining 194 as singletons, which is what makes the group count 1,310 rather
 *      than 1,116.
 *
 * The guard re-derives every count, group and percentile from the committed capture and provider rows; a
 * duplicate group, a missing host, a dropped unmatched host or a stale figure is named rather than trusted.
 */
import { percentile } from "./provider-resources.mjs";

export const PAYEE_GROUPS_SCHEMA = "paystage-provider-payee-groups/v1";
export const PAYEE_FIGURES_SCHEMA = "paystage-provider-payee-figures/v1";

export const PAYEE_PROXY_LABEL = "payee groups (identical-figures proxy)";
export const PAYEE_PROXY_NOTE =
  "Two hosts are treated as one payee when their 7-day (payers7d, income7dUsd, transfers7d) figures are identical. " +
  "The snapshot carries no payout address, so identical figures can coincide: this is a proxy and a lower bound on sharing, not an address census.";
export const PAYEE_GROUP_METHOD =
  "one price per group = the group's cheapest priced endpoint; unmatched hosts are singleton groups and never dropped; percentile = nearest-rank over the group prices (never interpolated)";

const finiteNumber = (value) => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
};

/** The exact identity R323 used: all three figures must match, nothing else is inferred. */
export function observationSignature(row) {
  const parts = [row?.payers7d, row?.income7dUsd, row?.transfers7d].map(finiteNumber);
  if (parts.some((part) => part === null)) return null;
  return parts.map((part) => String(part)).join("|");
}

export function pricePercentiles(prices) {
  return {
    p50Usd: percentile(prices, 0.5),
    p90Usd: percentile(prices, 0.9),
    p95Usd: percentile(prices, 0.95),
  };
}

/** Every problem with the committed capture's coverage of the provider rows. */
export function figuresCoverageProblems(providerRecord, figuresCapture) {
  const problems = [];
  const providers = Array.isArray(providerRecord?.providers) ? providerRecord.providers : [];
  const rows = Array.isArray(figuresCapture?.rows) ? figuresCapture.rows : [];
  const missingHosts = Array.isArray(figuresCapture?.missingHosts) ? figuresCapture.missingHosts : [];
  if (providers.length === 0) problems.push("the provider record has no provider rows to join");
  if (!Array.isArray(figuresCapture?.rows)) problems.push("the figures capture has no rows array");
  const providerHosts = new Set(providers.map((row) => String(row?.host ?? "").toLowerCase()));
  if (providerHosts.size !== providers.length) problems.push("the provider record has duplicate host rows");

  const seenRows = new Set();
  for (const row of rows) {
    const host = String(row?.host ?? "").toLowerCase();
    if (host === "") {
      problems.push("a figures capture row has no host");
      continue;
    }
    if (seenRows.has(host)) problems.push(`figures capture names ${host} more than once`);
    seenRows.add(host);
    if (!providerHosts.has(host)) problems.push(`figures capture names ${host}, which is not a provider host`);
    if (observationSignature(row) === null) problems.push(`figures capture row ${host} is missing one of the three signature figures`);
  }

  const seenMissing = new Set();
  for (const value of missingHosts) {
    const host = String(value ?? "").toLowerCase();
    if (host === "") {
      problems.push("a missing host entry is empty");
      continue;
    }
    if (seenMissing.has(host)) problems.push(`missingHosts names ${host} more than once`);
    seenMissing.add(host);
    if (!providerHosts.has(host)) problems.push(`missingHosts names ${host}, which is not a provider host`);
    if (seenRows.has(host)) problems.push(`${host} is both in rows and in missingHosts`);
  }

  for (const host of providerHosts) {
    if (!seenRows.has(host) && !seenMissing.has(host)) problems.push(`provider host ${host} is neither joined nor named as missing`);
  }
  return problems;
}

/**
 * Derive the grouping and both distributions from the committed provider record and figures capture.
 * Throws on an uncovered/duplicated input because a wrong population must not be written at all.
 */
export function deriveProviderPayeeGroups(providerRecord, figuresCapture) {
  const coverage = figuresCoverageProblems(providerRecord, figuresCapture);
  if (coverage.length > 0) throw new Error(`provider-payee-groups: ${coverage[0]}`);

  const providers = [...providerRecord.providers].sort((a, b) => a.host.localeCompare(b.host));
  const byHost = new Map(
    (figuresCapture.rows ?? []).map((row) => [String(row.host).toLowerCase(), row]),
  );

  const groups = new Map();
  let matchedHosts = 0;
  let payoutAddressSharedHosts = 0;
  for (const provider of providers) {
    const host = String(provider.host).toLowerCase();
    const observed = byHost.get(host) ?? null;
    if (observed) {
      matchedHosts += 1;
      if (observed.payoutAddressShared === true) payoutAddressSharedHosts += 1;
    }
    const signature = observed ? observationSignature(observed) : null;
    /** A host with no snapshot record is its own singleton group, never dropped. */
    const key = signature === null ? `unmatched:${host}` : `sig:${signature}`;
    if (!groups.has(key)) groups.set(key, { signature, hosts: [], prices: [], payoutAddressSharedHosts: 0 });
    const group = groups.get(key);
    group.hosts.push(provider.host);
    group.prices.push(provider.priceUsd);
    if (observed?.payoutAddressShared === true) group.payoutAddressSharedHosts += 1;
  }

  const rows = [...groups.values()]
    .map((group) => ({
      signature: group.signature,
      hosts: [...group.hosts].sort(),
      priceUsd: Math.min(...group.prices),
      /** The snapshot's shared-payout flag for every member; never a payee address (R22). */
      payoutAddressShared:
        group.hosts.length > 1 && group.payoutAddressSharedHosts === group.hosts.length,
    }))
    .sort((a, b) => a.priceUsd - b.priceUsd || a.hosts[0].localeCompare(b.hosts[0]));

  const hostPrices = providers.map((provider) => provider.priceUsd);
  const groupPrices = rows.map((group) => group.priceUsd);
  const multiHostGroups = rows.filter((group) => group.hosts.length > 1);
  const hostsSharingFigures = multiHostGroups.reduce((sum, group) => sum + group.hosts.length, 0);

  return {
    schema: PAYEE_GROUPS_SCHEMA,
    source: {
      providerRecord: "apps/console/src/lib/provider-resources.generated.json",
      providerCapturedOn: providerRecord.source?.capturedOn ?? null,
      providerDetailReadOn: providerRecord.source?.detailReadOn ?? null,
      snapshot: figuresCapture.capture?.file ?? figuresCapture.source?.file ?? null,
      capturedOn: figuresCapture.capture?.at ?? figuresCapture.source?.capturedOn ?? null,
      snapshotRecords: figuresCapture.capture?.rows ?? figuresCapture.source?.snapshotRecords ?? null,
      matchedHosts,
      unmatchedHosts: providers.length - matchedHosts,
    },
    grouping: {
      label: PAYEE_PROXY_LABEL,
      proxy: true,
      signatureFields: ["payers7d", "income7dUsd", "transfers7d"],
      note: PAYEE_PROXY_NOTE,
      unmatched: "a host with no snapshot record is a singleton group, never dropped",
      method: PAYEE_GROUP_METHOD,
    },
    hostListings: {
      label: "host listings",
      population: providers.length,
      ...pricePercentiles(hostPrices),
    },
    payeeGroups: {
      label: PAYEE_PROXY_LABEL,
      population: rows.length,
      proxy: true,
      ...pricePercentiles(groupPrices),
      matchedHosts,
      unmatchedHosts: providers.length - matchedHosts,
      multiHostGroups: multiHostGroups.length,
      hostsSharingFigures,
      payoutAddressSharedHosts,
      payoutAddressSharedShare: matchedHosts > 0 ? payoutAddressSharedHosts / matchedHosts : null,
    },
    groups: rows,
  };
}

/**
 * Re-derive the artefact from the committed inputs and list every disagreement. The duplicate check is
 * explicit: an identical-figures signature may appear in only one group, and the payee population must
 * count that group once — counting the same figures twice is red, named as a duplicate.
 */
export function payeeGroupProblems(providerRecord, figuresCapture, artefact) {
  const problems = figuresCoverageProblems(providerRecord, figuresCapture).map((problem) => `source: ${problem}`);
  if (!artefact || typeof artefact !== "object") return [...problems, "artefact is not a JSON object"];
  if (artefact.schema !== PAYEE_GROUPS_SCHEMA) problems.push(`schema is "${artefact.schema}", expected ${PAYEE_GROUPS_SCHEMA}`);

  const providers = Array.isArray(providerRecord?.providers) ? providerRecord.providers : [];
  const pricesByHost = new Map(providers.map((provider) => [String(provider.host).toLowerCase(), provider.priceUsd]));
  const observedByHost = new Map((figuresCapture?.rows ?? []).map((row) => [String(row.host).toLowerCase(), row]));
  const groups = Array.isArray(artefact.groups) ? artefact.groups : [];
  if (!Array.isArray(artefact.groups)) problems.push("artefact has no groups array");

  const seenSignatures = new Map();
  const seenHosts = new Map();
  for (const [index, group] of groups.entries()) {
    const where = `group ${index + 1}`;
    if (!Array.isArray(group?.hosts) || group.hosts.length === 0) {
      problems.push(`${where}: no hosts`);
      continue;
    }
    if (group.signature === null) {
      if (group.hosts.length !== 1) problems.push(`${where}: an unmatched singleton group claims ${group.hosts.length} hosts`);
    } else {
      if (seenSignatures.has(group.signature)) {
        problems.push(
          `${where}: signature ${group.signature} already belongs to group ${seenSignatures.get(group.signature)} — two hosts sharing three figures are counted twice in the payee set`,
        );
      } else {
        seenSignatures.set(group.signature, index + 1);
      }
    }
    for (const rawHost of group.hosts) {
      const host = String(rawHost ?? "").toLowerCase();
      if (seenHosts.has(host)) problems.push(`${where}: host ${host} also appears in group ${seenHosts.get(host)}`);
      seenHosts.set(host, index + 1);
      if (!pricesByHost.has(host)) problems.push(`${where}: host ${host} is not a provider row`);
    }
    const expectedPrice = Math.min(...group.hosts.map((rawHost) => pricesByHost.get(String(rawHost).toLowerCase()) ?? Number.NaN));
    if (group.priceUsd !== expectedPrice) problems.push(`${where}: price is ${group.priceUsd}, the cheapest member price is ${expectedPrice}`);
    const expectedPayoutAddressShared =
      group.hosts.length > 1 &&
      group.hosts.every((rawHost) => observedByHost.get(String(rawHost ?? "").toLowerCase())?.payoutAddressShared === true);
    if (group.payoutAddressShared !== expectedPayoutAddressShared) {
      problems.push(
        `${where}: payoutAddressShared is ${group.payoutAddressShared}, the capture derives ${expectedPayoutAddressShared} for its hosts`,
      );
    }
  }
  for (const host of pricesByHost.keys()) {
    if (!seenHosts.has(host)) problems.push(`provider host ${host} appears in no group`);
  }

  /** Independent re-derivation: group by signature in one pass and count each signature once. */
  const byHost = observedByHost;
  const expectedGroupsByKey = new Map();
  let expectedSharedHosts = 0;
  for (const host of pricesByHost.keys()) {
    const observed = byHost.get(host) ?? null;
    if (observed?.payoutAddressShared === true) expectedSharedHosts += 1;
    const signature = observed ? observationSignature(observed) : null;
    const key = signature === null ? `unmatched:${host}` : `sig:${signature}`;
    const price = pricesByHost.get(host);
    const entry = expectedGroupsByKey.get(key) ?? { price: Number.POSITIVE_INFINITY, hosts: 0 };
    entry.price = Math.min(entry.price, price);
    entry.hosts += 1;
    expectedGroupsByKey.set(key, entry);
  }
  const expectedGroupEntries = [...expectedGroupsByKey.values()];
  const expectedGroups = expectedGroupEntries.map((entry) => entry.price);
  const expectedHostPrices = providers.map((provider) => provider.priceUsd);
  const expectedHost = {
    population: providers.length,
    ...pricePercentiles(expectedHostPrices),
  };
  const expectedPayee = {
    population: expectedGroups.length,
    ...pricePercentiles(expectedGroups),
  };

  for (const [key, value] of Object.entries(expectedHost)) {
    if (artefact.hostListings?.[key] !== value) {
      problems.push(`hostListings.${key} is ${artefact.hostListings?.[key]}, the provider rows derive ${value}`);
    }
  }
  for (const [key, value] of Object.entries(expectedPayee)) {
    if (artefact.payeeGroups?.[key] !== value) {
      const duplicateHint =
        key === "population" && value < (artefact.payeeGroups?.[key] ?? 0) && artefact.payeeGroups?.[key] === providers.length
          ? ` — counts every host as a payee instead of collapsing identical figures (including duplicate hosts sharing three figures)`
          : "";
      problems.push(`payeeGroups.${key} is ${artefact.payeeGroups?.[key]}, the distinct-signature groups derive ${value}${duplicateHint}`);
    }
  }
  if (expectedPayee.population !== (artefact.payeeGroups?.population ?? null) && groups.length === (artefact.payeeGroups?.population ?? -1)) {
    problems.push(
      `payeeGroups.population is ${artefact.payeeGroups?.population} over ${groups.length} groups, the distinct-signature groups derive ${expectedPayee.population} — a host sharing three figures with another was counted twice`,
    );
  }
  if (artefact.payeeGroups?.proxy !== true) problems.push("payeeGroups.proxy must be true — the identical-figures grouping is a proxy");
  if (!/proxy/i.test(String(artefact.grouping?.label ?? ""))) problems.push("grouping.label must name the identical-figures grouping as a proxy");
  if (artefact.source?.matchedHosts !== byHost.size) {
    problems.push(`source.matchedHosts is ${artefact.source?.matchedHosts}, the capture carries ${byHost.size} joined hosts`);
  }
  const missing = Array.isArray(figuresCapture?.missingHosts) ? figuresCapture.missingHosts.length : 0;
  if (artefact.source?.unmatchedHosts !== missing) {
    problems.push(`source.unmatchedHosts is ${artefact.source?.unmatchedHosts}, the capture names ${missing} missing hosts`);
  }
  const expectedMultiHostGroups = expectedGroupEntries.filter((entry) => entry.hosts > 1).length;
  const expectedSharingHosts = expectedGroupEntries.filter((entry) => entry.hosts > 1).reduce((sum, entry) => sum + entry.hosts, 0);
  if (artefact.payeeGroups?.multiHostGroups !== expectedMultiHostGroups) {
    problems.push(`payeeGroups.multiHostGroups is ${artefact.payeeGroups?.multiHostGroups}, the capture derives ${expectedMultiHostGroups}`);
  }
  if (artefact.payeeGroups?.hostsSharingFigures !== expectedSharingHosts) {
    problems.push(`payeeGroups.hostsSharingFigures is ${artefact.payeeGroups?.hostsSharingFigures}, the capture derives ${expectedSharingHosts}`);
  }
  if (artefact.payeeGroups?.payoutAddressSharedHosts !== expectedSharedHosts) {
    problems.push(`payeeGroups.payoutAddressSharedHosts is ${artefact.payeeGroups?.payoutAddressSharedHosts}, the capture carries ${expectedSharedHosts}`);
  }
  return problems;
}

/**
 * #1115: the label a shared-figure activity row must carry. The identical-figures grouping is a proxy,
 * and the snapshot's payoutAddressShared boolean only grounds "one payee" when every member carries it;
 * where the capture cannot ground that, the label says "possibly one payee" and never claims one payee.
 */
export const SHARED_PAYEE_POSSIBLE_LABEL = "possibly one payee";
export const SHARED_PAYEE_TOTAL_SUFFIX = "(payee total)";

export function sharedPayeeActivityLabel({ hostListings, transfers7d, payoutAddressShared }) {
  const count = (value) => (typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("en-US") : "—");
  if (!(hostListings > 1)) return `${count(transfers7d)} transfers`;
  const who = payoutAddressShared
    ? "1 payee"
    : `identical figures across ${count(hostListings)} listings — ${SHARED_PAYEE_POSSIBLE_LABEL}`;
  return `${count(hostListings)} host listings · ${who} · ${count(transfers7d)} transfers ${SHARED_PAYEE_TOTAL_SUFFIX}`;
}

/**
 * Derive the activity rows the price index renders: provider listings with identical recorded
 * `(transfers7d, income7dUsd)` figures are one row. The same figures are R320's observed duplication
 * (the capture carries no per-host payee address); membership in the committed payee-group record and
 * its all-members `payoutAddressShared` flag decide whether the label may say "1 payee".
 */
export function deriveSharedPayeeActivityGroups(providerRecord, payeeGroupRecord) {
  const providers = Array.isArray(providerRecord?.providers) ? providerRecord.providers : [];
  const payeeGroups = Array.isArray(payeeGroupRecord?.groups) ? payeeGroupRecord.groups : [];
  const hostGroup = new Map();
  payeeGroups.forEach((group, index) => {
    for (const rawHost of group?.hosts ?? []) hostGroup.set(String(rawHost ?? "").toLowerCase(), index);
  });

  const groups = new Map();
  for (const provider of providers) {
    if (!provider || typeof provider.host !== "string") continue;
    if (typeof provider.transfers7d !== "number" || typeof provider.income7dUsd !== "number") continue;
    const key = `${provider.transfers7d}|${provider.income7dUsd}`;
    if (!groups.has(key)) groups.set(key, { key, rows: [] });
    groups.get(key).rows.push(provider);
  }

  return [...groups.values()]
    .map(({ key, rows }) => {
      const hosts = rows.map((row) => row.host).sort((a, b) => a.localeCompare(b));
      const payeeGroupIndexes = new Set(
        rows.map((row) => hostGroup.get(String(row.host).toLowerCase())).filter((index) => index !== undefined),
      );
      const onlyPayeeGroup =
        payeeGroupIndexes.size === 1 ? payeeGroups[[...payeeGroupIndexes][0]] : null;
      const payoutAddressShared = Boolean(onlyPayeeGroup?.payoutAddressShared === true);
      const hostListings = rows.length;
      const transfers7d = rows[0].transfers7d;
      const income7dUsd = rows[0].income7dUsd;
      const provider = [...rows].sort(
        (a, b) => (a.priceUsd ?? Number.POSITIVE_INFINITY) - (b.priceUsd ?? Number.POSITIVE_INFINITY) || a.host.localeCompare(b.host),
      )[0];
      return {
        key,
        hosts,
        hostListings,
        transfers7d,
        income7dUsd,
        payoutAddressShared,
        payeeGroupCount: payeeGroupIndexes.size,
        label: sharedPayeeActivityLabel({ hostListings, transfers7d, payoutAddressShared }),
        provider,
        rows,
      };
    })
    .sort(
      (a, b) =>
        b.transfers7d - a.transfers7d ||
        b.hostListings - a.hostListings ||
        a.hosts[0].localeCompare(b.hosts[0]),
    );
}

/**
 * The aggregate guard: rows an aggregate sums must not contain two listings with identical figures.
 * The function is deliberately about the rows, not the total — a total that happens to equal a
 * de-duplicated figure is still wrong if the code counted a shared payee once per listing.
 */
export function sharedPayeeAggregateProblems(rows) {
  if (!Array.isArray(rows)) return ["the aggregate rows are not an array"];
  const byFigures = new Map();
  for (const row of rows) {
    if (!row || typeof row.host !== "string") continue;
    if (typeof row.transfers7d !== "number" || typeof row.income7dUsd !== "number") continue;
    const key = `${row.transfers7d}|${row.income7dUsd}`;
    if (!byFigures.has(key)) byFigures.set(key, []);
    byFigures.get(key).push(row.host);
  }
  const problems = [];
  for (const [key, hosts] of byFigures) {
    if (hosts.length > 1) {
      problems.push(
        `an aggregate sums ${hosts.length} host listings with identical figures (${key}): ${hosts.slice(0, 3).join(", ")}${hosts.length > 3 ? "…" : ""} — count the group once, not once per listing`,
      );
    }
  }
  return problems;
}

/**
 * Static companion for the check: a source that sums `transfers7d`/`income7dUsd` over host rows is
 * the shape that overcounts a shared payee. It names the expression; it does not try to evaluate it.
 */
export function sharedPayeeAggregateSourceProblems(source) {
  if (typeof source !== "string" || source.trim() === "") return [];
  const problems = [];
  const checks = [
    {
      label: "a reduce sums transfers7d/income7dUsd",
      pattern: /\.reduce\([^)]{0,500}(?:transfers7d|income7dUsd)/s,
    },
    {
      label: "a sum/total assignment reads transfers7d/income7dUsd",
      pattern: /\b(?:sum|total)\w*\s*(?:\+=|=)[^;\n]{0,160}(?:transfers7d|income7dUsd)/i,
    },
  ];
  for (const check of checks) {
    if (check.pattern.test(source)) {
      problems.push(`${check.label} — shared-payee rows must be collapsed by their identical-figures group or not summed`);
    }
  }
  return problems;
}
