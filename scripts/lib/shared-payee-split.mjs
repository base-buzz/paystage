/**
 * #1831 / R773: split each observatory seller's credited income from the payee set it is attributed to.
 *
 * The observatory capture carries `income7dUsd` per provider and `payoutAddressShared` as a boolean.
 * For a shared provider that income is the total of a **payee set**, not the host's own 402 payee:
 * `next.moonbeam.network` is credited the bitrefill shared set while its own Base challenge payee
 * receives cents a week (R773/R793). This module records, for every provider flagged shared:
 *
 *   - the payee set the host is attributed to (the provider report's `payoutAddresses` where the
 *     report was captured; otherwise the challenge payees our 2026-12-20 sweep read, labelled as
 *     such — never silently presented as the report's full set);
 *   - the host's own Base USDC challenge payees and the 7-day Base USDC Transfer inflow to them
 *     (the same verified 7.000-day window as R793: blocks 70,162,727–73,186,731);
 *   - the report-only ("shared set") Base addresses and their measured Base inflow, where the
 *     report was captured;
 *   - the credited shared-set total and the per-host delta from its own challenge payee inflow.
 *
 * Pure and offline for the check/tests: the committed artefact embeds the raw payee lists and the
 * inflow table, so every derived field re-derives from the artefact's own bytes.
 */
export const SCHEMA = "paystage-shared-payee-split/v1";
export const ZERO_ADDRESS = /^(0x0{40}|1{32})$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";

/** EVM addresses compare case-insensitively; non-EVM strings (Solana base58) keep their case. */
export function canonicalAddress(value) {
  const raw = typeof value === "string" ? value.trim() : typeof value?.address === "string" ? value.address.trim() : "";
  if (raw === "") return null;
  const key = EVM_ADDRESS.test(raw) ? raw.toLowerCase() : raw;
  if (ZERO_ADDRESS.test(key.toLowerCase())) return null;
  return key;
}

export function canonicalList(values) {
  const out = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const key = canonicalAddress(value);
    if (key !== null) out.add(key);
  }
  return [...out].sort();
}

const finiteNumber = (value) => {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

const round6 = (value) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;
const sumInflow = (addresses, byAddress) => {
  const found = [];
  for (const address of addresses) {
    const row = byAddress.get(address);
    if (row) found.push(row);
  }
  if (found.length !== addresses.length) return null;
  return {
    transfers: found.reduce((sum, row) => sum + row.incomingTransfers, 0),
    usd: round6(found.reduce((sum, row) => sum + row.incomingUsdc, 0)),
    addresses: [...addresses].sort(),
  };
};

/** The Base USDC payees a host's own 402 challenge accepts, from its sweep row. */
export function baseUsdcPayeesOfSweepRow(row) {
  const out = new Set();
  for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) {
    if (String(accept?.network ?? "") !== "eip155:8453") continue;
    if (String(accept?.asset ?? "").toLowerCase() !== BASE_USDC) continue;
    const key = canonicalAddress(accept?.payTo);
    if (key !== null && EVM_ADDRESS.test(key)) out.add(key);
  }
  return [...out].sort();
}

/** Every payee string the sweep read on the host, across networks. */
export function challengePayeesOfSweepRow(row) {
  const values = [];
  for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) values.push(accept?.payTo);
  for (const value of Array.isArray(row?.acceptPayees) ? row.acceptPayees : []) values.push(value);
  if (typeof row?.payTo === "string") values.push(row.payTo);
  return canonicalList(values);
}

/**
 * Derive the published artefact from raw inputs.
 * `providers` is the observatory provider list; `sweepRows` the dated host sweep's rows;
 * `reportRows` the captured provider reports (only the hosts whose report was read);
 * `inflow` the Base USDC Transfer inflow table with its verified window.
 */
