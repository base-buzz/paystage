/**
 * The seller list behind `/.well-known/x402` (#956).
 *
 * `apps/hosted/src/routes/well-known.ts` already advertises every paid route, but an indexer that
 * found it still had to fetch each 402 to learn what the seller charges. This derivation turns two
 * committed artefacts into one row per seller:
 *
 *  - `provider-resources.generated.json` — the name, host, quoted price and advertised networks;
 *  - `market-chain-split-addresses.json` — the pay pair (chain, asset, payTo) observed in the
 *    seller's own 402 challenge.
 *
 * Neither file carries all four fields alone, so the list is the **intersection**: a seller appears
 * only when both artefacts describe it. A seller missing from either is named in `excluded`, with
 * the reason, rather than rendered with a guessed field. Nothing here reads a network or `/work/ops`;
 * the inputs are committed and the output is checked against them byte-for-byte.
 *
 * The cap is the observatory's published 99th-percentile income-per-transfer ceiling ($5.01), not
 * the loadgen spend caps. The loadgen caps govern our own spend; this document describes a seller's
 * transaction, so the per-transfer screening ceiling is the cap that applies. The ceiling's own
 * rule says it is a screening threshold and not a verdict, and the document repeats that sentence.
 */

export const PRICES_FILE = "apps/console/src/lib/provider-resources.generated.json";
export const PAY_PAIRS_FILE = "apps/console/src/lib/market-chain-split-addresses.json";
export const CAP_FILE = "apps/console/src/lib/market-observatory.generated.json";

const lower = (value) => (typeof value === "string" ? value.trim().toLowerCase() : "");

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Derive the seller document from the committed inputs.
 *
 * Throws when an input is missing a field the list cannot invent — no cap, no priced providers, no
 * pay-pair sellers. A caller writes nothing in that case; a list with a fabricated field is worse
 * than a failed build.
 */
export function deriveX402Sellers({ prices, payPairs, observatory }) {
  if (!prices || !Array.isArray(prices.providers)) {
    throw new Error(`${PRICES_FILE}: no providers[] array`);
  }
  if (!payPairs || !Array.isArray(payPairs.sellers)) {
    throw new Error(`${PAY_PAIRS_FILE}: no sellers[] array`);
  }
  const ceiling = observatory?.income?.validity?.ceiling;
  const capUsd = ceiling?.valueUsd;
  if (!isFiniteNumber(capUsd)) {
    throw new Error(`${CAP_FILE}: income.validity.ceiling.valueUsd is missing — refusing to publish a seller list with no cap`);
  }
  const capturedOn = prices.source?.capturedOn;
  if (!isNonEmptyString(capturedOn)) {
    throw new Error(`${PRICES_FILE}: source.capturedOn is missing — the document must carry the artefact's date`);
  }

  const byHost = new Map();
  for (const provider of prices.providers) {
    if (isNonEmptyString(provider.host)) byHost.set(lower(provider.host), provider);
  }

  const sellers = [];
  const excluded = [];
  for (const seller of payPairs.sellers) {
    const host = seller.host;
    if (!isNonEmptyString(host)) {
      excluded.push({ host: null, reason: "seller row has no host" });
      continue;
    }
    const provider = byHost.get(lower(host));
    if (!provider) {
      excluded.push({ host, reason: `no record in ${PRICES_FILE}` });
      continue;
    }
    const pairs = (seller.chains ?? []).filter((pair) => isNonEmptyString(pair.chain) && isNonEmptyString(pair.asset));
    if (pairs.length === 0) {
      excluded.push({ host, reason: `no chain/asset pay pair in ${PAY_PAIRS_FILE}` });
      continue;
    }
    if (!isFiniteNumber(provider.priceUsd)) {
      excluded.push({ host, reason: `no numeric priceUsd in ${PRICES_FILE}` });
      continue;
    }
    const [primary] = pairs;
    sellers.push({
      name: isNonEmptyString(provider.name) ? provider.name : host,
      host,
      priceUsd: provider.priceUsd,
      priceText: isNonEmptyString(provider.priceUsdText) ? provider.priceUsdText : `$${provider.priceUsd}`,
      chain: primary.chain,
      asset: primary.asset,
      payTo: isNonEmptyString(primary.address) ? primary.address : null,
      capUsd,
      networks: Array.isArray(provider.networks) ? provider.networks : [],
      payPairs: pairs.map((pair) => ({
        chain: pair.chain,
        asset: pair.asset,
        payTo: isNonEmptyString(pair.address) ? pair.address : null,
      })),
    });
  }

  return {
    schema: "paystage-x402-sellers/v1",
    /** The price artefact's own capture date — never the wall clock at build. */
    generatedAt: capturedOn,
    cap: {
      usd: capUsd,
      basis: "per-transfer 99th-percentile screening ceiling",
      quantile: ceiling.quantile ?? null,
      rule:
        ceiling.rule ??
        "The ceiling is a per-transfer screening threshold, not a verdict, and a legitimate high-price call can sit above it.",
      source: CAP_FILE,
      sourceAt: observatory.at ?? null,
    },
    sources: {
      prices: {
        file: PRICES_FILE,
        schema: prices.schema ?? null,
        capturedOn,
        detailReadOn: prices.source?.detailReadOn ?? null,
      },
      payPairs: {
        file: PAY_PAIRS_FILE,
        schema: payPairs.schema ?? null,
        generatedAt: payPairs.generatedAt ?? null,
      },
      cap: {
        file: CAP_FILE,
        path: "income.validity.ceiling.valueUsd",
        at: observatory.at ?? null,
      },
    },
    selection:
      "Sellers present in both committed artefacts: a quoted price from provider-resources.generated.json and a chain/asset pay pair from market-chain-split-addresses.json. No seller is rendered with an inferred field; one missing either input is excluded by name.",
    coverage: {
      pricedProviders: prices.providers.length,
      payPairSellers: payPairs.sellers.length,
      sellers: sellers.length,
      excluded,
    },
    count: sellers.length,
    sellers,
  };
}

