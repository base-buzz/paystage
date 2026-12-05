/**
 * Pure derivation of the weekly per-chain split for the top 50 sellers by income (#691).
 *
 * The two committed inputs are the observatory capture (one row per provider: `income7dUsd`, `networks`,
 * `payoutAddressShared`, `transfers7d`) and the market series row for the same capture day (the named
 * outlier and the counted total). **Neither file contains per-seller per-chain income.** This module
 * therefore publishes exactly what those bytes can support and labels the rest:
 *
 * - A seller that advertises **one** chain and does not share a payout address is counted on that chain.
 * - A seller that advertises **several** chains is `multi-chain — split not measured`; every per-chain
 *   cell is `null` with `status: "not measured"`. It is never allocated evenly and never rendered as 0.
 * - A seller whose payout address is shared (`payoutAddressShared: true`) is `shared payout address —
 *   not measured`, even when it advertises one chain, because the capture cannot say which seller earned it.
 *
 * Alias hosts are collapsed before ranking. The observatory lists the same payout many times under
 * different hostnames (blockrun staging, ax1's two hosts); a top-50 list of host rows would be a list of
 * one seller repeated. Rows with the same `income7dUsd`, `payers7d`, `transfers7d` and network set are
 * treated as one seller, every alias host is kept in the row, and the canonical host is the lexicographically
 * first. That rule is visible in the output rather than applied silently.
 *
 * Nothing here reads the network or the clock; the generator and its guard pass in bytes.
 */

export const TOP_N = 50;
export const SCHEMA = "paystage-market-chain-split/v1";

/** Human labels for the chains the capture actually names. Unknown ids pass through unchanged. */
const CHAIN_ALIASES = {
  base: "eip155:8453",
  arbitrum: "eip155:42161",
  polygon: "eip155:137",
  optimism: "eip155:10",
  ethereum: "eip155:1",
  solana: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

const CHAIN_NAMES = {
  "eip155:8453": "Base",
  "eip155:42161": "Arbitrum",
  "eip155:137": "Polygon",
  "eip155:10": "Optimism",
  "eip155:1": "Ethereum",
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "Solana",
  "lnbtc:000000000019d6689c085ae165831e93": "Lightning",
};

/** The chain label a reader sees; the id stays beside it in the data. */
export function chainName(id) {
  return CHAIN_NAMES[id] ?? id;
}

/** Canonicalise only aliases the capture itself uses; never guess that two ids are one chain. */
export function normalizeChain(id) {
  if (typeof id !== "string" || id.trim() === "") return null;
  const key = id.trim();
  return CHAIN_ALIASES[key] ?? key;
}

/** Six decimals, the precision the capture publishes. Keeps sums free of float noise. */
export function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** ISO-8601 week (`YYYY-Www`) for the capture date, in UTC. The series is keyed by week. */
export function isoWeek(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  if (!match) return null;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (!Number.isFinite(day.getTime())) return null;
  // ISO: Thursday determines the year. Shift to the Thursday of this week.
  const target = new Date(day.getTime());
  const isoDay = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - isoDay);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * Collapse observatory host rows that are the same payout address.
 *
 * The capture has no `payTo`, so the only stable identity it publishes is the tuple
 * `income7dUsd | payers7d | transfers7d`. Identical values across different hosts are recorded as
 * aliases; a seller with genuinely different figures stays separate. When aliases advertise different
 * chains the union is used, which is the conservative direction: the seller still cannot be split.
 */
export function dedupeSellers(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row === null || typeof row !== "object") continue;
    if (row.income7dUsd === null || row.income7dUsd === undefined) continue;
    const networks = (Array.isArray(row.networks) ? row.networks : []).map(normalizeChain).filter(Boolean);
    const key = [String(row.income7dUsd), String(row.payers7d), String(row.transfers7d)].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ row, networks });
  }
  const sellers = [];
  for (const group of groups.values()) {
    const hosts = group.map((entry) => entry.row.host).filter((host) => typeof host === "string").sort((a, b) => a.localeCompare(b));
    const canonical = group.find((entry) => entry.row.host === hosts[0]) ?? group[0];
    const networks = [...new Set(group.flatMap((entry) => entry.networks))].sort();
    sellers.push({
      host: canonical.row.host,
      name: canonical.row.name ?? null,
      income7dUsd: Number(canonical.row.income7dUsd),
      payers7d: canonical.row.payers7d ?? null,
      transfers7d: canonical.row.transfers7d ?? null,
      networks,
      payoutAddressShared: group.some((entry) => entry.row.payoutAddressShared === true),
      largeValueAddress: group.some((entry) => entry.row.largeValueAddress === true),
      aliasHosts: hosts,
      aliasCount: hosts.length,
    });
  }
  return sellers;
}

