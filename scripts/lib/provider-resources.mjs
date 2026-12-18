/**
 * The provider record: a seller's price with the resource path it belongs to (#774).
 *
 * The observatory publishes `endpoints: 8` and `cheapestUsd: "0.001"` on a provider, and a root URL that
 * answers a homepage. Neither tells a buyer **which path** the price is for, so the price cannot be
 * re-checked or linked. This module turns the observatory's per-provider endpoint detail into a record
 * where every provider carries at least one priced resource path, and derives the published price
 * distribution from those same records rather than from a second, hand-typed number.
 *
 * Rules it enforces so the page cannot publish a price that belongs to nothing:
 *
 *  - a provider is only emitted with a path when its detail carried at least one priced endpoint;
 *  - the recorded price is the endpoint's own `priceMicroUsd`, converted once, with the micro value kept;
 *  - the endpoint must be `https:` and its host must be the provider's host — a price recorded against
 *    another origin is not evidence that this seller quotes it;
 *  - the distribution's denominator is the number of records emitted, and every percentile is derived
 *    from those prices, never passed in.
 *
 * Missing is `unresolved`: a provider whose detail 404s or carries no priced endpoint is counted and
 * named, never dropped; the page says how many records could not be built.
 */

/** USDC and the observatory's `priceMicroUsd` both carry six decimals; one conversion, in one place. */
export const MICRO_USD_PER_USD = 1_000_000;
/** Under a cent is a fact about the price, stated as a strict bound so $0.0100 is not counted as under. */
export const UNDER_CENT_USD = 0.01;

/**
 * The nearest-rank percentile, chosen and stated rather than left to a library.
 *
 * With a discrete price grid (many sellers at $0.001) an interpolating percentile invents a price between
 * two quotes that nobody offers. Nearest-rank returns a price some seller actually quotes, which is what
 * "the median cheapest call" has to mean here.
 */
export function percentile(prices, p) {
  if (!Array.isArray(prices) || prices.length === 0) return null;
  if (!(p >= 0 && p <= 1)) throw new Error(`percentile: p must be 0..1, got ${p}`);
  const sorted = [...prices].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1];
}

/** Micro-USD to USD, with the division in one function so no page re-implements it. */
export function usdFromMicro(micro) {
  return micro / MICRO_USD_PER_USD;
}

/** The exact decimal string a price is written as, without trailing zeros or a floating-point locale. */
export function formatUsd(value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return value.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * The cheapest priced endpoint on a provider detail. Ties are broken by URL so the record is stable, and
 * every tied path is kept in `tiedPaths` because two paths at one price are both true answers.
 */
export function cheapestEndpoint(endpoints) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) return null;
  const priced = endpoints
    .filter((e) => Number.isInteger(e?.priceMicroUsd) && e.priceMicroUsd > 0)
    .sort((a, b) => a.priceMicroUsd - b.priceMicroUsd || String(a.url).localeCompare(String(b.url)));
  if (priced.length === 0) return null;
  const cheapest = priced[0];
  return {
    cheapest,
    tied: priced.filter((e) => e.priceMicroUsd === cheapest.priceMicroUsd),
  };
}

