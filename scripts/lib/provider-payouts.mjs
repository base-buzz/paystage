/**
 * Set `payoutAddressShared` from the actual payout address set, and count shared-payee income once (#1798 / R728).
 *
 * The observatory's own `payoutAddressShared` flag is inconsistent: R728 measured `api.bitrefill.com` and
 * `next.moonbeam.network` sharing the payout set {0x480cd46e…, 03c913…, 5yASL…} and the same Base-USDC day
 * series to the cent, yet only moonbeam carried `payoutAddressShared: true`. The flag is therefore **derived**
 * here from the provider report's `payoutAddresses` list — a host is shared when any of its non-zero payout
 * addresses also appears on another captured host — and the source flag is kept only as
 * `upstreamPayoutAddressShared` so the mismatch is visible.
 *
 * The #1791 income dedupe keys by that **payout address set**, not by the single `payTo`: two hosts whose sets
 * overlap are one payee group even when their advertised/primary payTo differs (bitrefill's sweep payTo is
 * lnbtc `03c913…`, moonbeam's is `0x3574999d…`; keying by either alone would count the same Base income twice).
 * Within a group the income is counted once. Reports of the same shared payee can differ by a few cents because
 * they were read at slightly different moments, so the component publishes the largest member value as the
 * once-counted figure, records the spread, and records host-sum − once as the duplicate removed.
 *
 * Every figure is derived from the committed provider-report capture: no network and no clock here.
 */
export const PAYOUT_REPORT_SCHEMA = "paystage-provider-reports/v1";
export const PAYOUT_DERIVED_SCHEMA = "paystage-provider-payouts/v1";
export const ZERO_ADDRESS = /^0x0{40}$/i;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const numberOrZero = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
const round6 = (value) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;

/** Canonical address key: EVM addresses compare case-insensitively; non-EVM strings keep their case. */
export function canonicalAddress(value) {
  const raw = typeof value === "string" ? value.trim() : typeof value?.address === "string" ? value.address.trim() : "";
  if (raw === "") return null;
  return EVM_ADDRESS.test(raw) ? raw.toLowerCase() : raw;
}

/** The normalised, sorted, non-zero payout address set one provider report declares. */
export function payoutAddressSet(row) {
  const list = Array.isArray(row?.payoutAddresses) ? row.payoutAddresses : [];
  const addresses = new Set();
  for (const entry of list) {
    const key = canonicalAddress(entry);
    if (key === null || ZERO_ADDRESS.test(key)) continue;
    addresses.add(key);
  }
  return [...addresses].sort();
}

/** Stable key for one exact payout address set (not a single payTo). */
export function payoutSetKey(addresses) {
  return [...addresses].sort().join("|");
}

/** The days of `incomeOnBase` in a compact, numeric form; missing days stay an empty array. */
export function incomeOnBaseDays(row) {
  const days = Array.isArray(row?.incomeOnBase?.days) ? row.incomeOnBase.days : [];
  return days
    .map((day) => ({
      day: String(day?.day ?? ""),
      transfers: numberOrZero(day?.transfers),
      usdc: round6(numberOrZero(day?.usdc)),
    }))
    .filter((day) => day.day !== "");
}

/** The provider report's own 7-day income for this host, or null when it is absent. */
export function reportedIncome(row) {
  const direct = row?.provider?.income7dUsd ?? row?.income7dUsd;
  if (direct === undefined || direct === null || direct === "") return null;
  const n = Number(direct);
  return Number.isFinite(n) ? n : null;
}

/**
 * Derive the overlap flag for every captured host. Returns rows in host order:
 * `{ host, payoutAddresses, payoutAddressShared, upstreamPayoutAddressShared, flagMismatch, sharedAddresses }`.
 */
export function derivePayoutFlags(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byAddress = new Map();
  const prepared = list.map((row) => {
    const host = String(row?.host ?? "").trim();
    const addresses = payoutAddressSet(row);
    for (const address of addresses) {
      if (!byAddress.has(address)) byAddress.set(address, new Set());
      byAddress.get(address).add(host);
    }
    return { row, host, addresses };
  });

  return prepared.map(({ row, host, addresses }) => {
    const sharedAddresses = addresses.filter((address) => (byAddress.get(address)?.size ?? 0) > 1);
    const payoutAddressShared = sharedAddresses.length > 0;
    const upstreamPayoutAddressShared = row?.provider?.payoutAddressShared === true || row?.payoutAddressShared === true;
    return {
      host,
      payoutAddresses: addresses,
      payoutAddressShared,
      upstreamPayoutAddressShared,
      flagMismatch: payoutAddressShared !== upstreamPayoutAddressShared,
      sharedAddresses,
    };
  });
}

