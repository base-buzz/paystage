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

import { readFileSync } from "node:fs";
import { PRICE_ABSENT, PRICE_SHAPES, PRICE_UNKNOWN, extractAtomicPrice } from "./price-shape.mjs";

/**
 * #941 — the network classifier lives with the console because the pages render it too. The census derivation is the
 * writer, so it must refuse a capture containing a network the classifier has never seen: an unknown string is not a
 * fourth bucket, it is a row that nobody classified and that must not be counted either way.
 */
const NETWORKS_FILE = new URL("../../apps/console/src/lib/networks.json", import.meta.url);
let networkVerdicts = null;

export function loadNetworkClassifications() {
  if (networkVerdicts === null) {
    const parsed = JSON.parse(readFileSync(NETWORKS_FILE, "utf8"));
    networkVerdicts = parsed?.networks ?? {};
  }
  return networkVerdicts;
}

/** Classify a network string; `null` when the classification file does not name it. */
export function networkVerdict(network) {
  return loadNetworkClassifications()[network]?.verdict ?? null;
}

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
  /**
   * The raw payee strings, **not** lower-cased (#906). They differ from `payees.size` by the number of EVM
   * addresses that appear once in checksum casing and once in lower case: one payee, two strings. The count is
   * kept so the page can state the gap between the two readings instead of silently choosing one side.
   */
  const payeeStrings = new Set();
  const networks = new Set();
  const networkCounts = new Map();
  const screening = {};
  const amounts = [];
  let baseAccepts = 0;
  let solanaAccepts = 0;
  let bareLabelAccepts = 0;
  let flagged = 0;
  /**
   * #976: the two other payee strings the seller count refuses, counted rather than assumed. A row with no
   * `payee` and a row publishing only the zero address are both in the capture and neither is a seller; the
   * exclusions beside the seller count carry their counts so a reader can see the rule was applied, not
   * believed. Both are zero in the 2026-12-05 capture — "we measured zero" is printed, not omitted.
   */
  const ZERO_ADDRESS = /^0x0{40}$/;
  let blankPayeeRows = 0;
  let zeroAddressRows = 0;

  /**
   * Request method (#466). The supply rows are discovery entries, and the 2026-11-24 fixture records no verb at all —
   * `resource, network, asset, amount, price_note, payee, screened` and nothing else. So this is derived rather than
   * assumed: if a future snapshot adds a method field, `recorded` flips and the counts below are computed from the rows,
   * which means the page and the check move together instead of a hand-written "POST-only = 0" becoming a lie.
   *
   * A row counts as POST-only when the only method it records is `POST`; a row with a known `GET` is not. No field means
   * `postOnly` is null, not 0: "we did not measure" and "we measured zero" are different sentences.
   */
  const METHOD_FIELDS = ["method", "request_method", "http_method", "verb", "method_that_402s"];
  let methodRows = 0;
  let getRows = 0;
  let postRows = 0;
  for (const row of rows) {
    const field = METHOD_FIELDS.find(
      (name) => typeof row?.[name] === "string" && row[name].trim() !== "",
    );
    if (field === undefined) continue;
    methodRows += 1;
    const value = row[field].trim().toUpperCase();
    if (value.includes("GET")) getRows += 1;
    else if (value === "POST" || value.includes("POST")) postRows += 1;
  }
  const rowFields = [...new Set(rows.flatMap((row) => Object.keys(row ?? {})))].sort();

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

    const rawPayee = String(row?.payee ?? "").trim();
    if (rawPayee) payeeStrings.add(rawPayee);
    const payee = rawPayee.toLowerCase();
    if (!payee) blankPayeeRows += 1;
    else if (ZERO_ADDRESS.test(payee)) zeroAddressRows += 1;
    if (payee) {
      const entry = payees.get(payee) ?? { accepts: 0, resources: new Set(), hosts: new Set() };
      entry.accepts += 1;
      if (resource) entry.resources.add(resource);
      if (host) entry.hosts.add(host);
      payees.set(payee, entry);
    }

    const network = String(row?.network ?? "");
    if (network) {
      networks.add(network);
      networkCounts.set(network, (networkCounts.get(network) ?? 0) + 1);
    }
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

  /**
   * #941: separate the mainnet figure from the testnet and unclassified accepts. The published totals are mainnet-only;
   * the excluded counts travel beside them. A network absent from the classification file throws here, so a new chain
   * cannot enter the catalogue silently.
   */
  const missing = [...networkCounts.keys()].filter((network) => networkVerdict(network) === null).sort();
  if (missing.length > 0) {
    throw new Error(
      `network classification missing ${missing.length} network(s): ${missing.join(", ")} — add each to apps/console/src/lib/networks.json with its cited source`,
    );
  }
  const listingTotals = { all: 0, mainnet: 0, testnet: 0, unclassified: 0 };
  const networkBreakdown = [...networkCounts.entries()]
    .map(([network, accepts]) => {
      const verdict = networkVerdict(network);
      listingTotals.all += accepts;
      listingTotals[verdict] += accepts;
      return { network, accepts, verdict, name: loadNetworkClassifications()[network]?.name ?? network };
    })
    .sort((a, b) => b.accepts - a.accepts || a.network.localeCompare(b.network));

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

  /**
   * **The largest payees by distinct host count (#906), not by accepts.** The row asks for one row per payee
   * carrying that payee's host count; ranking by accepts would name a different population and let a reader
   * mistake 535 accepts on one host for a wide catalogue. Ties break on accepts, then on the address, so the
   * order is reproducible from the rows rather than from map insertion.
   */
  const topByHosts = [...payees.entries()]
    .sort((a, b) => b[1].hosts.size - a[1].hosts.size || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([payee, entry]) => ({
      payee,
      hosts: entry.hosts.size,
      accepts: entry.accepts,
      resources: entry.resources.size,
    }));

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
    /** #941: the published totals are `listingTotals.mainnet`; the other two are stated as excluded. */
    listingTotals,
    /** #941: every network string seen in the capture, its count and its cited verdict. */
    networkBreakdown,
    medianAskUsdc: median(amounts),
    p90AskUsdc: quantile(amounts, 0.9),
    topTenAccepts,
    topTenShare: rows.length === 0 ? null : topTenAccepts / rows.length,
    topPayees,
    /**
     * The published seller count (#906). `distinctPayees` is the count of distinct **addresses** — the number
     * the page publishes. `distinctPayeeStrings` is the count of raw strings in `items[]`; the difference is
     * EVM checksum casing, and both are published so the gap is stated rather than papered over.
     */
    payeeMap: {
      distinctPayees: payees.size,
      distinctPayeeStrings: payeeStrings.size,
      caseOnlyDuplicates: payeeStrings.size - payees.size,
      /** #976: raw rows the seller count refuses, so the page can print the exclusion and its basis. */
      blankPayeeRows,
      zeroAddressRows,
      sampleItems: rows.length,
      distinctHosts: hosts.size,
      topByHosts,
    },
    /** The field names the rows actually carry, so the page can show the schema it is speaking about. */
    rowFields,
    methods: {
      recorded: methodRows > 0,
      measured: methodRows,
      get: methodRows > 0 ? getRows : null,
      post: methodRows > 0 ? postRows : null,
      postOnly: methodRows > 0 ? postRows : null,
      denominator: rows.length,
    },
    notDerived: [
      "totalAdvertised (the discovery endpoint's pagination total, read from the snapshot header)",
      "request methods (no supply row carries a method field; see methods.recorded)",
    ],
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
    methodSplit: deriveMethodSplit(rows),
    priceShapes: derivePriceShapeSummary(rows),
  };
}

