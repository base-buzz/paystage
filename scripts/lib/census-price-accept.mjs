/**
 * #1705 — the census price field: the seller's 402 accept is the quote, the observatory's
 * `pagePrice` is only what the seller advertises.
 *
 * The host sweep records two different numbers for the same host: the `pagePrice` the observatory
 * advertises (its `cheapestUsd`), and the `accepts[]` array the host's own 402 returned. They are not
 * the same claim. `pagePrice` is a listing's cheapest advertised call; an accept is what a payer is
 * actually quoted for a resource, with its network, asset and payee. Across the 4,432 hosts in the
 * 2026-12-19 sweep that hold both, 4,005 advertise an amount one of their accepts also quotes and
 * 427 do not.
 *
 * This module is pure and offline: it turns sweep rows into comparable host prices, classifies each
 * host, and derives the published record. It never reads the network and never trusts `pagePrice`
 * as a quote.
 *
 * **The unit is the 6-decimal atomic amount** (`amount / 1e6`), the convention every USDC accept on
 * this census uses. A non-6-decimal asset's atomic amount is not a dollar figure, so every derived
 * price keeps its `asset` and `network` beside it and the record says so; nothing here converts one
 * asset into another.
 */

export const CENSUS_PRICE_SCHEMA = "paystage-census-price-accept/v1";

/** The observatory's page figure. It is a listing's cheapest advertised call, never a quote. */
export const ADVERTISED_LABEL = "advertised (observatory cheapest, not a quote)";
/** The host's own 402 accept. This is the figure a payer faces. */
export const QUOTE_LABEL = "402 accept (what a payer is quoted)";

/** The atomic amounts are read as micro-USD: six decimals, the USDC convention on this census. */
export const ATOMIC_UNIT_NOTE =
  "accepts[].amount is divided by 1e6 (six decimals, the USDC convention this census uses), so a figure on an asset with other decimals is the seller's own atomic amount over 1e6, not a dollar price; the asset and network travel with every figure, and no amount is converted between assets";

export const VERDICTS = Object.freeze({
  AGREES: "agrees",
  PAGE_HIGHER: "page-higher",
  PAGE_LOWER: "page-lower",
  PAGE_BETWEEN: "page-between",
});

export const VERDICT_ORDER = Object.freeze([
  VERDICTS.PAGE_HIGHER,
  VERDICTS.PAGE_LOWER,
  VERDICTS.PAGE_BETWEEN,
  VERDICTS.AGREES,
]);

export const VERDICT_MEANING = Object.freeze({
  agrees: "the advertised figure equals an amount one of the host's 402 accepts quotes",
  "page-higher": "the advertised figure is higher than every accept the 402 quotes",
  "page-lower": "the advertised figure is lower than every accept the 402 quotes (a zero is the page's, not the 402's)",
  "page-between": "the advertised figure sits inside the accept range but equals none of them",
});

/** Micro-USD per USD. */
export const MICRO_USD_PER_USD = 1_000_000;

const finite = (value) => typeof value === "number" && Number.isFinite(value);
const string = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** A readable accept: an amount that parses. An accept with no amount is not a price. */
export function normaliseAccepts(row) {
  const accepts = Array.isArray(row?.accepts) ? row.accepts : [];
  const out = [];
  for (const accept of accepts) {
    const atomic = Number(accept?.amount);
    if (!Number.isFinite(atomic) || atomic < 0) continue;
    out.push({
      scheme: string(accept?.scheme),
      network: string(accept?.network),
      asset: string(accept?.asset),
      payTo: string(accept?.payTo),
      amountAtomic: String(accept.amount),
      amountUsd: atomic / MICRO_USD_PER_USD,
    });
  }
  return out;
}

/**
 * The per-network accept prices: each network's cheapest accept, with its asset and accept count.
 * A network is a separate payment rail, so its price is kept separately rather than averaged.
 */
export function acceptsByNetwork(accepts) {
  const groups = new Map();
  for (const accept of accepts) {
    const key = accept.network ?? "unknown";
    const group = groups.get(key);
    if (!group) {
      groups.set(key, { network: key, minUsd: accept.amountUsd, asset: accept.asset, acceptCount: 1 });
      continue;
    }
    group.acceptCount += 1;
    if (accept.amountUsd < group.minUsd) {
      group.minUsd = accept.amountUsd;
      group.asset = accept.asset;
    }
  }
  return [...groups.values()].sort((a, b) => a.minUsd - b.minUsd || a.network.localeCompare(b.network));
}

/**
 * Compare one sweep row's advertised page price with its 402 accepts.
 *
 * Returns `null` when the row is not comparable — no advertised figure, or no readable accept. A
 * missing side is not an agreement and is never filled with a zero.
 */
