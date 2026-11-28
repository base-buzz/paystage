/**
 * The census arithmetic, in one place (#498).
 *
 * The `/state-of-x402` and `/lab` pages quote a catalogue reading: resources advertised, accepts, distinct payees,
 * networks, screening, asks. Those numbers used to be typed into JSX and into a collector that stored its own median,
 * which is how a median of **3,144** was filed where the rows say **3,142** on 2026-11-27: `sorted(s)[len(s)//2]` takes
 * the upper middle of an even-length sample instead of averaging the two middles.
 *
 * So the rule here is not "recompute before publishing" — it is "compute once, and check the stored copy against the
 * rows". `deriveSupplyCensus` is the only implementation of the supply statistics; `deriveCheckedSellersCensus` is the
 * only implementation of the probe median. `scripts/derive-census.mjs` re-derives and compares the committed copies, and
 * the even-length case is pinned in `scripts/derive-census.test.mjs`.
 *
 * Inputs are the files as they actually ship, not an idealised shape:
 *   - `/work/ops/docs/state/supply/<date>.json` has `items` (the raw accept rows) and `rows` (an accepts **count**).
 *     `rows` is not the raw array, and treating it as one silently derives every count as `undefined`.
 *   - its `payees` count is over lower-cased payee strings, so distinct payees here are lower-cased too.
 *   - `/work/ops/docs/state/checked-sellers-probe-<date>.json` carries `rows[].challenge_header_bytes`, the sample
 *     behind `/lists`' "median 3,142".
 */

/** Keep only finite numbers; the raw rows contain strings, nulls and non-USDC amounts. */
function finite(values) {
  return values.map(Number).filter((value) => Number.isFinite(value));
}

/**
 * The upper middle value — the exact expression that produced 3,144.
 *
 * Exported so the regression test can assert the wrong answer as well as the right one; a test that only asserts the
 * average would not show that this is the bug being avoided.
 */
export function upperMiddle(sorted) {
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
}

/**
 * Median with the even-length rule: **average the two middle values**.
 *
 * `round` is for integer populations (header bytes): 3,140 and 3,144 average to 3,142, and 3,141/3,144 rounds to 3,143
 * the same way the checked-seller generator has always published it. USDC asks are not rounded, because the value is a
 * measurement, not a display convenience.
 */
export function median(values, { round = false } = {}) {
  const sorted = finite(values).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = sorted.length / 2;
  const value =
    sorted.length % 2 === 1
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  return round ? Math.round(value) : value;
}

/**
 * The collector's p90: the value at `floor(q * n)`, capped at the last index.
 *
 * Kept identical to `quantile()` in `/work/ops/bin/market-collect.mjs` so the check cannot call a correct implementation
 * a mismatch. At n = 25,585 this is the 23,026th value, which is also the nearest-rank p90.
 */
export function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** The accept rows in a supply snapshot, accepting `items` (real shape) and a raw array for tests. */
export function supplyRowsOf(snapshot) {
  if (Array.isArray(snapshot)) return snapshot;
  if (Array.isArray(snapshot?.items)) return snapshot.items;
  throw new Error("supply snapshot has no items[] array — `rows` is a count, not the raw rows");
}

/** A CAIP-2 identifier is `namespace:reference` with no whitespace; anything else is a bare label. */
function isCaip2(network) {
  return /^[a-z0-9-]+:[a-zA-Z0-9]+$/.test(String(network));
}

/**
 * Every supply figure the pages publish, derived from the raw accept rows.
 *
 * `totalAdvertised` is the one value that is not derivable from the rows: the discovery endpoint's pagination total is
 * the only place it exists, so it is carried from the snapshot and checked against the snapshot rather than recomputed.
 * The returned `notDerived` list records that rather than letting the table imply otherwise.
 */