/** Union-find over hosts whose payout address sets overlap. */
function overlapComponents(prepared) {
  const parent = new Map(prepared.map((entry) => [entry.host, entry.host]));
  const find = (host) => {
    let current = host;
    while (parent.get(current) !== current) current = parent.get(current);
    while (parent.get(host) !== current) {
      const next = parent.get(host);
      parent.set(host, current);
      host = next;
    }
    return current;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  const addressOwners = new Map();
  for (const entry of prepared) {
    for (const address of entry.addresses) {
      if (!addressOwners.has(address)) addressOwners.set(address, []);
      addressOwners.get(address).push(entry.host);
    }
  }
  for (const owners of addressOwners.values()) {
    for (let i = 1; i < owners.length; i += 1) union(owners[0], owners[i]);
  }
  const components = new Map();
  for (const entry of prepared) {
    const root = find(entry.host);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(entry);
  }
  return [...components.values()].map((members) => members.map((entry) => entry.host).sort());
}

/**
 * Dedupe income by overlapping payout address set.
 *
 * Returns every component (including singletons) and the totals. A component with more than one host is one
 * shared payee group: its income is counted once at the largest member report, with the spread and the
 * duplicate removed recorded beside it.
 */
export function dedupeIncome(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const byHost = new Map(list.map((row) => [String(row?.host ?? "").trim(), row]));
  const prepared = list.map((row) => ({
    row,
    host: String(row?.host ?? "").trim(),
    addresses: payoutAddressSet(row),
  }));
  const flagsByHost = new Map(derivePayoutFlags(list).map((row) => [row.host, row]));

  const groups = [];
  let rawHostIncomeUsd = 0;
  let dedupedIncomeUsd = 0;
  let duplicateIncomeUsd = 0;
  let sharedHosts = 0;
  for (const hosts of overlapComponents(prepared)) {
    const members = hosts.map((host) => {
      const row = byHost.get(host);
      const income = reportedIncome(row);
      return {
        host,
        income7dUsd: income === null ? 0 : round6(income),
        incomeReported: income !== null,
        payoutAddressShared: flagsByHost.get(host)?.payoutAddressShared === true,
        upstreamPayoutAddressShared: flagsByHost.get(host)?.upstreamPayoutAddressShared === true,
        payoutAddresses: flagsByHost.get(host)?.payoutAddresses ?? [],
        days: incomeOnBaseDays(row),
      };
    });
    const incomes = members.filter((member) => member.incomeReported).map((member) => member.income7dUsd);
    const hostSumUsd = round6(incomes.reduce((sum, value) => sum + value, 0));
    const incomeOnceUsd = incomes.length === 0 ? 0 : Math.max(...incomes);
    const shared = hosts.length > 1;
    const sharedAddresses = shared
      ? [...new Set(members.flatMap((member) => member.payoutAddresses))].filter((address) =>
          members.filter((member) => member.payoutAddresses.includes(address)).length > 1,
        ).sort()
      : [];
    const representative = members
      .slice()
      .sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host))[0] ?? null;
    const group = {
      hosts,
      shared,
      sharedAddresses,
      payoutSetKey: shared ? payoutSetKey(sharedAddresses) : payoutSetKey(members[0]?.payoutAddresses ?? []),
      hostCount: hosts.length,
      incomeHostSumUsd: round2(hostSumUsd),
      incomeOnceUsd: round2(incomeOnceUsd),
      duplicateUsd: round2(hostSumUsd - incomeOnceUsd),
      incomeSpreadUsd: round2(incomeOnceUsd - (incomes.length ? Math.min(...incomes) : 0)),
      representativeHost: representative?.host ?? null,
      incomeOnBase: { days: representative?.days ?? [] },
      members,
    };
    groups.push(group);
    rawHostIncomeUsd += hostSumUsd;
    dedupedIncomeUsd += incomeOnceUsd;
    duplicateIncomeUsd += hostSumUsd - incomeOnceUsd;
    if (shared) sharedHosts += hosts.length;
  }

  const sharedGroups = groups.filter((group) => group.shared);
  return {
    groups,
    sharedGroups,
    totals: {
      hosts: list.length,
      sharedHosts,
      sharedGroups: sharedGroups.length,
      rawHostIncomeUsd: round2(rawHostIncomeUsd),
      dedupedIncomeUsd: round2(dedupedIncomeUsd),
      duplicateIncomeUsd: round2(duplicateIncomeUsd),
    },
  };
}