/** The host a URL belongs to, lower-cased, or null when it is not an absolute https URL. */
export function httpsHost(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** One provider record, or a stated reason it could not be built. */
export function providerRecord(entry, listingsByHost = new Map()) {
  const host = String(entry?.host ?? "").toLowerCase();
  if (!host) return { host, reason: "no host" };
  const endpoints = Array.isArray(entry?.endpoints) ? entry.endpoints : [];
  if (endpoints.length === 0) return { host, reason: entry?.error ? `detail answered ${entry.error}` : "no endpoints published" };
  const pick = cheapestEndpoint(endpoints);
  if (!pick) return { host, reason: "no priced endpoint" };
  const pathHost = httpsHost(pick.cheapest.url);
  if (pathHost === null) return { host, reason: "cheapest endpoint is not an https URL" };
  if (pathHost !== host) return { host, reason: `cheapest endpoint belongs to ${pathHost}, not the provider` };

  const listing = listingsByHost.get(host) ?? null;
  const priceUsd = usdFromMicro(pick.cheapest.priceMicroUsd);
  return {
    record: {
      host,
      name: entry?.name ?? listing?.name ?? null,
      endpointCount: Number.isInteger(entry?.endpointCount) ? entry.endpointCount : null,
      /** The number the observable world shows: a path and what it costs. */
      path: new URL(pick.cheapest.url).pathname,
      url: pick.cheapest.url,
      method: pick.cheapest.method ?? "GET",
      priceMicroUsd: pick.cheapest.priceMicroUsd,
      priceUsd,
      priceUsdText: `$${formatUsd(priceUsd)}`,
      networks: Array.isArray(pick.cheapest.networks) ? pick.cheapest.networks : [],
      tiedPathCount: pick.tied.length,
      /** Marketplace fields, carried through only when the committed listings snapshot has them. */
      settled: listing?.settled ?? null,
      transfers7d: typeof listing?.transfers7d === "number" ? listing.transfers7d : null,
      income7dUsd: typeof listing?.income7dUsd === "number" ? listing.income7dUsd : null,
    },
  };
}

/**
 * The whole artefact. `source` is the provenance block copied from the source snapshot; `population` and
 * `distribution` are derived here, so the page can never pair a total with a different denominator.
 */
export function deriveProviderResources(source, listings = []) {
  const listingsByHost = new Map(
    listings.filter((l) => l && typeof l.host === "string").map((l) => [l.host.toLowerCase(), l]),
  );
  const providers = [];
  const unresolved = [];
  for (const entry of source.rows ?? source.providers ?? []) {
    const result = providerRecord(entry, listingsByHost);
    if (result.record) providers.push(result.record);
    else unresolved.push({ host: result.host, reason: result.reason });
  }
  providers.sort((a, b) => a.priceUsd - b.priceUsd || a.host.localeCompare(b.host));

  const prices = providers.map((p) => p.priceUsd);
  const underCent = prices.filter((p) => p < UNDER_CENT_USD).length;
  const distribution = {
    /** The denominator the percentages use: records with a priced path, not the provider list. */
    pricedSellers: providers.length,
    p50Usd: percentile(prices, 0.5),
    p90Usd: percentile(prices, 0.9),
    p95Usd: percentile(prices, 0.95),
    minUsd: prices.length ? Math.min(...prices) : null,
    maxUsd: prices.length ? Math.max(...prices) : null,
    underCent,
    underCentShare: prices.length ? underCent / prices.length : null,
    method:
      "cheapest priced endpoint per provider from the observatory's own per-provider detail; percentile = nearest-rank over the quoted prices (never interpolated); p50/p90/p95 are published; 'under a cent' is a strict < $0.01",
  };

  return {
    schema: "paystage-provider-resources/v1",
    source: {
      name: source.source?.name ?? "x402 Observatory",
      listUrl: source.source?.listUrl ?? null,
      detailUrl: source.source?.detailUrl ?? null,
      /** The observatory's provider capture this records — the date the prices belong to. */
      capturedOn: source.source?.capturedOn ?? null,
      /** When the per-provider details were read: a different date from the capture, and stated separately. */
      detailReadOn: source.source?.detailReadOn ?? null,
      note:
        "A provider record is the observatory's endpoint detail for that host: the quoted price is the endpoint's own priceMicroUsd, not an aggregate. The observatory's provider list publishes an endpoint count and a cheapest price without a path; this artefact is that missing path, one per provider.",
    },
    population: {
      providersInSource: (source.rows ?? source.providers ?? []).length,
      withPricedPath: providers.length,
      unresolved: unresolved.length,
    },
    distribution,
    providers,
    unresolved,
  };
}

/**
 * #1116: no percentile renders without the population it describes.
 *
 * The guard works on two inputs: the rendered HTML (the test renders the page and checks the markup) and
 * the page source (the CI check is plain Node and does not compile TSX). Both fail when a percentile
 * figure appears without a population, which is the state R323 showed can move a number by 40% while
 * looking identical.
 */
const PERCENTILE_WORDS = /\b(p50|p90|p95|median)\b/i;
/** A text node may state its population in words (e.g. "4,723 host listings") instead of an ancestor attribute. */
const PERCENTILE_TEXT_POPULATION = /\b(?:host listings?|hosts?|identical[- ]figure groups?|payee groups?|payees?|priced (?:host )?(?:listings?|sellers?|hosts?)|population|sample|denominator)\b/i;
const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/** Every percentile element and percentile text node in rendered HTML must name its population. */
export function percentileMarkupProblems(html) {
  const problems = [];
  if (typeof html !== "string" || html.trim() === "") return ["the rendered markup is empty"];
  const tokens = html.match(/<[^>]+>|[^<]+/g) ?? [];
  const stack = [];
  const hasPopulationAncestor = () => stack.some((entry) => entry.population);
  const tagNameOf = (token) => /^<\/?\s*([a-zA-Z][\w:-]*)/.exec(token)?.[1]?.toLowerCase() ?? null;

  for (const token of tokens) {
    if (token.startsWith("<!--") || token.startsWith("<!")) continue;
    if (token.startsWith("</")) {
      const name = tagNameOf(token);
      for (let index = stack.length - 1; index >= 0; index -= 1) {
        if (stack[index].tag === name) {
          stack.length = index;
          break;
        }
      }
      continue;
    }
    if (token.startsWith("<")) {
      const name = tagNameOf(token) ?? "element";
      const hasPercentile = /\sdata-percentile(?:\s*=|\s|>|\/)/i.test(token);
      const populationMatch = /\sdata-population\s*=\s*"([^"]*)"/i.exec(token);
      const hasPopulationAttribute = /\sdata-population(?:\s*=|\s|>|\/)/i.test(token);
      const population = Boolean(populationMatch && populationMatch[1].trim() !== "");
      if (hasPopulationAttribute && !population) {
        problems.push(`element <${name}> has an empty data-population`);
      }
      if (hasPercentile) {
        const percentileMatch = /\sdata-percentile\s*=\s*"([^"]*)"/i.exec(token);
        const label = percentileMatch?.[1]?.trim() || "(unlabelled)";
        if (!percentileMatch || !percentileMatch[1].trim()) problems.push(`element <${name}> has an empty data-percentile`);
        if (!hasPopulationAttribute || !population) {
          problems.push(`percentile ${label} renders without a population (missing data-population on its element)`);
        }
      }
      const selfClosing = /\/>$/.test(token) || VOID_ELEMENTS.has(name);
      if (!selfClosing) stack.push({ tag: name, population });
      continue;
    }
    const text = token.trim();
    if (text && PERCENTILE_WORDS.test(text) && !hasPopulationAncestor() && !PERCENTILE_TEXT_POPULATION.test(text)) {
      problems.push(`percentile text "${text.slice(0, 90)}" renders without a population (no data-population ancestor)`);
    }
  }
  return problems;
}