export function deriveSharedPayeeSplit({ providers, sweepRows, reportRows, inflow, capturedOn = "2026-12-21", sweepAt = "2026-12-20" }) {
  if (!Array.isArray(providers)) throw new Error("shared-payee-split: providers is not an array");
  if (!Array.isArray(sweepRows)) throw new Error("shared-payee-split: sweep rows is not an array");
  if (!Array.isArray(reportRows)) throw new Error("shared-payee-split: report rows is not an array");
  if (!inflow || !Array.isArray(inflow.rows)) throw new Error("shared-payee-split: inflow table is missing");

  const sweepByHost = new Map();
  for (const row of sweepRows) {
    if (row && typeof row.host === "string") sweepByHost.set(row.host.trim().toLowerCase(), row);
  }
  const reportByHost = new Map();
  for (const row of reportRows) {
    if (!row || typeof row.host !== "string") continue;
    const payees = [];
    const seen = new Set();
    for (const entry of Array.isArray(row.payoutAddresses) ? row.payoutAddresses : []) {
      const address = canonicalAddress(entry);
      if (address === null || seen.has(address)) continue;
      seen.add(address);
      payees.push({ address, network: typeof entry?.network === "string" ? entry.network : null });
    }
    payees.sort((a, b) => a.address.localeCompare(b.address));
    reportByHost.set(row.host.trim().toLowerCase(), payees);
  }
  const inflowByAddress = new Map();
  for (const row of inflow.rows) {
    const address = canonicalAddress(row?.address);
    if (address === null) continue;
    inflowByAddress.set(address, {
      address,
      incomingTransfers: Math.round(finiteNumber(row.incomingTransfers)),
      incomingUsdc: round6(finiteNumber(row.incomingUsdc)),
      distinctPayers: Math.round(finiteNumber(row.distinctPayers)),
    });
  }

  const shared = providers.filter((row) => row && row.payoutAddressShared === true && typeof row.host === "string");
  const rows = shared
    .map((provider) => {
      const host = provider.host.trim();
      const hostKey = host.toLowerCase();
      const sweepRow = sweepByHost.get(hostKey) ?? null;
      const challengePayees = challengePayeesOfSweepRow(sweepRow);
      const ownBasePayees = baseUsdcPayeesOfSweepRow(sweepRow);
      const reportPayees = reportByHost.has(hostKey) ? reportByHost.get(hostKey) : null;
      const reportAddresses = reportPayees === null ? [] : reportPayees.map((entry) => entry.address);
      const payeeSet = reportPayees === null ? challengePayees : canonicalList(reportAddresses);
      const basis = reportPayees !== null ? "provider-report" : challengePayees.length > 0 ? "challenge-probe" : "not-observed";
      const challengeSet = new Set(challengePayees);
      const reportOnlyPayees = reportPayees === null ? [] : canonicalList(reportAddresses.filter((address) => !challengeSet.has(address)));
      const sharedSetBaseAddresses = reportOnlyPayees.filter((address) => EVM_ADDRESS.test(address));
      const ownBaseInflow = ownBasePayees.length > 0 ? sumInflow(ownBasePayees, inflowByAddress) : null;
      const sharedSetBaseInflow = reportPayees === null ? null : sumInflow(sharedSetBaseAddresses, inflowByAddress);
      const credited = round6(finiteNumber(provider.income7dUsd));
      return {
        host,
        name: typeof provider.name === "string" ? provider.name : null,
        payoutAddressShared: true,
        creditedIncome7dUsd: credited,
        transfers7d: Math.round(finiteNumber(provider.transfers7d)),
        payers7d: Math.round(finiteNumber(provider.payers7d)),
        challengePayees,
        reportPayees,
        payeeSet,
        payeeSetBasis: basis,
        ownChallengePayees: challengePayees,
        reportOnlyPayees,
        ownBasePayees,
        ownBaseInflow,
        sharedSetBaseAddresses,
        sharedSetBaseInflow,
        deltaUsd: ownBaseInflow === null ? null : round6(credited - ownBaseInflow.usd),
        ownInflowShareOfCredited:
          ownBaseInflow === null || credited <= 0 ? null : round6(ownBaseInflow.usd / credited),
      };
    })
    .sort((a, b) => b.creditedIncome7dUsd - a.creditedIncome7dUsd || a.host.localeCompare(b.host));

  const withReport = rows.filter((row) => row.reportPayees !== null).length;
  const withChallenge = rows.filter((row) => row.challengePayees.length > 0).length;
  const withOwnBaseInflow = rows.filter((row) => row.ownBaseInflow !== null).length;
  const withSharedBaseInflow = rows.filter((row) => row.sharedSetBaseInflow !== null).length;
  const withReportOnly = rows.filter((row) => row.reportOnlyPayees.length > 0).length;
  return {
    schema: SCHEMA,
    capturedOn,
    method:
      "For every observatory provider flagged payoutAddressShared: true, record the payee set it is attributed to (the provider report's payoutAddresses where captured; otherwise the challenge payees of the dated host sweep, labelled), the host's own Base USDC challenge payees, and the 7-day Base USDC Transfer inflow to those addresses in the verified block window. The observatory income7dUsd is the shared payee set's credited total, never presented as the host's own revenue.",
    sources: {
      observatory: {
        source: "https://logicnodes.io/v1/observatory/providers",
        capturedOn,
        totalProviders: providers.length,
        sharedProviders: rows.length,
      },
      sweep: {
        at: sweepAt,
        file: `docs/state/host-sweep-${sweepAt}.json`,
        note: "the dated 402 challenge sweep; challenge payees are per probed path, not the provider report's full payout set",
      },
      report: {
        at: capturedOn,
        source: "POST https://logicnodes.io/v1/tools/x402_provider_report",
        hostsCaptured: reportByHost.size,
      },
      inflow: {
        chain: inflow.window?.chain ?? "base",
        window: inflow.window ?? null,
        asset: BASE_USDC,
        addresses: inflowByAddress.size,
      },
    },
    summary: {
      sharedProviders: rows.length,
      withReportPayeeSet: withReport,
      withChallengePayeeSet: withChallenge,
      withNoObservedPayeeSet: rows.filter((row) => row.payeeSet.length === 0).length,
      withOwnBaseInflowMeasured: withOwnBaseInflow,
      withSharedSetBaseInflowMeasured: withSharedBaseInflow,
      withReportOnlyPayees: withReportOnly,
      reportOnlyExample: rows.find((row) => row.reportOnlyPayees.length > 0)?.host ?? null,
    },
    inflow: {
      window: inflow.window ?? null,
      rows: [...inflowByAddress.values()].sort((a, b) => a.address.localeCompare(b.address)),
    },
    rows,
  };
}