function sellerStatus(seller) {
  if (seller.payoutAddressShared) return "shared payout address";
  if (seller.networks.length === 0) return "no chain stated";
  if (seller.networks.length > 1) return "multi-chain";
  return "counted";
}

/**
 * The split a single row publishes. `capture` is the parsed observatory array; `marketRow` is the
 * market-series line for the same day; `captureMeta` names the file and its hash.
 */
export function deriveWeekSplit({ capture, marketRow, captureMeta }) {
  if (!Array.isArray(capture)) throw new Error("capture is not an array");
  if (!marketRow || typeof marketRow !== "object") throw new Error("market row is missing");
  if (!captureMeta || typeof captureMeta.file !== "string" || !/^[0-9a-f]{16}$/.test(String(captureMeta.sha256))) {
    throw new Error("capture provenance is missing");
  }
  const excludedHosts = new Set((marketRow.excludedProviders ?? []).map((provider) => provider.host));
  const sellers = dedupeSellers(capture);

  const distinctBeforeExclusion = sellers.length;
  const excluded = sellers
    .filter((seller) => seller.aliasHosts.some((host) => excludedHosts.has(host)))
    .map((seller) => ({
      host: seller.host,
      income7dUsd: seller.income7dUsd,
      reason: "named in the market-series row's excludedProviders (the outlier cut)",
    }));
  const excludedCanonical = new Set(excluded.map((entry) => entry.host));
  const ranked = sellers
    .filter((seller) => !excludedCanonical.has(seller.host))
    .sort((a, b) => b.income7dUsd - a.income7dUsd || a.host.localeCompare(b.host));
  const top = ranked.slice(0, TOP_N);

  const chainAgg = new Map();
  const sellerRows = top.map((seller) => {
    const status = sellerStatus(seller);
    const counted = status === "counted";
    const perChain = seller.networks.map((chain) => ({
      chain,
      chainName: chainName(chain),
      status: counted ? "counted" : "not measured",
      incomeUsd: counted ? round6(seller.income7dUsd) : null,
    }));
    for (const chain of seller.networks) {
      const entry = chainAgg.get(chain) ?? { chain, chainName: chainName(chain), listedSellers: 0, countedSellers: 0, countedIncomeUsd: 0 };
      entry.listedSellers += 1;
      if (counted) {
        entry.countedSellers += 1;
        entry.countedIncomeUsd += seller.income7dUsd;
      }
      chainAgg.set(chain, entry);
    }
    return {
      host: seller.host,
      name: seller.name,
      income7dUsd: round6(seller.income7dUsd),
      transfers7d: seller.transfers7d,
      payers7d: seller.payers7d,
      networks: seller.networks,
      aliasHosts: seller.aliasHosts,
      aliasCount: seller.aliasCount,
      payoutAddressShared: seller.payoutAddressShared,
      largeValueAddress: seller.largeValueAddress,
      status,
      incomeCountedUsd: counted ? round6(seller.income7dUsd) : null,
      perChain,
    };
  });

  const totalIncomeUsd = round6(top.reduce((sum, seller) => sum + seller.income7dUsd, 0));
  const countedIncomeUsd = round6(
    sellerRows.filter((seller) => seller.status === "counted").reduce((sum, seller) => sum + seller.income7dUsd, 0),
  );
  const multiChainIncomeUsd = round6(
    sellerRows.filter((seller) => seller.status === "multi-chain").reduce((sum, seller) => sum + seller.income7dUsd, 0),
  );
  const sharedAddressIncomeUsd = round6(
    sellerRows.filter((seller) => seller.status === "shared payout address").reduce((sum, seller) => sum + seller.income7dUsd, 0),
  );
  const noChainIncomeUsd = round6(
    sellerRows.filter((seller) => seller.status === "no chain stated").reduce((sum, seller) => sum + seller.income7dUsd, 0),
  );
  const notMeasuredIncomeUsd = round6(totalIncomeUsd - countedIncomeUsd);
  const sellersCounted = sellerRows.filter((seller) => seller.status === "counted").length;
  const sellersNotMeasured = sellerRows.length - sellersCounted;

  const marketCounted = Number(marketRow.income7dCounted);
  const chains = [...chainAgg.values()]
    .map((entry) => ({
      chain: entry.chain,
      chainName: entry.chainName,
      listedSellers: entry.listedSellers,
      countedSellers: entry.countedSellers,
      countedIncomeUsd: entry.countedSellers > 0 ? round6(entry.countedIncomeUsd) : null,
      notMeasuredSellers: entry.listedSellers - entry.countedSellers,
      status: entry.countedSellers > 0 ? "counted" : "not measured",
      shareOfCountedIncome: countedIncomeUsd > 0 && entry.countedSellers > 0 ? round6(entry.countedIncomeUsd / countedIncomeUsd) : null,
    }))
    .sort((a, b) => (b.countedIncomeUsd ?? -1) - (a.countedIncomeUsd ?? -1) || b.listedSellers - a.listedSellers);

  return {
    schema: SCHEMA,
    week: isoWeek(captureMeta.at),
    window: {
      label: marketRow.window ?? null,
      endsAt: captureMeta.at,
    },
    capture: {
      used: {
        at: captureMeta.at,
        file: captureMeta.file,
        sha256: captureMeta.sha256,
        rows: capture.length,
      },
      candidatesInWeek: captureMeta.candidatesInWeek ?? [],
    },
    population: {
      rankBy: "income7dUsd",
      topN: TOP_N,
      distinctSellers: distinctBeforeExclusion,
      hostRows: sellers.reduce((sum, seller) => sum + seller.aliasCount, 0),
      aliasGroups: sellers.filter((seller) => seller.aliasCount > 1).length,
      excluded,
      sharedAddressSellersInTop: sellerRows.filter((seller) => seller.payoutAddressShared).length,
    },
    market: {
      at: marketRow.at ?? captureMeta.at,
      income7dCounted: Number.isFinite(marketCounted) ? marketCounted : null,
      providers: marketRow.providers ?? null,
      withTransfer: marketRow.withTransfer ?? null,
      top50IncomeUsd: totalIncomeUsd,
      top50ShareOfCounted: Number.isFinite(marketCounted) && marketCounted > 0 ? round6(totalIncomeUsd / marketCounted) : null,
    },
    split: {
      sellersTotal: sellerRows.length,
      sellersCounted,
      sellersNotMeasured,
      countedIncomeUsd,
      notMeasuredIncomeUsd,
      multiChainIncomeUsd,
      sharedAddressIncomeUsd,
      noChainIncomeUsd,
      shareOfIncomeCounted: totalIncomeUsd > 0 ? round6(countedIncomeUsd / totalIncomeUsd) : null,
      /** Attribution is by the only chain the capture advertises, not by a settlement log. */
      attributionBasis: "the seller's only advertised chain in the observatory capture; not an on-chain settlement count",
      /** The sentence every surface must carry beside a chain it could not count. */
      notMeasuredLabel: "not measured",
    },
    chains,
    sellers: sellerRows,
    x402Share: {
      status: "not measured",
      numerator: "x402 settlements per chain",
      denominator: "multi-chain market income (income7dCounted)",
      reason:
        "the observatory capture publishes one income7dUsd per seller and no per-chain value, and the market series publishes one counted total; a share against a multi-chain denominator therefore needs a per-chain x402 measurement that neither file carries",
    },
  };
}

