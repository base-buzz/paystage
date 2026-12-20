/**
 * The payee-level market: join the observatory's per-host volume onto the payee sweep's addresses (#809 / R146).
 *
 * #803 measured the seller identity from the unpaid `PAYMENT-REQUIRED` challenge and stored one primary
 * `payTo` per host. This module puts the dated observatory volume beside that address, so the market is
 * counted per seller rather than per listing. It reads only committed input: no network, no re-sweep.
 *
 * Three rules decide every number here, because each one has already produced a wrong published figure:
 *
 *   1. **The zero address is `no address`, never a seller.** `0x000…000` is what a seller writes when they
 *      accept payments nowhere. Its hosts are counted in the `no address` block and **never** in the payee
 *      count; its transfers and its income leave every total. R146 found `api.cleave.fi` carrying $1.25B of
 *      the sample's income on the zero address — that money is unattributed, not a top earner.
 *   2. **A host contributes its volume once, to its primary `payTo`.** 840 of the 4,094 joined hosts
 *      advertise more than one payee; adding the host's volume to every accepted address would count the
 *      same transfers several times. The primary `payTo` is the address the challenge names first, and a
 *      host with several accepts is recorded as one attribution, not several.
 *   3. **Aliases are not extra volume.** R143 measured 3.9 host rows per distinct observation: the same
 *      `(transfers7d, income7dUsd, payers7d)` is repeated on many hostnames belonging to one payee. Summing
 *      the host rows would call one seller twice. Within a payee, identical observations collapse to one;
 *      the host count still records every hostname, because that is the listing count.
 *   4. **Income is the payee's total, repeated on each of its hosts (#813 / R148).** 15 of 16 multi-host
 *      payee groups report exactly the same `income7dUsd` on every hostname: the column is the seller's own
 *      7-day income printed once per host, not a per-host figure. So a payee's income is **one figure per
 *      distinct value it reports** — an identical value on a second host is the same money, while two
 *      different values are two separately-accounted products of one seller (R148's moonbeam/bitrefill
 *      pair, which sum). Its transfers still collapse per distinct observation, because a host that moved
 *      money moved it once. A reader who adds the hosts together would count the same income N times.
 */

/** The zero EVM address in any case — the "I take payments nowhere" that is not a seller. */
export const ZERO_ADDRESS = /^0x0{40}$/;

/** The schema of the published market artefact. v2 added the per-payee income ranking (#813); v3 adds the two leaderboards (#1133). */
export const MARKET_PAYEES_SCHEMA = "paystage-market-payees/v3";

/** How many payees the published income ranking carries. Ten is the row's ask; the rows hold the rest. */
export const INCOME_RANKING_SIZE = 10;

/** The two payee leaderboards (#1133): every figure in one names which unit it is measured in. */
export const LEADERBOARD_SIZE = 10;
export const REVENUE_UNIT = "USD income";
/**
 * The volume board ranks the observatory's **reported 7-day transfer count**, not USDC: the leader is 1,074,146
 * reported transfers at a $0.018 ticket. The unit is the shared label (`TRANSFERS_INDEX_LABEL` in
 * apps/console/src/lib/transfers-index.ts, asserted equal by apps/console/tests/market-rankings.test.ts) —
 * the observed count is a relative index, and calling it "USDC transferred" was the unit lying about the value.
 */
export const VOLUME_UNIT = "reported transfers · relative index";

/** The schema of the committed volume input. */
export const MARKET_VOLUME_SCHEMA = "paystage-market-payees-volume/v1";

const finite = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const round2 = (value) => Math.round(value * 100) / 100;

const round4 = (value) => Math.round(value * 10000) / 10000;

/** Normalise one advertised address; null for empty, non-string or the zero address. */
export function normaliseAddress(value) {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  if (address === "" || ZERO_ADDRESS.test(address)) return null;
  return address;
}

/**
 * The observation signature R143 established. Two hosts reporting the same three figures are one
 * observation repeated on an alias; collapsing them is what keeps a per-payee total from counting one
 * seller twice.
 */
