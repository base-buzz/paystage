/**
 * #782 — pure derivation for the on-chain `measured` block.
 *
 * The weekly split (#691) counts a seller only when the observatory capture advertises exactly one chain and
 * the payout address is not shared. Everything else is `not measured`. This module derives the *other* half:
 * a per-chain transfer count and value for the sellers the capture cannot split, counted from `Transfer` logs
 * over a stated window.
 *
 * Two rules are enforced here, not in the renderer:
 *
 *  1. **A null stays null.** A chain that was not scanned, refused, or whose address is unknown carries
 *     `status: "not measured"`, `transfers24h: null`, `valueAtomic: null`, `valueUsd: null` and a reason. A zero
 *     means "scanned and found none", which is a different claim.
 *  2. **A per-chain number is derived from raw transfer values, not typed.** `valuesAtomic` is the evidence:
 *     `transfers24h` must equal its length and `valueUsd` must equal its sum divided by the token's decimals. A
 *     published number that does not re-derive from that array is a defect.
 *
 * Nothing here reads the clock or the network; the scanner passes in bytes.
 */

export const MEASURED_SCHEMA = "paystage-market-chain-split-measured/v1";
export const STABLE_DECIMALS = 6;

/** Sum a chain's raw transfer values. The only place a per-chain USD figure comes from. */
export function summarizeChainScan(valuesAtomic) {
  if (!Array.isArray(valuesAtomic)) throw new Error("valuesAtomic is not an array");
  let atomic = 0n;
  for (const value of valuesAtomic) {
    if (typeof value !== "string" || !/^\d+$/.test(value)) throw new Error(`not an atomic integer string: ${JSON.stringify(value)}`);
    atomic += BigInt(value);
  }
  return {
    transfers24h: valuesAtomic.length,
    valueAtomic: atomic.toString(),
    valueUsd: Number(atomic) / 10 ** STABLE_DECIMALS,
  };
}

/**
 * A measured per-chain cell. `valuesAtomic` is required for a measured cell; a missing or refused scan
 * becomes the null cell with its reason, never a zero.
 */
export function chainCell({ chain, chainName, address, asset, valuesAtomic, reason }) {
  if (Array.isArray(valuesAtomic)) {
    return {
      chain,
      chainName,
      address: address ?? null,
      asset: asset ?? null,
      status: "measured",
      ...summarizeChainScan(valuesAtomic),
      valuesAtomic,
      reason: null,
    };
  }
  return {
    chain,
    chainName,
    address: address ?? null,
    asset: asset ?? null,
    status: "not measured",
    transfers24h: null,
    valueAtomic: null,
    valueUsd: null,
    valuesAtomic: null,
    reason: reason ?? "not measured — no scan result",
  };
}

/** A seller is measured when at least one advertised chain has a measured cell. */
export function sellerStatus(perChain) {
  return perChain.some((cell) => cell.status === "measured") ? "measured" : "not measured";
}

/** Coverage counts that every surface must read rather than retype. */
export function coverageOf(sellers) {
  const measured = sellers.filter((seller) => seller.status === "measured");
  const chains = new Set();
  for (const seller of measured) for (const cell of seller.perChain) if (cell.status === "measured") chains.add(cell.chain);
  return {
    candidateSellers: sellers.length,
    measuredSellers: measured.length,
    notMeasuredSellers: sellers.length - measured.length,
    measuredChains: [...chains].sort(),
    notMeasuredChains: [
      ...new Set(sellers.flatMap((seller) => seller.perChain.filter((cell) => cell.status !== "measured").map((cell) => cell.chain))),
    ].sort(),
  };
}

/**
 * The invariants a committed measured block must satisfy. The scanner, the guard and the test all call this;
 * a number that cannot be re-derived from `valuesAtomic`, or a null that acquired a number, is red.
 */
export function measuredProblems(block) {
  const problems = [];
  if (!block || typeof block !== "object") return ["measured block is not an object"];
  if (block.schema !== MEASURED_SCHEMA) problems.push(`schema is ${JSON.stringify(block.schema)}, not ${MEASURED_SCHEMA}`);
  if (!Array.isArray(block.sellers)) return [...problems, "sellers is not an array"];
  if (!block.window || typeof block.window.seconds !== "number" || block.window.seconds <= 0) {
    problems.push("window.seconds is missing or not positive");
  }
  if (!Array.isArray(block.sizing) || block.sizing.length === 0) problems.push("sizing is missing — a scan must state how its range was sized");

  for (const seller of block.sellers) {
    const at = `seller ${seller.host}`;
    if (!Array.isArray(seller.perChain)) {
      problems.push(`${at}: perChain is not an array`);
      continue;
    }
    const expected = sellerStatus(seller.perChain);
    if (seller.status !== expected) problems.push(`${at}: status ${JSON.stringify(seller.status)} does not match its cells (${expected})`);
    for (const cell of seller.perChain) {
      const chainAt = `${at} ${cell.chain}`;
      if (cell.status === "measured") {
        if (!Array.isArray(cell.valuesAtomic)) {
          problems.push(`${chainAt}: measured without valuesAtomic evidence`);
          continue;
        }
        const derived = summarizeChainScan(cell.valuesAtomic);
        if (cell.transfers24h !== derived.transfers24h) problems.push(`${chainAt}: transfers does not re-derive from valuesAtomic`);
        if (String(cell.valueAtomic) !== derived.valueAtomic) problems.push(`${chainAt}: valueAtomic does not re-derive from valuesAtomic`);
        if (Math.abs(Number(cell.valueUsd) - derived.valueUsd) > 1e-6) problems.push(`${chainAt}: valueUsd does not re-derive from valuesAtomic`);
      } else {
        if (cell.transfers24h !== null || cell.valueAtomic !== null || cell.valueUsd !== null) {
          problems.push(`${chainAt}: not measured but carries a number instead of null`);
        }
        if (typeof cell.reason !== "string" || cell.reason.length === 0) problems.push(`${chainAt}: not measured without a reason`);
      }
    }
  }

  if (block.coverage) {
    const derived = coverageOf(block.sellers);
    for (const key of ["candidateSellers", "measuredSellers", "notMeasuredSellers"]) {
      if (block.coverage[key] !== derived[key]) problems.push(`coverage.${key} does not re-derive from the seller rows`);
    }
    if (JSON.stringify(block.coverage.measuredChains) !== JSON.stringify(derived.measuredChains)) {
      problems.push("coverage.measuredChains does not re-derive from the seller rows");
    }
  }
  return problems;
}

/** The cell text a page renders: a null is `not measured`, never `$0`. */
export function formatMeasuredCell(valueUsd) {
  return valueUsd === null || valueUsd === undefined || !Number.isFinite(valueUsd) ? "not measured" : `$${valueUsd.toFixed(2)}`;
}
