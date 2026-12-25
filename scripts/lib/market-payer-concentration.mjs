/**
 * #720 — pure derivation for per-payer concentration.
 *
 * R73 measured ax1's payout address and found 285 distinct payers, a 9.1% top payer and a 47.4%
 * top-ten share. Those are the health figures for the count market, but a published percentage may
 * not be typed: it must divide the committed payer rows on every read. This module owns that division,
 * the "not measured" rule, and the invariants the scanner, the guard and the test all call.
 *
 * The rules are the same ones #691/#708 established:
 *
 *  1. **A null stays null.** An app with no committed payout address, a chain that refused or a
 *     non-EVM chain carries `status: "not measured"`, `null` shares and a reason. A zero means the scan
 *     ran and found nothing, which is a different claim.
 *  2. **The address is the unit, not the hostname.** Two hostnames can share one payout address; the
 *     concentration table groups them and counts the address once. The seller-row sum is kept as
 *     `before`, so the double count and its difference are printed rather than silently dropped.
 *  3. **A share cannot exceed 100%.** The top payer is the largest row and the top ten are the ten
 *     largest, so both are floors of the same total; a value above 1 fails the guard instead of being
 *     clamped, because a share above its denominator is a broken measurement, not a rounding artefact.
 */

export const PAYER_SCHEMA = "paystage-market-payer-concentration/v1";
export const NOT_MEASURED = "not measured";

/**
 * A payer key: an EVM address (`0x` + 40 hex) or a Solana base58 public key (32-44 chars, no `0`,
 * `O`, `I`, `l`). The map is keyed by wallet, and a wallet on Solana is not a hex address.
 */
export const PAYER_ADDRESS_RE = /^(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/;

/** The window label and bounds written by the scanner; the page reads these, never a typed duration. */
export function payerWindows(seconds, now = new Date()) {
  const label =
    seconds % 3_600 === 0
      ? `${seconds / 3_600} hour${seconds === 3_600 ? "" : "s"}`
      : `${Math.round(seconds / 60)} minutes`;
  return {
    label,
    seconds,
    fromIso: new Date(now.getTime() - seconds * 1_000).toISOString(),
    toIso: now.toISOString(),
    note: "A standalone eth_getLogs sample over the top apps by income; it is not a week and it is not x402 revenue.",
  };
}

/** The payer rows for one app, largest first. Empty is a measured zero, not a missing sample. */
export function payerCounts(payers) {
  if (!payers || typeof payers !== "object") return null;
  const counts = Object.values(payers)
    .map((row) => (row && typeof row.transfers6h === "number" ? row.transfers6h : null))
    .filter((value) => value !== null);
  return counts.sort((a, b) => b - a);
}

/**
 * The three concentration figures for one app, derived from its committed payer rows.
 * `null` means the app was not measured; it never means zero.
 */
export function concentrationOf(payers) {
  const counts = payerCounts(payers);
  if (!counts) return { distinctPayers: null, topPayerShare: null, topTenShare: null, transfers6h: null, valueUsd: null };
  const transfers = counts.reduce((sum, count) => sum + count, 0);
  if (transfers <= 0) return { distinctPayers: counts.length, topPayerShare: null, topTenShare: null, transfers6h: 0, valueUsd: null };
  const topTen = counts.slice(0, 10).reduce((sum, count) => sum + count, 0);
  return {
    distinctPayers: counts.length,
    topPayerShare: counts[0] / transfers,
    topTenShare: topTen / transfers,
    transfers6h: transfers,
    valueUsd: null,
  };
}

/** The atomic value of an app's payer rows, summed; `null` when the app was not measured. */
export function payerValueUsd(payers) {
  if (!payers || typeof payers !== "object") return null;
  let atomic = 0n;
  for (const row of Object.values(payers)) {
    if (!row || typeof row.valueAtomic !== "string" || !/^\d+$/.test(row.valueAtomic)) return null;
    atomic += BigInt(row.valueAtomic);
  }
  return Number(atomic) / 10 ** 6;
}

/**
 * One row per payout address. Apps that share an address are one payee: their transfers and income are
 * counted once, and `before` keeps the sum of the seller rows so the page can state the difference.
 */
export function dedupeByPayoutAddress(apps) {
  const groups = new Map();
  for (const app of apps) {
    const key = app.payoutAddress ? app.payoutAddress.toLowerCase() : `host:${app.host}`;
    const group = groups.get(key) ?? [];
    group.push(app);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const first = group[0];
    const hosts = [...new Set(group.flatMap((app) => [app.host, ...(app.aliasHosts ?? [])]))];
    const beforeTransfers = group.reduce((sum, app) => sum + (app.transfers6h ?? 0), 0);
    const beforeIncomeUsd = group.reduce((sum, app) => sum + (app.income7dUsd ?? 0), 0);
    const counted = group.find((app) => app.status === "measured") ?? first;
    const transfers = counted.status === "measured" ? counted.transfers6h : null;
    const incomeUsd = Math.max(...group.map((app) => app.income7dUsd ?? 0));
    return {
      host: first.host,
      hosts,
      payoutAddress: first.payoutAddress,
      status: group.every((app) => app.status !== "measured") ? "not measured" : "measured",
      distinctPayers: counted.status === "measured" ? counted.distinctPayers : null,
      topPayerShare: counted.status === "measured" ? counted.topPayerShare : null,
      topTenShare: counted.status === "measured" ? counted.topTenShare : null,
      transfers,
      valueUsd: counted.status === "measured" ? payerValueUsd(counted.payers6h) : null,
      incomeUsd,
      before: {
        rows: group.length,
        transfers: beforeTransfers,
        incomeUsd: beforeIncomeUsd,
      },
      duplicate: {
        transfers: beforeTransfers - (transfers ?? 0),
        incomeUsd: beforeIncomeUsd - incomeUsd,
      },
    };
  });
}