export function deriveSupplyCensus(snapshot) {
  const rows = supplyRowsOf(snapshot);
  if (rows.length === 0) throw new Error("supply snapshot has no accept rows");

  const resources = new Set();
  const hosts = new Set();
  const payees = new Map();
  const networks = new Set();
  const screening = {};
  const amounts = [];
  let baseAccepts = 0;
  let solanaAccepts = 0;
  let bareLabelAccepts = 0;
  let flagged = 0;

  for (const row of rows) {
    const resource = String(row?.resource ?? "");
    if (resource) resources.add(resource);
    let host = null;
    try {
      host = resource ? new URL(resource).host : null;
    } catch {
      host = null;
    }
    if (host) hosts.add(host);

    const payee = String(row?.payee ?? "").toLowerCase();
    if (payee) {
      const entry = payees.get(payee) ?? { accepts: 0, resources: new Set(), hosts: new Set() };
      entry.accepts += 1;
      if (resource) entry.resources.add(resource);
      if (host) entry.hosts.add(host);
      payees.set(payee, entry);
    }

    const network = String(row?.network ?? "");
    if (network) networks.add(network);
    if (network === "eip155:8453") baseAccepts += 1;
    if (network === "solana" || network.startsWith("solana:")) solanaAccepts += 1;
    if (!isCaip2(network)) bareLabelAccepts += 1;

    const screened = String(row?.screened ?? "unrecorded");
    screening[screened] = (screening[screened] ?? 0) + 1;
    if (screened !== "clear-of-lists") flagged += 1;

    const amount = Number(row?.amount) / 1e6;
    if (Number.isFinite(amount)) amounts.push(amount);
  }

  amounts.sort((a, b) => a - b);
  const topPayees = [...payees.entries()]
    .sort((a, b) => b[1].accepts - a[1].accepts || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([payee, entry]) => ({
      payee,
      accepts: entry.accepts,
      resources: entry.resources.size,
      hosts: entry.hosts.size,
    }));
  const topTenAccepts = topPayees.reduce((total, entry) => total + entry.accepts, 0);

  return {
    snapshot: typeof snapshot?.snapshot === "string" ? snapshot.snapshot : null,
    measuredAt: snapshot?.measured_at ?? null,
    source: snapshot?.source ?? null,
    totalAdvertised: Number.isFinite(Number(snapshot?.total_advertised))
      ? Number(snapshot.total_advertised)
      : null,
    accepts: rows.length,
    resources: resources.size,
    payees: payees.size,
    hosts: hosts.size,
    networks: networks.size,
    flagged,
    screening,
    baseAccepts,
    solanaAccepts,
    bareLabelAccepts,
    medianAskUsdc: median(amounts),
    p90AskUsdc: quantile(amounts, 0.9),
    topTenAccepts,
    topTenShare: rows.length === 0 ? null : topTenAccepts / rows.length,
    topPayees,
    notDerived: ["totalAdvertised (the discovery endpoint's pagination total, read from the snapshot header)"],
  };
}

/**
 * The checked-seller census behind `/lists`: header-byte distribution and both denominators (#494, #499).
 *
 * The exact 2026-11-27 case: 96 measured headers, the two middle values are 3,140 and 3,144. Averaging publishes
 * **3,142**; the upper middle publishes **3,144**, which is what the row was filed for.
 */
export function deriveCheckedSellersCensus(probe) {
  const rows = Array.isArray(probe) ? probe : probe?.rows;
  if (!Array.isArray(rows)) throw new Error("checked-seller probe has no rows[] array");

  const sizes = finite(rows.map((row) => row?.challenge_header_bytes))
    .filter((value) => value > 0)
    .sort((a, b) => a - b);
  const hostSet = new Set(rows.map((row) => String(row?.host ?? "")).filter(Boolean));
  const oversize = rows
    .filter((row) => Number(row?.challenge_header_bytes) > 8192)
    .map((row) => ({
      host: String(row?.host ?? ""),
      resource: String(row?.resource ?? ""),
      bytes: Number(row?.challenge_header_bytes),
    }))
    .sort((a, b) => b.bytes - a.bytes);

  const hostCounts = new Map();
  for (const row of rows) {
    const host = String(row?.host ?? "");
    hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
  }
  const largestHost = [...hostCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;

  return {
    measuredAt: probe?.verifiedOn ?? null,
    headerBytes: {
      measured: sizes.length,
      min: sizes[0] ?? null,
      median: median(sizes, { round: true }),
      max: sizes.at(-1) ?? null,
      limit: 8192,
      oversize,
    },
    denominators: {
      resources: rows.length,
      hosts: hostSet.size,
      resourcesOver8kb: rows.filter((row) => Number(row?.challenge_header_bytes) > 8192).length,
      hostsOver8kb: new Set(
        rows
          .filter((row) => Number(row?.challenge_header_bytes) > 8192)
          .map((row) => String(row?.host ?? "")),
      ).size,
      largestHost: largestHost ? [largestHost[0], largestHost[1]] : null,
    },
  };
}

/** Numeric equality that does not make a float representation difference look like drift. */
export function sameNumber(published, derived) {
  if (published === derived) return true;
  const a = Number(published);
  const b = Number(derived);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-9);
}

/**
 * Flatten a derived census and a published copy into `statistic · published · derived · agree` rows.
 *
 * Missing published values are `undefined`, which reads as disagreeing rather than as a pass. The caller decides the
 * exit code; keeping this pure is what lets the test assert the 3,144 case without spawning a process.
 */
export function compareCensus(derived, published, prefix = "") {
  const rows = [];
  const walk = (object, against, path) => {
    for (const [key, value] of Object.entries(object ?? {})) {
      if (key === "notDerived") continue;
      const name = path ? `${path}.${key}` : key;
      const publishedValue = against?.[key];
      if (Array.isArray(value)) {
        // largestHost is a [host, count] pair and is compared as a unit; no other array is on the published surface.
        rows.push({
          statistic: `${prefix}${name}`,
          published: publishedValue,
          derived: value,
          agree: JSON.stringify(publishedValue) === JSON.stringify(value),
        });
      } else if (value && typeof value === "object") {
        walk(value, publishedValue, name);
      } else {
        rows.push({
          statistic: `${prefix}${name}`,
          published: publishedValue,
          derived: value,
          agree: sameNumber(publishedValue, value),
        });
      }
    }
  };
  walk(derived, published, "");
  return rows;
}