export function compareHostPrice(row) {
  const advertisedUsd = finite(row?.pagePrice) ? row.pagePrice : null;
  const accepts = normaliseAccepts(row);
  if (advertisedUsd === null || accepts.length === 0) return null;
  const quote = accepts.reduce((best, accept) => (accept.amountUsd < best.amountUsd ? accept : best), accepts[0]);
  const amounts = accepts.map((accept) => accept.amountUsd);
  const minUsd = Math.min(...amounts);
  const maxUsd = Math.max(...amounts);
  const verdict = amounts.includes(advertisedUsd)
    ? VERDICTS.AGREES
    : advertisedUsd > maxUsd
      ? VERDICTS.PAGE_HIGHER
      : advertisedUsd < minUsd
        ? VERDICTS.PAGE_LOWER
        : VERDICTS.PAGE_BETWEEN;
  const networks = acceptsByNetwork(accepts);
  return {
    host: string(row?.host) ?? "unknown",
    advertisedUsd,
    advertisedLabel: ADVERTISED_LABEL,
    quoteUsd: quote.amountUsd,
    quoteAtomic: quote.amountAtomic,
    quoteNetwork: quote.network,
    quoteAsset: quote.asset,
    quotePayTo: quote.payTo,
    quoteLabel: QUOTE_LABEL,
    acceptCount: accepts.length,
    networkCount: networks.length,
    acceptsByNetwork: networks,
    /** True only when two networks quote different amounts: one host, more than one price. */
    networkVarying: networks.length > 1 && new Set(networks.map((entry) => entry.minUsd)).size > 1,
    verdict,
    differenceUsd: advertisedUsd - quote.amountUsd,
  };
}

/**
 * Derive the published record from a sweep.
 *
 * The population is every host holding both figures. The `hosts` array carries every host whose
 * figures differ, so the page can name them rather than only count them, and `networkVarying`
 * carries every host whose networks quote different amounts, each with its per-network prices.
 */
export function deriveCensusPrice(record) {
  if (!record || !Array.isArray(record.rows)) throw new Error("census-price: the sweep has no rows[]");
  const compared = record.rows.map(compareHostPrice).filter(Boolean);
  const differs = compared.filter((row) => row.verdict !== VERDICTS.AGREES);
  const population = {
    hostsWithBoth: compared.length,
    agrees: compared.length - differs.length,
    differs: differs.length,
    pageHigher: compared.filter((row) => row.verdict === VERDICTS.PAGE_HIGHER).length,
    pageLower: compared.filter((row) => row.verdict === VERDICTS.PAGE_LOWER).length,
    pageBetween: compared.filter((row) => row.verdict === VERDICTS.PAGE_BETWEEN).length,
    pageZero: compared.filter((row) => row.advertisedUsd === 0 && row.verdict === VERDICTS.PAGE_LOWER).length,
    networkVarying: compared.filter((row) => row.networkVarying).length,
    networks: new Set(compared.flatMap((row) => row.acceptsByNetwork.map((entry) => entry.network))).size,
    accepts: compared.reduce((sum, row) => sum + row.acceptCount, 0),
  };
  if (population.agrees + population.differs !== population.hostsWithBoth) {
    throw new Error("census-price: the population does not close (agrees + differs != hosts with both)");
  }
  if (population.pageHigher + population.pageLower + population.pageBetween !== population.differs) {
    throw new Error("census-price: the differing hosts do not split into page-higher / page-lower / page-between");
  }
  const host = (row) => ({
    host: row.host,
    advertisedUsd: row.advertisedUsd,
    quoteUsd: row.quoteUsd,
    quoteNetwork: row.quoteNetwork,
    quoteAsset: row.quoteAsset,
    verdict: row.verdict,
    acceptCount: row.acceptCount,
    networkCount: row.networkCount,
  });
  return {
    schema: CENSUS_PRICE_SCHEMA,
    at: string(record.at) ?? null,
    source: string(record.source) ?? null,
    unit: ATOMIC_UNIT_NOTE,
    labels: { advertised: ADVERTISED_LABEL, quote: QUOTE_LABEL },
    meanings: VERDICT_MEANING,
    population,
    hosts: differs
      .slice()
      .sort((a, b) => b.differenceUsd - a.differenceUsd || a.host.localeCompare(b.host))
      .map(host),
    networkVarying: compared
      .filter((row) => row.networkVarying)
      .slice()
      .sort((a, b) => b.networkCount - a.networkCount || a.host.localeCompare(b.host))
      .map((row) => ({
        host: row.host,
        advertisedUsd: row.advertisedUsd,
        networks: row.acceptsByNetwork.map((entry) => ({
          network: entry.network,
          minUsd: entry.minUsd,
          asset: entry.asset,
          acceptCount: entry.acceptCount,
        })),
      })),
  };
}