/** Money, to the cent; a null is `not measured`, never `$0`. */
export function formatUsd(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A share, to one decimal; a null is `not measured`, never `0.0%`. */
export function formatShare(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return `${(value * 100).toFixed(1)}%`;
}

/** A whole count; a null is `not measured`, never `0`. */
export function formatCount(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return NOT_MEASURED;
  return value.toLocaleString("en-US");
}

/** The invariants a committed concentration artefact must satisfy. */
export function payerProblems(block) {
  const problems = [];
  if (!block || typeof block !== "object") return ["payer-concentration block is not an object"];
  if (block.schema !== PAYER_SCHEMA) problems.push(`schema is ${JSON.stringify(block.schema)}, not ${PAYER_SCHEMA}`);
  if (!Array.isArray(block.apps)) return [...problems, "apps is not an array"];
  if (!block.window || typeof block.window.seconds !== "number" || block.window.seconds <= 0) problems.push("window.seconds is missing or not positive");
  if (typeof block.window_seconds !== "number" || block.window_seconds <= 0) {
    problems.push("window_seconds is missing or not positive (#1059)");
  } else if (block.window && block.window_seconds !== block.window.seconds) {
    problems.push(`window_seconds ${block.window_seconds} disagrees with window.seconds ${block.window.seconds} (#1059)`);
  }
  if (!Array.isArray(block.sizing) || block.sizing.length === 0) problems.push("sizing is missing — a scan must state how its range was sized");

  const seenHosts = new Set();
  for (const app of block.apps) {
    const at = `app ${app.host}`;
    if (seenHosts.has(app.host)) problems.push(`${at}: duplicate app host`);
    seenHosts.add(app.host);
    if (app.status === "measured") {
      if (!app.payers6h || typeof app.payers6h !== "object") {
        problems.push(`${at}: measured without payer evidence`);
        continue;
      }
      const derived = concentrationOf(app.payers6h);
      for (const key of ["distinctPayers", "topPayerShare", "topTenShare", "transfers6h"]) {
        if (app[key] !== derived[key]) problems.push(`${at}: ${key} ${JSON.stringify(app[key])} does not re-derive (${JSON.stringify(derived[key])})`);
      }
      // A measured zero is a claim the scan ran and found nothing: no payer to divide, so the shares
      // stay null rather than becoming 0%. Anything else must divide a positive transfer total.
      if (derived.transfers6h === 0) {
        if (Object.keys(app.payers6h).length > 0) problems.push(`${at}: zero transfers but payer rows are present`);
        if (derived.topPayerShare !== null || derived.topTenShare !== null) problems.push(`${at}: zero transfers must not print a top share`);
      } else {
        if (derived.transfers6h < 0) problems.push(`${at}: transfers6h is negative`);
        if (derived.topPayerShare === null || derived.topPayerShare > 1) problems.push(`${at}: top payer share ${derived.topPayerShare} is not a share`);
        if (derived.topTenShare === null || derived.topTenShare > 1) problems.push(`${at}: top-ten share ${derived.topTenShare} exceeds 100%`);
        if (derived.topTenShare < derived.topPayerShare) problems.push(`${at}: top-ten share is below the top payer share`);
      }
      for (const [address, row] of Object.entries(app.payers6h)) {
        // A payer is an EVM address or a Solana base58 public key; the chain cell says which chain
        // the transfer was on, so the key shape is the only per-chain thing the map needs to hold.
        if (!PAYER_ADDRESS_RE.test(address)) problems.push(`${at}: payer is not an address: ${address}`);
        if (!row || !Number.isInteger(row.transfers6h) || row.transfers6h <= 0) problems.push(`${at}: payer ${address} has no transfer count`);
        if (!row || typeof row.valueAtomic !== "string" || !/^\d+$/.test(row.valueAtomic)) problems.push(`${at}: payer ${address} has no atomic value`);
      }
      for (const cell of app.perChain ?? []) {
        if (cell.status === "measured" && (cell.transfers6h === null || cell.valueUsd === null)) {
          problems.push(`${at}: ${cell.chain} is measured without a transfer count or value`);
        }
      }
    } else if (app.status === "not measured") {
      if (app.payers6h !== null) problems.push(`${at}: not measured but carries payer rows`);
      for (const key of ["distinctPayers", "topPayerShare", "topTenShare", "transfers6h"]) {
        if (app[key] !== null) problems.push(`${at}: not measured but ${key} is ${JSON.stringify(app[key])}`);
      }
      if (!app.reason) problems.push(`${at}: not measured without a reason`);
    } else {
      problems.push(`${at}: status ${JSON.stringify(app.status)} is neither measured nor not measured`);
    }
  }

  const measured = block.apps.filter((app) => app.status === "measured");
  if (block.sample) {
    if (block.sample.measuredApps !== measured.length) problems.push("sample.measuredApps does not match the app rows");
    if (block.sample.notMeasuredApps !== block.apps.length - measured.length) problems.push("sample.notMeasuredApps does not match the app rows");
    const transfers = measured.reduce((sum, app) => sum + (app.transfers6h ?? 0), 0);
    if (block.sample.transfers6h !== transfers) problems.push("sample.transfers6h does not re-derive from the app rows");
  }
  return problems;
}