/**
 * The derived invariants a published row must satisfy, independent of the raw capture. The guard and the
 * generator both call this; the test owns the negative cases.
 */
export function rowProblems(row) {
  const problems = [];
  if (!row || typeof row !== "object") return ["row is not an object"];
  if (row.schema !== SCHEMA) problems.push(`schema is ${JSON.stringify(row.schema)}, not ${SCHEMA}`);
  if (!/^\d{4}-W\d{2}$/.test(String(row.week))) problems.push("week is not ISO YYYY-Www");
  if (!row.capture?.used || typeof row.capture.used.at !== "string") problems.push("capture.used.at is missing");
  if (!/^[0-9a-f]{16}$/.test(String(row.capture?.used?.sha256))) problems.push("capture.used.sha256 is not a 16-hex prefix");
  if (!Array.isArray(row.sellers) || row.sellers.length === 0) return [...problems, "sellers is empty"];
  if (row.sellers.length !== TOP_N) problems.push(`row publishes ${row.sellers.length} sellers, not ${TOP_N}`);

  const total = row.sellers.reduce((sum, seller) => sum + Number(seller.income7dUsd), 0);
  const counted = row.sellers.filter((seller) => seller.status === "counted");
  const countedIncome = counted.reduce((sum, seller) => sum + Number(seller.income7dUsd), 0);
  const tolerance = 1e-6;
  const close = (a, b) => Math.abs(a - b) <= tolerance;

  if (!close(total, Number(row.market.top50IncomeUsd))) problems.push("seller incomes do not sum to market.top50IncomeUsd");
  if (row.split) {
    if (!close(countedIncome, Number(row.split.countedIncomeUsd))) problems.push("counted seller incomes do not sum to split.countedIncomeUsd");
    if (!close(Number(row.split.countedIncomeUsd) + Number(row.split.notMeasuredIncomeUsd), total)) {
      problems.push("counted + notMeasured does not equal the top-50 total");
    }
    if (row.split.sellersTotal !== row.sellers.length) problems.push("split.sellersTotal disagrees with sellers.length");
    if (row.split.sellersCounted !== counted.length) problems.push("split.sellersCounted disagrees with the counted sellers");
    if (row.split.sellersCounted + row.split.sellersNotMeasured !== row.sellers.length) {
      problems.push("counted + notMeasured sellers does not equal the top-50 count");
    }
    if (row.split.countedIncomeUsd > 0) {
      const share = countedIncome / total;
      if (Math.abs(Number(row.split.shareOfIncomeCounted) - share) > 1e-6) problems.push("split.shareOfIncomeCounted does not re-derive");
    }
  }

  for (const seller of row.sellers) {
    const at = `seller ${seller.host}`;
    if (!Array.isArray(seller.perChain)) {
      problems.push(`${at}: perChain is not an array`);
      continue;
    }
    if (seller.status === "counted") {
      if (seller.networks.length !== 1) problems.push(`${at}: counted but advertises ${seller.networks.length} chains`);
      if (seller.payoutAddressShared) problems.push(`${at}: counted but its payout address is shared`);
      if (seller.perChain.length !== 1) problems.push(`${at}: counted but perChain has ${seller.perChain.length} entries`);
      for (const cell of seller.perChain) {
        if (cell.status !== "counted" || Number(cell.incomeUsd) !== Number(seller.income7dUsd)) {
          problems.push(`${at}: a counted cell does not carry the seller's income`);
        }
      }
    } else {
      if (seller.incomeCountedUsd !== null) problems.push(`${at}: not counted but incomeCountedUsd is not null`);
      for (const cell of seller.perChain) {
        if (cell.status !== "not measured") problems.push(`${at}: non-counted cell claims status ${cell.status}`);
        if (cell.incomeUsd !== null) problems.push(`${at}: non-counted cell carries a number instead of null`);
      }
    }
  }

  // Every chain aggregate must re-derive from the seller rows; no published chain total is trusted.
  for (const chain of row.chains ?? []) {
    const listed = row.sellers.filter((seller) => seller.networks.includes(chain.chain));
    const countedOnChain = listed.filter((seller) => seller.status === "counted");
    if (chain.listedSellers !== listed.length) problems.push(`chain ${chain.chain}: listedSellers does not re-derive`);
    if (chain.countedSellers !== countedOnChain.length) problems.push(`chain ${chain.chain}: countedSellers does not re-derive`);
    if (countedOnChain.length === 0) {
      if (chain.countedIncomeUsd !== null) problems.push(`chain ${chain.chain}: no counted seller but a number is published`);
      if (chain.status !== "not measured") problems.push(`chain ${chain.chain}: no counted seller but status is ${chain.status}`);
    } else {
      const sum = countedOnChain.reduce((acc, seller) => acc + Number(seller.income7dUsd), 0);
      if (!close(sum, Number(chain.countedIncomeUsd))) problems.push(`chain ${chain.chain}: countedIncomeUsd does not re-derive`);
    }
    if (chain.notMeasuredSellers !== listed.length - countedOnChain.length) {
      problems.push(`chain ${chain.chain}: notMeasuredSellers does not re-derive`);
    }
  }
  return problems;
}