export function observationKey(volume) {
  return `${finite(volume?.transfers7d)}|${finite(volume?.income7dUsd)}|${finite(volume?.payers7d)}`;
}

/**
 * Derive the market from the #803 artefact and the committed volume capture.
 *
 * Returns the exact record the generator writes. Throws on malformed input, because a market with a
 * missing denominator or a zero address in the payee list is not publishable.
 */
export function derivePayeeMarket(payeeSweep, volumeRecord) {
  if (!payeeSweep || !Array.isArray(payeeSweep.rows)) throw new Error("market-payees: the payee sweep has no rows");
  if (!volumeRecord || !Array.isArray(volumeRecord.rows)) throw new Error("market-payees: the volume capture has no rows");

  const volumeByHost = new Map();
  for (const row of volumeRecord.rows) {
    if (!row || typeof row.host !== "string") continue;
    volumeByHost.set(row.host.trim().toLowerCase(), row);
  }

  const perPayee = new Map();
  const hostIncomes = [];
  const zeroHostnames = [];
  const noAddressCauses = Object.create(null);
  let hostsWithVolume = 0;
  let joinedHosts = 0;
  let multiPayeeHosts = 0;
  let noAddressHosts = 0;
  let noAddressTransfers = 0;
  let noAddressIncome = 0;
  let zeroHosts = 0;
  let zeroTransfers = 0;
  let zeroIncome = 0;
  let rawTransfers = 0;
  let rawIncome = 0;

  for (const sweepRow of payeeSweep.rows) {
    const host = typeof sweepRow?.host === "string" ? sweepRow.host.trim().toLowerCase() : "";
    const volume = volumeByHost.get(host);
    if (!volume) continue;
    hostsWithVolume += 1;
    rawTransfers += finite(volume.transfers7d);
    rawIncome += finite(volume.income7dUsd);

    const payToAll = Array.isArray(sweepRow.payToAll) ? sweepRow.payToAll : [];
    const advertised = Array.isArray(sweepRow.payees) ? sweepRow.payees : [];
    const publishesZero = payToAll.some((value) => typeof value === "string" && ZERO_ADDRESS.test(value.trim().toLowerCase()));
    const primary = normaliseAddress(sweepRow.payTo) ?? (advertised.length === 1 ? normaliseAddress(advertised[0]) : null);

    if (publishesZero) {
      zeroHosts += 1;
      zeroTransfers += finite(volume.transfers7d);
      zeroIncome += finite(volume.income7dUsd);
      zeroHostnames.push({ host, transfers7d: finite(volume.transfers7d), incomeUsd: finite(volume.income7dUsd) });
      noAddressHosts += 1;
      noAddressTransfers += finite(volume.transfers7d);
      noAddressIncome += finite(volume.income7dUsd);
      noAddressCauses.zero_address = (noAddressCauses.zero_address ?? 0) + 1;
      continue;
    }

    if (primary === null) {
      noAddressHosts += 1;
      noAddressTransfers += finite(volume.transfers7d);
      noAddressIncome += finite(volume.income7dUsd);
      const cause = typeof sweepRow.noAddressCause === "string" ? sweepRow.noAddressCause : "missing_payee";
      noAddressCauses[cause] = (noAddressCauses[cause] ?? 0) + 1;
      continue;
    }

    if (advertised.length > 1) multiPayeeHosts += 1;
    joinedHosts += 1;
    if (!perPayee.has(primary)) perPayee.set(primary, { hosts: new Set(), observations: new Map(), incomes: new Map() });
    const entry = perPayee.get(primary);
    entry.hosts.add(host);
    entry.observations.set(observationKey(volume), finite(volume.transfers7d));
    // R148: income is the payee's total repeated per host. An identical value is one figure; a different
    // value is a separately-accounted product of the same seller.
    const income = finite(volume.income7dUsd);
    entry.incomes.set(income, income);
    hostIncomes.push({ host, address: primary, incomeUsd: income });
  }

  const payees = [...perPayee.entries()]
    .map(([address, entry]) => ({
      address,
      hosts: entry.hosts.size,
      transfers7d: [...entry.observations.values()].reduce((sum, value) => sum + value, 0),
      incomeUsd: round2([...entry.incomes.values()].reduce((sum, value) => sum + value, 0)),
    }))
    .sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address));

  const totalTransfers = payees.reduce((sum, row) => sum + row.transfers7d, 0);
  const totalIncome = round2(payees.reduce((sum, row) => sum + row.incomeUsd, 0));
  const totalHosts = payees.reduce((sum, row) => sum + row.hosts, 0);
  if (totalTransfers === 0) throw new Error("market-payees: the joined market has no transfers, so no share can be stated");
  if (totalIncome === 0) throw new Error("market-payees: the joined market has no income, so no income share can be stated");

  const largest = payees[0] ?? null;
  const second = payees[1] ?? null;
  const share = (value) => round4(value / totalTransfers);

  /**
   * The ordering a reader gets if they rank **hosts** by the income column — i.e. the ordering that
   * repeats one payee once per hostname (#813). It is recorded only as a rank so the page can show where
   * a payee moved; no per-host income figure is published from it.
   */
  const hostOrder = [...hostIncomes].sort((a, b) => b.incomeUsd - a.incomeUsd || a.host.localeCompare(b.host));
  const firstHostRank = new Map();
  hostOrder.forEach((row, index) => {
    if (!firstHostRank.has(row.address)) firstHostRank.set(row.address, index + 1);
  });

  const incomeOrder = [...payees].sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address));
  const incomeTop = incomeOrder.slice(0, INCOME_RANKING_SIZE).map((row, index) => {
    const hostOrderRank = firstHostRank.get(row.address) ?? index + 1;
    return {
      rank: index + 1,
      address: row.address,
      hosts: row.hosts,
      transfers7d: row.transfers7d,
      incomeUsd: row.incomeUsd,
      shareOfIncome: round4(row.incomeUsd / totalIncome),
      hostOrderRank,
      rankChange: hostOrderRank - (index + 1),
    };
  });

  /*
   * The two payee leaderboards (#1133). Revenue is USD income and volume is the reported transfer count; the two
   * rankings keep their own units and their own shares, and each names the other's leader and the rank
   * that leader holds in this ordering. Nothing here blends the two into one score — the divergence is
   * the measurement.
   */
  const volumeOrder = [...payees].sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address));
  const rankOf = (order) => new Map(order.map((row, index) => [row.address, index + 1]));
  const volumeRank = rankOf(volumeOrder);
  const revenueRank = rankOf(incomeOrder);
  const topShare = (order, field, total, size) => round4(order.slice(0, size).reduce((sum, row) => sum + row[field], 0) / total);
  const leaderboardRows = (order, field, total) =>
    order.slice(0, LEADERBOARD_SIZE).map((row, index) => ({
      rank: index + 1,
      address: row.address,
      hosts: row.hosts,
      transfers7d: row.transfers7d,
      incomeUsd: row.incomeUsd,
      share: round4(row[field] / total),
    }));
  const revenueLeader = incomeOrder[0];
  const volumeLeader = volumeOrder[0];

  return {
    schema: MARKET_PAYEES_SCHEMA,
    sources: {
      payeeSweep: {
        file: "apps/console/src/lib/payee-sweep.generated.json",
        schema: payeeSweep.schema ?? null,
        sweepDate: payeeSweep.sweepDate ?? null,
        hostsSwept: payeeSweep.summary?.hostsSwept ?? null,
        distinctPayeesAdvertised: payeeSweep.summary?.distinctPayees ?? null,
      },
      volume: {
        file: "apps/console/src/lib/market-payees.volume.json",
        schema: volumeRecord.schema ?? null,
        captureAt: volumeRecord.capture?.at ?? null,
        captureFile: volumeRecord.capture?.file ?? null,
        captureRows: volumeRecord.capture?.rows ?? null,
      },
    },
    method:
      "Payee identity comes from the #803 payee sweep (one primary payTo per host, read from the unpaid challenge). " +
      "Volume comes from the dated observatory capture in market-payees.volume.json, joined on host. A host contributes " +
      "its volume once, to its primary payTo; identical (transfers7d, income7dUsd, payers7d) observations within one " +
      "payee collapse to one (R143), while the host count keeps every hostname. Income is the payee's total, repeated on " +
      "each of its hosts (R148): an identical income value on several hosts is one figure, and only distinct values are " +
      "added, so a payee is never counted N times for N hosts. The zero address is no address: its hosts, transfers and " +
      "income are reported in the no-address block and are in no payee total. No network read and no re-sweep: this is " +
      "derived from the two committed inputs.",
    join: {
      sweptHosts: payeeSweep.rows.length,
      hostsWithVolume,
      joinedHosts,
      noAddressHosts,
      multiPayeeHosts,
      closed: joinedHosts + noAddressHosts === hostsWithVolume,
      rawTransfers,
      rawIncomeUsd: round2(rawIncome),
    },
    totals: {
      payees: payees.length,
      hosts: totalHosts,
      transfers7d: totalTransfers,
      incomeUsd: totalIncome,
      hostsPerPayee: payees.length === 0 ? null : round2(joinedHosts / payees.length),
    },
    concentration: {
      largest: largest
        ? {
            address: largest.address,
            hosts: largest.hosts,
            transfers7d: largest.transfers7d,
            incomeUsd: largest.incomeUsd,
            share: share(largest.transfers7d),
          }
        : null,
      second: second
        ? {
            address: second.address,
            hosts: second.hosts,
            transfers7d: second.transfers7d,
            incomeUsd: second.incomeUsd,
            share: share(second.transfers7d),
          }
        : null,
      topTwo:
        largest && second
          ? {
              addresses: [largest.address, second.address],
              transfers7d: largest.transfers7d + second.transfers7d,
              share: share(largest.transfers7d + second.transfers7d),
            }
          : null,
    },
    noAddress: {
      hostsWithVolume: noAddressHosts,
      transfers7d: noAddressTransfers,
      incomeUsd: round2(noAddressIncome),
      causes: { ...noAddressCauses },
      zeroAddress: {
        address: "0x0000000000000000000000000000000000000000",
        hosts: zeroHosts,
        hostnames: zeroHostnames.sort((a, b) => a.host.localeCompare(b.host)),
        transfers7d: zeroTransfers,
        incomeUsd: round2(zeroIncome),
      },
    },
    payees,
    /**
     * The market re-ranked by payee income (#813). The row's finding is the rank change: a host-level
     * income list repeats one payee once per hostname, so a payee sits lower there than its own income
     * rank, and every payee below a repeated seller inherits the gap.
     */
    incomeRanking: {
      rule:
        "Ranked by each payee's own income, never by a per-host figure. Within a payee, identical income values are " +
        "one figure and only distinct values are added, so a multi-host payee contributes once. hostOrderRank is where " +
        "the payee's highest-income host sat when hosts are ranked by the same income column; rankChange is " +
        "hostOrderRank minus the payee's income rank, and a positive number is how many repeated host entries the payee " +
        "moved past.",
      top: incomeTop,
    },
    leaderboards: {
      revenue: {
        label: "revenue",
        unit: REVENUE_UNIT,
        top: leaderboardRows(incomeOrder, "incomeUsd", totalIncome),
        top1Share: topShare(incomeOrder, "incomeUsd", totalIncome, 1),
        top10Share: topShare(incomeOrder, "incomeUsd", totalIncome, LEADERBOARD_SIZE),
        total: totalIncome,
        leader: { address: revenueLeader.address, value: revenueLeader.incomeUsd, rank: 1 },
        otherLeader: {
          ranking: "volume",
          unit: VOLUME_UNIT,
          address: volumeLeader.address,
          value: volumeLeader.transfers7d,
          rank: revenueRank.get(volumeLeader.address),
        },
      },
      volume: {
        label: "volume",
        unit: VOLUME_UNIT,
        top: leaderboardRows(volumeOrder, "transfers7d", totalTransfers),
        top1Share: topShare(volumeOrder, "transfers7d", totalTransfers, 1),
        top10Share: topShare(volumeOrder, "transfers7d", totalTransfers, LEADERBOARD_SIZE),
        total: totalTransfers,
        leader: { address: volumeLeader.address, value: volumeLeader.transfers7d, rank: 1 },
        otherLeader: {
          ranking: "revenue",
          unit: REVENUE_UNIT,
          address: revenueLeader.address,
          value: revenueLeader.incomeUsd,
          rank: volumeRank.get(revenueLeader.address),
        },
      },
    },
  };
}