/** Every opening JSX/HTML tag in a source file, with the line it starts on. */
function openingTags(source) {
  const tags = [];
  let index = 0;
  while (index < source.length) {
    if (source[index] !== "<" || !/[A-Za-z]/.test(source[index + 1] ?? "")) {
      index += 1;
      continue;
    }
    let cursor = index + 1;
    let braces = 0;
    let quote = null;
    for (; cursor < source.length; cursor += 1) {
      const ch = source[cursor];
      if (quote) {
        if (ch === "\\") cursor += 1;
        else if (ch === quote) quote = null;
        continue;
      }
      if (braces > 0) {
        if (ch === '"' || ch === "'" || ch === "`") quote = ch;
        else if (ch === "{") braces += 1;
        else if (ch === "}") braces -= 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") quote = ch;
      else if (ch === "{") braces += 1;
      else if (ch === ">") {
        cursor += 1;
        break;
      }
    }
    tags.push({ text: source.slice(index, cursor), line: source.slice(0, index).split("\n").length });
    index = cursor;
  }
  return tags;
}

/**
 * Static counterpart for `scripts/check-provider-resources.mjs`: every tag that marks a percentile with
 * `data-percentile` must carry its own non-empty `data-population`, and a line that renders a percentile
 * word or reads a percentile field must sit beside a population marker or a population noun. Comments
 * explain the rule and are skipped.
 */
export function percentileSourceProblems(source, { window = 4 } = {}) {
  const problems = [];
  if (typeof source !== "string" || source.trim() === "") return ["the page source is empty"];
  for (const tag of openingTags(source)) {
    if (!/\sdata-percentile(?:\s*=|\s|\/|>)/i.test(tag.text)) continue;
    const population = /\sdata-population\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]*)\})/i.exec(tag.text);
    const value = population ? (population[1] ?? population[2] ?? population[3] ?? "").trim() : "";
    if (!population || value === "") {
      problems.push(`line ${tag.line}: a percentile tag carries no data-population`);
    }
  }
  const lines = source.split("\n");
  const POPULATION = /\b(hosts?|host listings|payees?|payee groups|priced sellers?|population|sample|denominator)\b/i;
  lines.forEach((line, index) => {
    if (/^\s*(\*|\/\/|\/\*)/.test(line)) return;
    if (!PERCENTILE_WORDS.test(line) && !/\.(p50|p90|p95)Usd\b/.test(line)) return;
    const near = lines.slice(Math.max(0, index - window), index + window + 1).join(" ");
    if (!/data-population|data-percentile/.test(near) && !POPULATION.test(near)) {
      problems.push(`line ${index + 1}: ${line.trim().slice(0, 100)}`);
    }
  });
  return problems;
}