/** Derive the committed artefact from the committed provider-report capture. */
export function deriveProviderPayouts(capture) {
  if (!capture || !Array.isArray(capture.rows)) throw new Error("provider-payouts: the capture has no rows");
  const rows = capture.rows;
  const flags = derivePayoutFlags(rows);
  const income = dedupeIncome(rows);
  const flagByHost = new Map(flags.map((row) => [row.host, row]));
  const daysByHost = new Map(rows.map((row) => [String(row?.host ?? "").trim(), incomeOnBaseDays(row)]));
  const hostsWithDays = [...daysByHost.values()].filter((days) => days.length > 0).length;

  const hostRows = flags.map((flag) => {
    const row = rows.find((candidate) => String(candidate?.host ?? "").trim() === flag.host);
    const incomeValue = reportedIncome(row);
    return {
      host: flag.host,
      payoutAddressShared: flag.payoutAddressShared,
      upstreamPayoutAddressShared: flag.upstreamPayoutAddressShared,
      flagMismatch: flag.flagMismatch,
      payoutAddresses: flag.payoutAddresses,
      income7dUsd: incomeValue === null ? null : round6(incomeValue),
      incomeOnBase: { days: daysByHost.get(flag.host) ?? [] },
    };
  });

  const mismatches = hostRows
    .filter((row) => row.flagMismatch)
    .map((row) => ({
      host: row.host,
      payoutAddressShared: row.payoutAddressShared,
      upstreamPayoutAddressShared: row.upstreamPayoutAddressShared,
    }));

  return {
    schema: PAYOUT_DERIVED_SCHEMA,
    capturedAt: capture.capturedAt ?? null,
    source: capture.source ?? null,
    rule:
      "payoutAddressShared is derived from the provider report's payoutAddresses: a host is shared when any non-zero " +
      "payout address in its set also appears on another captured host. Source flags are kept beside the derived " +
      "flag as upstreamPayoutAddressShared. Income is summed over hosts as rawHostIncomeUsd, and counted once per " +
      "overlapping payout address set as dedupedIncomeUsd: two hosts whose payout sets overlap are one payee group " +
      "even when their single/primary payTo differs.",
    population: {
      requested: Number(capture.requested ?? rows.length),
      captured: rows.length,
      errors: Array.isArray(capture.errors) ? capture.errors.length : 0,
      hostsWithDays,
    },
    payoutAddressShared: {
      derivedHosts: hostRows.filter((row) => row.payoutAddressShared).length,
      upstreamTrueHosts: hostRows.filter((row) => row.upstreamPayoutAddressShared).length,
      mismatchCount: mismatches.length,
      mismatches,
    },
    incomeTotals: {
      rawHostIncomeUsd: income.totals.rawHostIncomeUsd,
      dedupedIncomeUsd: income.totals.dedupedIncomeUsd,
      duplicateIncomeUsd: income.totals.duplicateIncomeUsd,
      sharedHosts: income.totals.sharedHosts,
      sharedGroups: income.totals.sharedGroups,
    },
    hosts: hostRows,
    windowless: {
      "hosts[].incomeOnBase.days[].transfers":
        "per-day transfer count in the provider report's incomeOnBase.days; the sibling day field names the day",
      "sharedGroups[].incomeOnBase.days[].transfers":
        "per-day transfer count in the provider report's incomeOnBase.days; the sibling day field names the day",
    },
    sharedGroups: income.sharedGroups
      .slice()
      .sort((a, b) => b.incomeOnceUsd - a.incomeOnceUsd || a.hosts[0].localeCompare(b.hosts[0]))
      .map((group) => ({
        hosts: group.hosts,
        hostCount: group.hostCount,
        sharedAddresses: group.sharedAddresses,
        payoutSetKey: group.payoutSetKey,
        incomeHostSumUsd: group.incomeHostSumUsd,
        incomeOnceUsd: group.incomeOnceUsd,
        duplicateUsd: group.duplicateUsd,
        incomeSpreadUsd: group.incomeSpreadUsd,
        representativeHost: group.representativeHost,
        incomeOnBase: group.incomeOnBase,
      })),
  };
}