/**
 * Refuse a market artefact whose published figures do not re-derive from its own payee rows.
 *
 * The five refusals are the row's promises:
 *   1. the zero address is nowhere in the payee list, and is present in the no-address block;
 *   2. there is one row per distinct payee, and the totals are the sum of those rows;
 *   3. the top-two and largest shares re-derive from the rows;
 *   4. the no-address block closes to the joined hosts, and its income is not in the payee total;
 *   5. the income ranking re-derives from the rows (#813): its order is the income order, its share is
 *      income / the income total, and its rank change is hostOrderRank − rank.
 */
export function assertPayeeMarket(record) {
  if (record === null || typeof record !== "object") throw new Error("market-payees: the artefact is not an object");
  if (record.schema !== MARKET_PAYEES_SCHEMA) throw new Error(`market-payees: unknown schema ${String(record.schema)}`);
  const rows = Array.isArray(record.payees) ? record.payees : null;
  if (rows === null || rows.length === 0) throw new Error("market-payees: the artefact has no payee rows");

  const seen = new Set();
  for (const row of rows) {
    if (typeof row?.address !== "string" || row.address === "") throw new Error("market-payees: a payee row has no address");
    if (ZERO_ADDRESS.test(row.address)) throw new Error("market-payees: the zero address is a payee — it is no address, not a seller");
    if (seen.has(row.address)) throw new Error(`market-payees: ${row.address} appears twice — a total must be per distinct payee`);
    seen.add(row.address);
    if (!Number.isInteger(row.hosts) || row.hosts < 1) throw new Error(`market-payees: ${row.address} has no host count`);
    if (!Number.isInteger(row.transfers7d) || row.transfers7d < 0) throw new Error(`market-payees: ${row.address} has no transfer count`);
    if (typeof row.incomeUsd !== "number" || !Number.isFinite(row.incomeUsd) || row.incomeUsd < 0) {
      throw new Error(`market-payees: ${row.address} has no income figure`);
    }
  }

  const totals = record.totals ?? {};
  if (totals.payees !== rows.length) throw new Error(`market-payees: ${totals.payees} payees published, ${rows.length} rows`);
  const transfers = rows.reduce((sum, row) => sum + row.transfers7d, 0);
  const income = round2(rows.reduce((sum, row) => sum + row.incomeUsd, 0));
  const hosts = rows.reduce((sum, row) => sum + row.hosts, 0);
  if (totals.transfers7d !== transfers) throw new Error(`market-payees: transfers ${totals.transfers7d}, rows sum to ${transfers}`);
  if (Math.abs(totals.incomeUsd - income) > 0.01) throw new Error(`market-payees: income ${totals.incomeUsd}, rows sum to ${income}`);
  if (totals.hosts !== hosts) throw new Error(`market-payees: hosts ${totals.hosts}, rows sum to ${hosts}`);

  const join = record.join ?? {};
  if (join.closed !== true) throw new Error("market-payees: joined hosts + no-address hosts do not close to the swept hosts with volume");
  if (join.joinedHosts !== totals.hosts) throw new Error("market-payees: a joined host is attributed more than once");

  const noAddress = record.noAddress ?? {};
  const zero = noAddress.zeroAddress ?? {};
  if (!ZERO_ADDRESS.test(String(zero.address ?? ""))) throw new Error("market-payees: the no-address block does not name the zero address");
  if (!Number.isInteger(zero.hosts) || zero.hosts < 0) throw new Error("market-payees: the zero address has no host count");
  if (typeof zero.incomeUsd !== "number" || zero.incomeUsd < 0) throw new Error("market-payees: the zero address has no income figure");
  if (join.joinedHosts + noAddress.hostsWithVolume !== join.hostsWithVolume) {
    throw new Error("market-payees: the no-address block does not close the joined volume");
  }
  if (totals.transfers7d > join.rawTransfers) throw new Error("market-payees: deduplicated transfers exceed the raw joined transfers");
  if (totals.incomeUsd > join.rawIncomeUsd + 0.01) throw new Error("market-payees: deduplicated income exceeds the raw joined income");

  const concentration = record.concentration ?? {};
  const sorted = [...rows].sort((a, b) => b.transfers7d - a.transfers7d || a.address.localeCompare(b.address));
  const share = (value) => round4(value / totals.transfers7d);
  if (!concentration.largest || concentration.largest.address !== sorted[0].address) {
    throw new Error("market-payees: the largest payee does not re-derive from the rows");
  }
  if (concentration.largest.transfers7d !== sorted[0].transfers7d || concentration.largest.share !== share(sorted[0].transfers7d)) {
    throw new Error("market-payees: the largest payee's share does not re-derive from the rows");
  }
  const second = sorted[1] ?? null;
  if (second && (!concentration.second || concentration.second.address !== second.address)) {
    throw new Error("market-payees: the second payee does not re-derive from the rows");
  }
  if (second && (!concentration.topTwo || concentration.topTwo.addresses.join("|") !== [sorted[0].address, second.address].join("|"))) {
    throw new Error("market-payees: the top two do not re-derive from the rows");
  }
  if (second) {
    const topTwo = sorted[0].transfers7d + second.transfers7d;
    if (concentration.topTwo.transfers7d !== topTwo || concentration.topTwo.share !== share(topTwo)) {
      throw new Error("market-payees: the top-two share does not re-derive from the rows");
    }
  }
  if (concentration.largest.share > 1 || (concentration.topTwo && concentration.topTwo.share > 1)) {
    throw new Error("market-payees: a share above 100% is impossible");
  }

  const ranking = record.incomeRanking ?? {};
  const top = Array.isArray(ranking.top) ? ranking.top : null;
  if (top === null || top.length === 0) throw new Error("market-payees: the artefact has no income ranking");
  if (top.length > INCOME_RANKING_SIZE) throw new Error("market-payees: the income ranking is longer than ten rows");
  const byIncome = [...rows].sort((a, b) => b.incomeUsd - a.incomeUsd || a.address.localeCompare(b.address));
  const incomeShare = (value) => round4(value / totals.incomeUsd);
  top.forEach((row, index) => {
    const expected = byIncome[index];
    if (row.rank !== index + 1) throw new Error(`market-payees: income rank ${String(row.rank)} is not position ${index + 1}`);
    if (row.address !== expected.address) throw new Error("market-payees: the income ranking does not follow the payee income order");
    if (row.incomeUsd !== expected.incomeUsd || row.hosts !== expected.hosts || row.transfers7d !== expected.transfers7d) {
      throw new Error(`market-payees: income rank ${row.rank} does not re-derive from the payee rows`);
    }
    if (row.shareOfIncome !== incomeShare(expected.incomeUsd)) {
      throw new Error(`market-payees: income rank ${row.rank} has a share that does not re-derive from the income total`);
    }
    if (!Number.isInteger(row.hostOrderRank) || row.hostOrderRank < 1) {
      throw new Error(`market-payees: income rank ${row.rank} has no host-order rank`);
    }
    if (row.hostOrderRank < row.rank) throw new Error("market-payees: a payee cannot rank below its own best host");
    if (row.rankChange !== row.hostOrderRank - row.rank) {
      throw new Error(`market-payees: income rank ${row.rank} has a rank change that does not re-derive`);
    }
  });
  if (top.reduce((sum, row) => sum + row.shareOfIncome, 0) > 1.0001) {
    throw new Error("market-payees: the top payees hold more than 100% of income");
  }

  /*
   * The two leaderboards (#1133): revenue in USD income and volume in USDC transferred. Each share must
   * re-derive against its OWN total — a share of the wrong denominator is exactly what this row forbids —
   * and each board's cross-reference must name the other board's leader at that leader's true rank.
   */
  const leaderboards = record.leaderboards ?? {};
  for (const [key, field, unit, total] of [
    ["revenue", "incomeUsd", REVENUE_UNIT, totals.incomeUsd],
    ["volume", "transfers7d", VOLUME_UNIT, totals.transfers7d],
  ]) {
    const board = leaderboards[key];
    if (!board || typeof board !== "object") throw new Error(`market-payees: no ${key} leaderboard`);
    if (board.unit !== unit) throw new Error(`market-payees: the ${key} leaderboard must print its unit, ${unit}`);
    const order = [...rows].sort((a, b) => b[field] - a[field] || a.address.localeCompare(b.address));
    const expectedTop = order.slice(0, Math.min(LEADERBOARD_SIZE, order.length));
    if (!Array.isArray(board.top) || board.top.length !== expectedTop.length) {
      throw new Error(`market-payees: the ${key} leaderboard has the wrong number of rows`);
    }
    board.top.forEach((row, index) => {
      const expected = expectedTop[index];
      if (row.rank !== index + 1 || row.address !== expected.address) {
        throw new Error(`market-payees: ${key} rank ${index + 1} does not re-derive from the payee rows`);
      }
      if (row[field] !== expected[field]) throw new Error(`market-payees: ${key} rank ${index + 1} has a value that does not re-derive`);
      if (row.share !== round4(expected[field] / total)) {
        throw new Error(`market-payees: ${key} rank ${index + 1} has a share that does not re-derive against its own total`);
      }
    });
    const expectedTop1 = round4(order[0][field] / total);
    const expectedTop10 = round4(expectedTop.reduce((sum, row) => sum + row[field], 0) / total);
    if (board.top1Share !== expectedTop1 || board.top10Share !== expectedTop10) {
      throw new Error(`market-payees: the ${key} leaderboard's top-1 or top-10 share does not re-derive`);
    }
    if (board.leader?.address !== order[0].address || board.leader?.value !== order[0][field]) {
      throw new Error(`market-payees: the ${key} leaderboard's leader does not re-derive`);
    }
    const otherKey = key === "revenue" ? "volume" : "revenue";
    const otherField = otherKey === "revenue" ? "incomeUsd" : "transfers7d";
    const otherUnit = otherKey === "revenue" ? REVENUE_UNIT : VOLUME_UNIT;
    const otherOrder = [...rows].sort((a, b) => b[otherField] - a[otherField] || a.address.localeCompare(b.address));
    const otherLeader = otherOrder[0];
    const expectedOtherRank = order.findIndex((row) => row.address === otherLeader.address) + 1;
    if (!board.otherLeader || board.otherLeader.address !== otherLeader.address) {
      throw new Error(`market-payees: the ${key} leaderboard does not name the ${otherKey} leader`);
    }
    if (board.otherLeader.ranking !== otherKey || board.otherLeader.unit !== otherUnit) {
      throw new Error(`market-payees: the ${key} leaderboard's cross-reference must name the ${otherKey} unit`);
    }
    if (board.otherLeader.rank !== expectedOtherRank) {
      throw new Error(`market-payees: the ${key} leaderboard's cross-reference rank does not re-derive`);
    }
  }

  return {
    payees: rows.length,
    transfers7d: totals.transfers7d,
    incomeUsd: totals.incomeUsd,
    topTwoShare: concentration.topTwo?.share ?? 0,
    largestShare: concentration.largest.share,
    topIncomeShare: top[0].shareOfIncome,
    incomeTop: top.length,
  };
}