/**
 * Check the rendered-document contract. Returns a list of problems, empty when the document is valid.
 *
 * The four failures the row names are all here: an empty seller list, an entry with no
 * price/chain/asset, a count that disagrees with the array, and a missing document date.
 */
export function validateX402Sellers(document) {
  const problems = [];
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    return ["document is not an object"];
  }
  if (!Array.isArray(document.sellers)) {
    return ["sellers is not an array"];
  }
  if (document.sellers.length === 0) problems.push("sellers is empty");
  if (!isNonEmptyString(document.generatedAt) || !/^\d{4}-\d{2}-\d{2}/.test(document.generatedAt)) {
    problems.push("generatedAt is missing or not an ISO date");
  }
  if (!isFiniteNumber(document.cap?.usd)) {
    problems.push("cap.usd is missing");
  }
  if (document.count !== document.sellers.length) {
    problems.push(`count ${document.count ?? "missing"} disagrees with ${document.sellers.length} seller(s)`);
  }
  for (const [index, seller] of document.sellers.entries()) {
    const where = `sellers[${index}]${isNonEmptyString(seller?.host) ? ` (${seller.host})` : ""}`;
    if (!isNonEmptyString(seller?.name) && !isNonEmptyString(seller?.host)) {
      problems.push(`${where}: has neither name nor host`);
    }
    if (!isFiniteNumber(seller?.priceUsd)) {
      problems.push(`${where}: no numeric priceUsd`);
    }
    if (!isNonEmptyString(seller?.chain)) {
      problems.push(`${where}: no chain`);
    }
    if (!isNonEmptyString(seller?.asset)) {
      problems.push(`${where}: no asset`);
    }
    if (!isFiniteNumber(seller?.capUsd)) {
      problems.push(`${where}: no capUsd`);
    } else if (isFiniteNumber(document.cap?.usd) && seller.capUsd !== document.cap.usd) {
      problems.push(`${where}: capUsd ${seller.capUsd} disagrees with document cap ${document.cap.usd}`);
    }
  }
  return problems;
}

/**
 * The N cheapest endpoints in a derived seller document (#958), ascending by quoted price with ties
 * broken by host.
 *
 * **This is the selector**, not a second one: the input is the document `deriveX402Sellers` returns,
 * so the price/chain/asset on every row came from the same intersection the discovery document uses.
 * The tie-break is the recorded host's code-unit order (`<`/`>`, not `localeCompare`, whose collation
 * depends on the runtime's ICU data), which makes the output stable across machines and Node versions.
 *
 * A document with fewer than `limit` sellers throws: a "three cheapest" list that renders two rows is
 * not a shorter answer, it is a different claim.
 */
export function cheapestSellers(document, limit = 3) {
  if (!document || !Array.isArray(document.sellers)) {
    throw new Error("cheapestSellers: the document has no sellers[] array");
  }
  if (!Number.isInteger(limit) || limit <= 0) throw new Error(`cheapestSellers: limit must be a positive integer, got ${limit}`);
  if (document.sellers.length < limit) {
    throw new Error(`cheapestSellers: the document holds ${document.sellers.length} seller(s), fewer than the ${limit} requested`);
  }
  return [...document.sellers]
    .sort((a, b) => {
      if (a.priceUsd !== b.priceUsd) return a.priceUsd - b.priceUsd;
      const left = String(a.host);
      const right = String(b.host);
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .slice(0, limit)
    .map((seller, index) => ({ rank: index + 1, ...seller }));
}