/**
 * Every problem with a derived artefact, recomputed independently from the capture. Empty means publishable.
 * A total equal to the raw host sum while a shared payee group exists is the #1791 double-count this refuses.
 */
export function providerPayoutsProblems(capture, artefact) {
  const problems = [];
  if (!capture || !Array.isArray(capture.rows)) return ["the provider-report capture has no rows"];
  if (!artefact || typeof artefact !== "object") return ["the derived artefact is not an object"];
  if (artefact.schema !== PAYOUT_DERIVED_SCHEMA) {
    problems.push(`schema is ${JSON.stringify(artefact.schema)}, expected ${PAYOUT_DERIVED_SCHEMA}`);
  }

  const rows = capture.rows;
  const flags = derivePayoutFlags(rows);
  const flagByHost = new Map(flags.map((row) => [row.host, row]));
  const hosts = Array.isArray(artefact.hosts) ? artefact.hosts : [];
  if (hosts.length !== rows.length) problems.push(`hosts has ${hosts.length} rows, the capture holds ${rows.length}`);
  const seenHosts = new Map();
  for (const hostRow of hosts) {
    const host = String(hostRow?.host ?? "").trim();
    if (seenHosts.has(host)) problems.push(`host ${host} appears twice in hosts`);
    seenHosts.set(host, hostRow);
    const expected = flagByHost.get(host);
    if (!expected) {
      problems.push(`host ${host} is in the artefact but not in the capture`);
      continue;
    }
    if (hostRow.payoutAddressShared !== expected.payoutAddressShared) {
      problems.push(
        `host ${host} publishes payoutAddressShared=${hostRow.payoutAddressShared}, its payout set overlaps another host: ${expected.payoutAddressShared}`,
      );
    }
    if (hostRow.payoutAddressShared !== expected.payoutAddressShared && expected.payoutAddressShared) {
      problems.push(`host ${host} shares a payout address set with another host but payoutAddressShared is not true`);
    }
    if (hostRow.upstreamPayoutAddressShared !== expected.upstreamPayoutAddressShared) {
      problems.push(`host ${host} upstreamPayoutAddressShared does not match the capture`);
    }
  }
  for (const host of flagByHost.keys()) {
    if (!seenHosts.has(host)) problems.push(`capture host ${host} is missing from the artefact`);
  }

  // Independent component computation over the payout sets (not the single payTo).
  const addressOwners = new Map();
  for (const row of rows) {
    const host = String(row?.host ?? "").trim();
    for (const address of payoutAddressSet(row)) {
      if (!addressOwners.has(address)) addressOwners.set(address, new Set());
      addressOwners.get(address).add(host);
    }
  }
  const sharedHostSet = new Set();
  for (const owners of addressOwners.values()) {
    if (owners.size > 1) for (const host of owners) sharedHostSet.add(host);
  }
  const incomeByHost = new Map(rows.map((row) => [String(row?.host ?? "").trim(), reportedIncome(row)]));
  for (const [host, flag] of flagByHost) {
    if (flag.payoutAddressShared !== sharedHostSet.has(host)) {
      problems.push(`derived overlap flag for ${host} disagrees with the address sets`);
    }
    const hostRow = seenHosts.get(host);
    if (!hostRow) continue;
    if (!Array.isArray(hostRow.incomeOnBase?.days)) problems.push(`host ${host} has no incomeOnBase.days array`);
  }

  // Re-derive groups and once-counted income with a fresh pass.
  const parent = new Map([...flagByHost.keys()].map((host) => [host, host]));
  const find = (host) => {
    while (parent.get(host) !== host) {
      parent.set(host, parent.get(parent.get(host)));
      host = parent.get(host);
    }
    return host;
  };
  for (const owners of addressOwners.values()) {
    if (owners.size <= 1) continue;
    const list = [...owners];
    for (let i = 1; i < list.length; i += 1) {
      const a = find(list[0]);
      const b = find(list[i]);
      if (a !== b) parent.set(b, a);
    }
  }
  const components = new Map();
  for (const host of flagByHost.keys()) {
    const root = find(host);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(host);
  }
  let expectedRaw = 0;
  let expectedDeduped = 0;
  let expectedSharedGroups = 0;
  let expectedDuplicate = 0;
  for (const component of components.values()) {
    const incomes = component.map((host) => incomeByHost.get(host)).filter((value) => isNumber(value));
    const hostSum = incomes.reduce((sum, value) => sum + value, 0);
    const once = incomes.length === 0 ? 0 : Math.max(...incomes);
    expectedRaw += hostSum;
    expectedDeduped += once;
    expectedDuplicate += hostSum - once;
    if (component.length > 1) expectedSharedGroups += 1;
  }
  const income = artefact.incomeTotals ?? {};
  if (income.sharedGroups !== expectedSharedGroups) {
    problems.push(`incomeTotals.sharedGroups is ${income.sharedGroups}, the payout sets derive ${expectedSharedGroups}`);
  }
  if (Math.abs(numberOrZero(income.rawHostIncomeUsd) - round2(expectedRaw)) > 0.02) {
    problems.push(`incomeTotals.rawHostIncomeUsd is ${income.rawHostIncomeUsd}, the capture sums to ${round2(expectedRaw)}`);
  }
  if (Math.abs(numberOrZero(income.dedupedIncomeUsd) - round2(expectedDeduped)) > 0.02) {
    problems.push(
      `incomeTotals.dedupedIncomeUsd is ${income.dedupedIncomeUsd}, counting each shared payout set once derives ${round2(expectedDeduped)}`,
    );
  }
  if (Math.abs(numberOrZero(income.duplicateIncomeUsd) - round2(expectedDuplicate)) > 0.02) {
    problems.push(`incomeTotals.duplicateIncomeUsd is ${income.duplicateIncomeUsd}, the shared host sum minus once is ${round2(expectedDuplicate)}`);
  }
  if (expectedSharedGroups > 0 && expectedDuplicate > 0.01) {
    if (numberOrZero(income.dedupedIncomeUsd) >= round2(expectedRaw) - 0.01) {
      problems.push(
        `incomeTotals.dedupedIncomeUsd (${income.dedupedIncomeUsd}) equals or exceeds the raw host sum (${round2(expectedRaw)}) while ${expectedSharedGroups} shared payee groups exist — the shared payee set is counted twice`,
      );
    }
  }

  const groups = Array.isArray(artefact.sharedGroups) ? artefact.sharedGroups : [];
  if (groups.length !== expectedSharedGroups) {
    problems.push(`sharedGroups has ${groups.length} rows, the payout sets derive ${expectedSharedGroups}`);
  }
  for (const group of groups) {
    if (!Array.isArray(group?.hosts) || group.hosts.length < 2) {
      problems.push("a shared group has fewer than two hosts");
      continue;
    }
    if (numberOrZero(group.duplicateUsd) < 0 || numberOrZero(group.incomeOnceUsd) > numberOrZero(group.incomeHostSumUsd) + 0.02) {
      problems.push(`group ${group.hosts.join(",")} has an incomeOnce above its host sum`);
    }
    if (group.hostCount > 1 && Math.abs(numberOrZero(group.incomeOnceUsd) - numberOrZero(group.incomeHostSumUsd)) <= 0.01 && numberOrZero(group.incomeHostSumUsd) > 0.01) {
      problems.push(`group ${group.hosts.join(",")} counts the shared payee set twice: once=${group.incomeOnceUsd} equals the host sum ${group.incomeHostSumUsd}`);
    }
    if (!Array.isArray(group?.incomeOnBase?.days) || group.incomeOnBase.days.length === 0) {
      problems.push(`group ${group.hosts.join(",")} does not carry incomeOnBase.days`);
    }
  }
  for (const [host, row] of flagByHost) {
    if (row.payoutAddressShared && !groups.some((group) => group.hosts.includes(host))) {
      problems.push(`shared host ${host} is in no shared group`);
    }
  }
  return problems;
}