/**
 * Which verb produced the 402, counted per resource from the probe rows (#466).
 *
 * `method_that_402s` is the probe's own per-row answer: `GET` means a plain GET got the challenge, `POST` means only a
 * POST did. A resource that answered no challenge has `none` and is not counted in `answered`; the page says so rather
 * than folding it into GET. `postOnlyFirstStatus` counts what a GET got instead, which is the concrete cost of a
 * GET-only crawler: 16 of the 22 returned 404 and 6 returned 405 on 2026-11-27, so a crawler counting 404s as "missing"
 * understates the market.
 */
export function deriveMethodSplit(rows) {
  let get = 0;
  let post = 0;
  const postOnlyFirstStatus = {};
  for (const row of rows) {
    const method = String(row?.method_that_402s ?? "").toUpperCase();
    if (method === "GET") get += 1;
    else if (method === "POST") {
      post += 1;
      if (row?.status === 402 && row?.firstStatus != null) {
        const status = String(row.firstStatus);
        postOnlyFirstStatus[status] = (postOnlyFirstStatus[status] ?? 0) + 1;
      }
    }
  }
  return { get, post, answered: get + post, postOnlyFirstStatus };
}

/**
 * The price-shape census (#466): decode each row's own challenge, run the shared extractor, and count what it read.
 *
 * `compared` is the number of challenges from which an atomic amount was read; `matched` is how many of those equal the
 * `advertisedPriceAtomic` the catalogue listed. An `unknown` row is named, never dropped: the page can then say which
 * resources the extractor could not read instead of publishing a comparison rate over a denominator it shrank secretly.
 * Rows with no `payment-required` header are not challenges and are not counted as `absent` prices.
 */
export function derivePriceShapeSummary(rows) {
  const shapes = {};
  for (const shape of PRICE_SHAPES) shapes[shape.id] = 0;
  shapes[PRICE_ABSENT] = 0;
  shapes[PRICE_UNKNOWN] = 0;
  let measured = 0;
  let compared = 0;
  let matched = 0;
  const unknown = [];

  for (const row of rows) {
    const header = row?.challenge_headers?.["payment-required"];
    if (typeof header !== "string" || header.trim() === "") continue;
    let payload;
    try {
      payload = JSON.parse(Buffer.from(header, "base64").toString("utf8"));
    } catch {
      measured += 1;
      shapes[PRICE_UNKNOWN] += 1;
      unknown.push({ host: String(row?.host ?? ""), resource: String(row?.resource ?? ""), reason: "challenge is not decodable JSON" });
      continue;
    }
    measured += 1;
    const result = extractAtomicPrice(payload);
    shapes[result.shape] = (shapes[result.shape] ?? 0) + 1;
    if (result.atomic === null) {
      if (result.shape === PRICE_UNKNOWN) {
        unknown.push({ host: String(row?.host ?? ""), resource: String(row?.resource ?? ""), reason: "no shape matched" });
      }
      continue;
    }
    compared += 1;
    const advertised = String(row?.advertisedPriceAtomic ?? "");
    if (advertised !== "" && result.atomic === advertised) matched += 1;
  }

  return { measured, shapes, compared, matched, unknown };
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