/**
 * Re-derive every derived field from the artefact's own raw fields and inflow table, plus the
 * done-when promises. Returns a list of problems (empty = publishable).
 */
export function sharedPayeeSplitProblems(artefact) {
  const problems = [];
  if (!artefact || typeof artefact !== "object") return ["artefact is not an object"];
  if (artefact.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(artefact.schema)}, expected ${SCHEMA}`);
  if (!Array.isArray(artefact.rows) || artefact.rows.length === 0) return [...problems, "rows is empty"];
  if (!artefact.inflow || !Array.isArray(artefact.inflow.rows)) return [...problems, "inflow table is missing"];

  const inflowByAddress = new Map();
  for (const row of artefact.inflow.rows) {
    const address = canonicalAddress(row?.address);
    if (address === null) {
      problems.push("inflow row has no usable address");
      continue;
    }
    inflowByAddress.set(address, {
      address,
      incomingTransfers: Math.round(finiteNumber(row.incomingTransfers)),
      incomingUsdc: round6(finiteNumber(row.incomingUsdc)),
      distinctPayers: Math.round(finiteNumber(row.distinctPayers)),
    });
  }

  const hosts = new Set();
  let withReport = 0;
  let withChallenge = 0;
  let withOwnInflow = 0;
  let withSharedInflow = 0;
  let withReportOnly = 0;
  for (const row of artefact.rows) {
    const host = String(row?.host ?? "");
    if (host === "") {
      problems.push("a row has no host");
      continue;
    }
    if (hosts.has(host)) problems.push(`${host} appears more than once`);
    hosts.add(host);
    if (row.payoutAddressShared !== true) problems.push(`${host}: payoutAddressShared is not true — this artefact is only for shared providers`);
    if (!Number.isFinite(row.creditedIncome7dUsd)) problems.push(`${host}: creditedIncome7dUsd is not finite`);
    if (!Array.isArray(row.payeeSet)) problems.push(`${host}: payeeSet is not an array — every shared provider must carry the payee set it is attributed to`);
    if (!Array.isArray(row.challengePayees)) problems.push(`${host}: challengePayees is not an array`);
    if (row.reportPayees !== null && !Array.isArray(row.reportPayees)) problems.push(`${host}: reportPayees is neither null nor an array`);
    if (!Array.isArray(row.ownBasePayees)) problems.push(`${host}: ownBasePayees is not an array`);
    if (!Array.isArray(row.reportOnlyPayees)) problems.push(`${host}: reportOnlyPayees is not an array`);
    if (!Array.isArray(row.sharedSetBaseAddresses)) problems.push(`${host}: sharedSetBaseAddresses is not an array`);

    const reportAddresses = row.reportPayees === null ? [] : canonicalList(row.reportPayees.map((entry) => entry?.address));
    const expectedSet = row.reportPayees === null ? canonicalList(row.challengePayees) : reportAddresses;
    if (JSON.stringify(row.payeeSet) !== JSON.stringify(expectedSet)) problems.push(`${host}: payeeSet does not re-derive from the report or challenge payees`);
    if (row.reportPayees !== null) {
      withReport += 1;
      const challengeSet = new Set(row.challengePayees);
      const expectedReportOnly = canonicalList(reportAddresses.filter((address) => !challengeSet.has(address)));
      if (JSON.stringify(row.reportOnlyPayees) !== JSON.stringify(expectedReportOnly)) {
        problems.push(`${host}: reportOnlyPayees does not re-derive from reportPayees minus challengePayees`);
      }
      if (row.reportOnlyPayees.length > 0) withReportOnly += 1;
      const expectedSharedBase = expectedReportOnly.filter((address) => EVM_ADDRESS.test(address));
      if (JSON.stringify(row.sharedSetBaseAddresses) !== JSON.stringify(expectedSharedBase)) {
        problems.push(`${host}: sharedSetBaseAddresses does not re-derive from reportOnlyPayees`);
      }
      const expectedSharedInflow = sumInflow(expectedSharedBase, inflowByAddress);
      if (JSON.stringify(row.sharedSetBaseInflow) !== JSON.stringify(expectedSharedInflow)) {
        problems.push(`${host}: sharedSetBaseInflow does not re-derive from the inflow table`);
      }
      if (expectedSharedInflow !== null) withSharedInflow += 1;
    } else if (row.reportOnlyPayees.length !== 0 || row.sharedSetBaseAddresses.length !== 0 || row.sharedSetBaseInflow !== null) {
      problems.push(`${host}: no provider report was captured but the row carries report-only payees or shared-set inflow`);
    }
    if (row.challengePayees.length > 0) withChallenge += 1;
    const expectedOwn =
      canonicalList(row.ownBasePayees).length > 0 ? sumInflow(canonicalList(row.ownBasePayees), inflowByAddress) : null;
    if (JSON.stringify(row.ownBaseInflow) !== JSON.stringify(expectedOwn)) {
      problems.push(`${host}: ownBaseInflow does not re-derive from the inflow table`);
    }
    if (expectedOwn !== null) {
      withOwnInflow += 1;
      const expectedDelta = round6(row.creditedIncome7dUsd - expectedOwn.usd);
      if (row.deltaUsd !== expectedDelta) problems.push(`${host}: deltaUsd does not re-derive from credited income minus own payee inflow`);
      const expectedShare = row.creditedIncome7dUsd > 0 ? round6(expectedOwn.usd / row.creditedIncome7dUsd) : null;
      if (row.ownInflowShareOfCredited !== expectedShare) problems.push(`${host}: ownInflowShareOfCredited does not re-derive`);
    } else if (row.deltaUsd !== null || row.ownInflowShareOfCredited !== null) {
      problems.push(`${host}: no own Base payee inflow measured but a delta or share is published`);
    }
  }

  const summary = artefact.summary ?? {};
  const expectedSummary = {
    sharedProviders: artefact.rows.length,
    withReportPayeeSet: withReport,
    withChallengePayeeSet: withChallenge,
    withNoObservedPayeeSet: artefact.rows.filter((row) => Array.isArray(row.payeeSet) && row.payeeSet.length === 0).length,
    withOwnBaseInflowMeasured: withOwnInflow,
    withSharedSetBaseInflowMeasured: withSharedInflow,
    withReportOnlyPayees: withReportOnly,
  };
  for (const [key, value] of Object.entries(expectedSummary)) {
    if (summary[key] !== value) problems.push(`summary.${key} is ${String(summary[key])}, re-derived ${value}`);
  }
  const expectedExample = artefact.rows.find((row) => Array.isArray(row.reportOnlyPayees) && row.reportOnlyPayees.length > 0)?.host ?? null;
  if ((summary.reportOnlyExample ?? null) !== expectedExample) {
    problems.push(`summary.reportOnlyExample is ${String(summary.reportOnlyExample)}, re-derived ${String(expectedExample)}`);
  }
  return problems;
}
