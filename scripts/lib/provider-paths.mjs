/**
 * The provider record's path list, read from its own page URL (#778 / R127).
 *
 * The observatory list publishes `endpoints: 4` and a `cheapestUsd`, which is everything a count can
 * say and nothing a buyer can call. Every provider row already carries a `page` URL
 * (`https://logicnodes.io/observatory/p/<host>`), and that page lists the paid endpoints themselves —
 * method, absolute URL and the page's dollar price (R127: 30 of 30 pages listed 3–103 paths).
 *
 * This module turns the page bytes into the record the price index needed:
 *
 *   - the **path list** from the page, with the old `endpointCount` kept beside it as a cross-check;
 *   - the **402 price at a listed path**, re-derived from the challenge rather than trusted from the
 *     page or from the observatory's count;
 *   - **liveness from the path answering**, never from the host root answering 200. A 404 splits into
 *     `stale-path` (root answers) and `dead-host` (root 404s or nothing answers), the same three states
 *     `page-path-liveness.mjs` uses.
 *
 * The network lives in `scripts/capture-provider-paths.mjs`; this module is pure and offline so the
 * guard and its tests can re-derive every number from committed bytes.
 */

/** Micro-USD per USD (the observatory quotes `priceMicroUsd`; USDC carries six decimals). */
export const MICRO_USD_PER_USD = 1_000_000;

/** The exact three states. A path that answered is live; the root is only consulted to split a 404. */
export const PATH_STATES = ["live", "stale-path", "dead-host"];

const integerStatus = (value) => (Number.isInteger(value) ? value : null);

/** HTML entities that appear in a page href (`&amp;` is the only one seen; decode the common set). */
function decodeEntities(text) {
  return String(text)
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const textOf = (html) => decodeEntities(String(html ?? "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/** `$0.05` → 0.05; `$1,234.50` → 1234.5; anything else → null. Never a guessed zero. */
export function pagePriceOf(text) {
  const match = /\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)/.exec(String(text ?? ""));
  if (!match) return null;
  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

/**
 * Parse the `Paid endpoints` table out of an observatory page.
 *
 * Returns `{ found, paths }` where each path is `{ method, url, path, pagePriceUsd, pagePriceText,
 * networks }`. A page with the heading but no rows is `found: true` with an empty list — that is a
 * page-level fault, not a reason to invent a path. Only absolute `https:` URLs are kept; a relative
 * link is not a callable resource.
 */
export function parseEndpointPage(html) {
  const section = /<h2[^>]*>\s*Paid endpoints\s*<\/h2>([\s\S]*?)(?=<h2[\s>]|<\/main>|$)/i.exec(String(html ?? ""));
  if (!section) return { found: false, paths: [] };
  const rows = [...section[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1]);
  const paths = [];
  const seen = new Set();
  for (const row of rows) {
    if (/<th[\s>]/i.test(row)) continue;
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => match[1]);
    if (cells.length < 3) continue;
    const hrefMatch = /href="([^"]+)"/i.exec(row);
    if (!hrefMatch) continue;
    const url = decodeEntities(hrefMatch[1]);
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (parsed.protocol !== "https:") continue;
    const method = (textOf(cells[0]).toUpperCase() || "GET").split(" ")[0];
    if (!/^[A-Z]+$/.test(method)) continue;
    const pagePriceText = textOf(cells[2]).match(/\$[0-9][0-9,]*(?:\.[0-9]+)?/)?.[0] ?? null;
    const key = `${method} ${url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    paths.push({
      method,
      url: parsed.toString(),
      path: parsed.pathname,
      pagePriceUsd: pagePriceOf(pagePriceText),
      pagePriceText,
      networks: cells[3] ? textOf(cells[3]) : null,
    });
  }
  return { found: true, paths };
}

/** Classify a path probe. `pathStatus` is the listed path's status; `rootStatus` is read only on a 404. */
export function classifyPathProbe(probe) {
  if (!probe || typeof probe !== "object") throw new Error("provider-paths: a path has no probe");
  const pathStatus = integerStatus(probe.pathStatus);
  const rootStatus = integerStatus(probe.rootStatus);
  if (pathStatus === 404) {
    if (rootStatus !== null && rootStatus !== 404) return "stale-path";
    return "dead-host";
  }
  /** Any response other than 404 — 402 is the expected one — is the path answering. */
  if (pathStatus !== null) return "live";
  return "dead-host";
}

/** A challenge's amounts, in micro-USD, from a parsed body. */
export function amountsFromChallenge(body) {
  if (!body || typeof body !== "object") return [];
  const accepts = Array.isArray(body.accepts) ? body.accepts : [];
  const amounts = accepts
    .map((accept) => Number(accept?.amount ?? accept?.maxAmountRequired ?? NaN))
    .filter((value) => Number.isInteger(value) && value >= 0);
  if (amounts.length === 0 && Number.isInteger(Number(body.maxAmountRequired))) amounts.push(Number(body.maxAmountRequired));
  return amounts;
}

/** The challenge's smallest quoted amount, or null when the body carries none. */
export function observedMicroUsd(challenge) {
  const amounts = Array.isArray(challenge?.amountsMicroUsd) ? challenge.amountsMicroUsd : [];
  return amounts.length ? Math.min(...amounts) : null;
}

/**
 * Micro-USD → the dollar string a reader sees, from a challenge amount only (#783).
 *
 * `$0.005` never becomes `$0.00`, and no rounding may turn one price into another: the smallest unit
 * is one micro-dollar, and trailing zeros are trimmed without losing a significant digit. Returns
 * null when there is no integer amount — a missing challenge is "not known", never "$0".
 */
export function formatMicroUsd(micro) {
  if (!Number.isInteger(micro) || micro < 0) return null;
  return `$${(micro / MICRO_USD_PER_USD).toFixed(6).replace(/0+$/, "").replace(/\.$/, "")}`;
}

/**
 * The host-level challenge state (#783): a host is **priced** only when a listed path returned a 402
 * whose amount we could read. A host whose probes all answered something else is **unreadable** — a
 * finding named with its statuses, never a zero silently averaged into the market.
 */
export function deriveChallengeState(rows) {
  const probed = rows.filter((row) => row.probe && row.state !== "unprobed");
  const priced = rows.filter((row) => Number.isInteger(row.observedMicroUsd));
  if (rows.length === 0) {
    return { challengeState: "no-listed-path", challengeNote: "the provider page listed no path, so there was nothing to call" };
  }
  if (probed.length === 0) {
    return { challengeState: "unprobed", challengeNote: "no listed path was called, so no 402 was read" };
  }
  if (priced.length > 0) return { challengeState: "priced", challengeNote: null };
  const statuses = probed.map((row) => (Number.isInteger(row.probe?.pathStatus) ? `HTTP ${row.probe.pathStatus}` : "no response"));
  return {
    challengeState: "unreadable",
    challengeNote: `no readable 402 challenge at ${probed.length} probed path${probed.length === 1 ? "" : "s"} (${statuses.join(", ")})`,
  };
}

/**
 * Compare the 402 at a listed path with the price the record already carried.
 *
 * `storedPriceMicroUsd` is the observatory's cheapest quote. The verdict is deliberately narrow:
 * `matched` only when an accept at this path quotes that exact amount; `mismatch` when a 402 answers
 * with another amount; `no-challenge`/`error` when there was nothing to compare.
 */
export function challengeVerdict(challenge, storedPriceMicroUsd) {
  if (!challenge || !Number.isInteger(challenge.status)) return { verdict: "error", observedMicroUsd: null };
  if (challenge.status !== 402) return { verdict: "no-challenge", observedMicroUsd: null };
  const observed = observedMicroUsd(challenge);
  if (!Number.isInteger(observed)) return { verdict: "no-amount", observedMicroUsd: null };
  return { verdict: observed === storedPriceMicroUsd ? "matched" : "mismatch", observedMicroUsd: observed };
}

/**
 * Derive the published record from a captured sample.
 *
 * Every provider keeps its full path list **and a path a reader can call**, read from its own page URL
 * on the capture date. Every probed path keeps its status, its state and its challenge. The population
 * counts add up, and a provider row's answer is `answered` only when one of its listed paths answered
 * — a root status is never enough, and a record with no read date is `unchecked`.
 */
export function deriveProviderPaths(sample) {
  if (!sample || !Array.isArray(sample.providers)) throw new Error("provider-paths: the sample has no providers");
  const providers = sample.providers.map((provider) => {
    const paths = Array.isArray(provider.paths) ? provider.paths : [];
    const storedPriceMicroUsd = Number.isInteger(provider.stored?.cheapestUsdMicroUsd)
      ? provider.stored.cheapestUsdMicroUsd
      : null;
    const rows = paths.map((path) => {
      const state = path.probe ? classifyPathProbe(path.probe) : "unprobed";
      /**
       * Per path, the page's dollar figure and the challenge's units are the two sources that can be
       * compared: R128 found they agree when both are read correctly. A path with no page price has no
       * page-side comparator, and says so rather than inheriting the provider's cheapest.
       */
      const pageComparatorMicroUsd =
        typeof path.pagePriceUsd === "number" && Number.isFinite(path.pagePriceUsd)
          ? Math.round(path.pagePriceUsd * MICRO_USD_PER_USD)
          : null;
      const compared = path.challenge ? challengeVerdict(path.challenge, pageComparatorMicroUsd) : null;
      const pageVerdict = compared ? (pageComparatorMicroUsd === null ? "no-page-price" : compared.verdict) : "unprobed";
      const challengePriceMicroUsd = compared?.observedMicroUsd ?? null;
      const challengePriceText = formatMicroUsd(challengePriceMicroUsd);
      const disagreement = pageVerdict === "mismatch";
      return {
        ...path,
        state,
        observedMicroUsd: challengePriceMicroUsd,
        /** #783: the figure the page renders. It is the challenge's amount, or null — never the page's. */
        challengePriceMicroUsd,
        challengePriceUsd: challengePriceMicroUsd === null ? null : challengePriceMicroUsd / MICRO_USD_PER_USD,
        challengePriceText,
        challengeSource: path.challenge?.source ?? null,
        /** The same fetch that returned the 402, so the price and its date cannot drift apart. */
        challengeReadOn: path.probe?.readOn ?? null,
        pageVerdict,
        /** The page figure is an aid; `disagreement` is what a reader must see beside it. */
        disagreement,
        disagreementText: disagreement ? `page says ${path.pagePriceText ?? "no price"}, 402 says ${challengePriceText}` : null,
        /** The amount the record already carried, kept beside the challenge so the two are readable together. */
        storedCheapestUsdMicroUsd: storedPriceMicroUsd,
      };
    });
    const counts = {
      listed: rows.length,
      probed: rows.filter((row) => row.state !== "unprobed").length,
      answered: rows.filter((row) => row.state === "live").length,
      stalePath: rows.filter((row) => row.state === "stale-path").length,
      deadHost: rows.filter((row) => row.state === "dead-host").length,
      unprobed: rows.filter((row) => row.state === "unprobed").length,
      priced: rows.filter((row) => row.challengePriceMicroUsd !== null).length,
      disagreements: rows.filter((row) => row.disagreement).length,
    };
    /** Every observed amount from a real 402 at one of this provider's listed paths. */
    const observed = rows.filter((row) => row.observedMicroUsd !== null).map((row) => row.observedMicroUsd);
    const storedCheapestObservedMicroUsd = observed.length ? Math.min(...observed) : null;
    const storedCheapestVerdict =
      observed.length === 0
        ? "no-challenge"
        : storedCheapestObservedMicroUsd === storedPriceMicroUsd
          ? "matched"
          : "mismatch";
    const pageVerdicts = {
      matched: rows.filter((row) => row.pageVerdict === "matched").length,
      mismatched: rows.filter((row) => row.pageVerdict === "mismatch").length,
      noPagePrice: rows.filter((row) => row.pageVerdict === "no-page-price").length,
      noChallenge: rows.filter((row) => row.pageVerdict === "no-challenge" || row.pageVerdict === "no-amount").length,
      unprobed: rows.filter((row) => row.pageVerdict === "unprobed").length,
    };
    const { challengeState, challengeNote } = deriveChallengeState(rows);
    /**
     * #777: the record must carry a resource path read from the page URL, with the read date. The first
     * listed path is that path; the date is the page fetch's own date when the capture recorded one,
     * otherwise the capture's date. A missing date means `unchecked`, never `answered`.
     */
    const pageReadOn =
      typeof provider.pageReadOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(provider.pageReadOn)
        ? provider.pageReadOn
        : typeof sample.sampledOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sample.sampledOn)
          ? sample.sampledOn
          : null;
    const answeredRows = rows.filter((row) => row.state === "live");
    const answerState = pageReadOn === null ? "unchecked" : rows.length === 0 ? "unchecked" : answeredRows.length > 0 ? "answered" : "not-answered";
    const answeredOn =
      answerState === "answered" ? answeredRows.map((row) => row.probe?.readOn).filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date))).sort().pop() ?? pageReadOn : null;
    const firstPath = rows[0] ?? null;
    return {
      host: provider.host,
      name: provider.name ?? null,
      page: provider.page ?? null,
      /** The resource path this record carries, read from the page URL above. */
      path: firstPath?.path ?? null,
      pathUrl: firstPath?.url ?? null,
      /** When the page URL was read for the path list. */
      pathReadOn: pageReadOn,
      /** What the recorded probe measured, never a bare `live` verdict (#777). */
      answerState,
      answeredOn,
      pageStatus: integerStatus(provider.pageStatus),
      pageError: provider.pageError ?? null,
      endpointCount: Number.isInteger(provider.stored?.endpointCount) ? provider.stored.endpointCount : null,
      pathCount: rows.length,
      countAgreesWithList:
        Number.isInteger(provider.stored?.endpointCount) && provider.stored.endpointCount === rows.length,
      storedCheapestUsdMicroUsd: storedPriceMicroUsd,
      storedCheapestUsd: storedPriceMicroUsd === null ? null : storedPriceMicroUsd / MICRO_USD_PER_USD,
      storedCheapestObservedMicroUsd,
      storedCheapestObservedUsd:
        storedCheapestObservedMicroUsd === null ? null : storedCheapestObservedMicroUsd / MICRO_USD_PER_USD,
      storedCheapestVerdict,
      /** #783: whether this host's price came from a readable 402, or why it did not. */
      challengeState,
      challengeNote,
      pricedPathCount: counts.priced,
      disagreementCount: counts.disagreements,
      paths: rows,
      counts,
      pageVerdicts,
    };
  });

  const sum = (key) => providers.reduce((total, provider) => total + provider.counts[key], 0);
  const sumPage = (key) => providers.reduce((total, provider) => total + provider.pageVerdicts[key], 0);
  const sumStored = (verdict) => providers.filter((provider) => provider.storedCheapestVerdict === verdict).length;
  return {
    schema: "paystage-provider-paths/v2",
    sampledOn: sample.sampledOn ?? null,
    source: sample.source ?? null,
    population: {
      providersSampled: providers.length,
      pagesResolved: providers.filter((provider) => provider.pageStatus === 200).length,
      pagesWithPaths: providers.filter((provider) => provider.pathCount > 0).length,
      pathsRead: sum("listed"),
      pathsProbed: sum("probed"),
      pathAnswered: sum("answered"),
      pathStale: sum("stalePath"),
      pathDead: sum("deadHost"),
      pathUnprobed: sum("unprobed"),
      /** #783: the priced population, from the 402 challenge and from nowhere else. */
      pricedPaths: sum("priced"),
      providersWithChallenge: providers.filter((provider) => provider.challengeState === "priced").length,
      providersWithoutReadableChallenge: providers.filter((provider) => provider.challengeState === "unreadable").length,
      pageAidDisagreements: sum("disagreements"),
      challengeFromBody: providers.reduce(
        (total, provider) => total + provider.paths.filter((path) => path.challengePriceMicroUsd !== null && path.challengeSource === "body").length,
        0,
      ),
      challengeFromHeader: providers.reduce(
        (total, provider) =>
          total + provider.paths.filter((path) => path.challengePriceMicroUsd !== null && path.challengeSource === "payment-required-header").length,
        0,
      ),
      providersWithCountAgreeing: providers.filter((provider) => provider.countAgreesWithList).length,
      challenges402: sumPage("matched") + sumPage("mismatched"),
      matchedPage: sumPage("matched"),
      mismatchedPage: sumPage("mismatched"),
      noPagePrice: sumPage("noPagePrice"),
      noChallenge: sumPage("noChallenge"),
      storedCheapestMatched: sumStored("matched"),
      storedCheapestMismatched: sumStored("mismatch"),
      storedCheapestNoChallenge: sumStored("no-challenge"),
    },
    providers,
  };
}

/**
 * The guard's pure half: every reason the record would be unsupportable. Kept exported so a fixture
 * can prove each refusal without another party's host.
 */
export function auditProviderPaths(record) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the record is not an object"];
  if (record.schema !== "paystage-provider-paths/v2") problems.push(`schema is "${record.schema}", expected paystage-provider-paths/v2`);
  const providers = Array.isArray(record.providers) ? record.providers : [];
  if (providers.length === 0) problems.push("the record has no providers");
  if (typeof record.sampledOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.sampledOn)) problems.push("the record has no sampledOn date");
  if (!record.source || record.source.name !== "x402 Observatory") problems.push("the source is not the x402 Observatory");
  if (typeof record.source?.pageUrl !== "string" || !/logicnodes\.io\/observatory\/p\//.test(record.source.pageUrl)) {
    problems.push("the source does not name the page URL the path lists were read from");
  }

  const hosts = new Set();
  const expected = {
    pagesResolved: 0,
    pagesWithPaths: 0,
    pathsRead: 0,
    pathsProbed: 0,
    pathAnswered: 0,
    pathStale: 0,
    pathDead: 0,
    pathUnprobed: 0,
    pricedPaths: 0,
    providersWithChallenge: 0,
    providersWithoutReadableChallenge: 0,
    pageAidDisagreements: 0,
    challengeFromBody: 0,
    challengeFromHeader: 0,
    providersWithCountAgreeing: 0,
    challenges402: 0,
    matchedPage: 0,
    mismatchedPage: 0,
    noPagePrice: 0,
    noChallenge: 0,
    storedCheapestMatched: 0,
    storedCheapestMismatched: 0,
    storedCheapestNoChallenge: 0,
  };
  for (const provider of providers) {
    const where = provider.host ?? "no host";
    if (typeof provider.host !== "string" || provider.host.trim() === "") problems.push("a provider has no host");
    if (hosts.has(provider.host)) problems.push(`${where}: duplicate host`);
    hosts.add(provider.host);
    if (typeof provider.page !== "string" || !/^https:\/\/logicnodes\.io\/observatory\/p\//.test(provider.page)) {
      problems.push(`${where}: no observatory page URL`);
    }
    /** #777: a resource path read from that page URL, with the date it was read. */
    if (typeof provider.pathReadOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(provider.pathReadOn)) {
      problems.push(`${where}: no date for the page URL read`);
    }
    if (provider.paths?.length > 0) {
      if (typeof provider.path !== "string" || provider.path === "") problems.push(`${where}: no resource path carried from the page URL`);
      if (typeof provider.pathUrl !== "string" || !/^https:\/\//.test(provider.pathUrl)) problems.push(`${where}: no resource URL carried from the page URL`);
      const expectedAnswer = provider.paths.some((path) => path.state === "live") ? "answered" : "not-answered";
      if (provider.answerState !== expectedAnswer) problems.push(`${where}: answerState is "${provider.answerState}", the probes derive "${expectedAnswer}"`);
      if (expectedAnswer === "answered" && !/^\d{4}-\d{2}-\d{2}$/.test(String(provider.answeredOn))) {
        problems.push(`${where}: an answered record has no answeredOn date`);
      }
    } else {
      /** A page that failed is a named fetch failure, never a silent empty list and never a path. */
      if (!provider.pageError) problems.push(`${where}: no listed path and no recorded page failure`);
      if (provider.answerState !== "unchecked") problems.push(`${where}: a record with no listed path is "${provider.answerState}", not unchecked`);
    }
    if (provider.pageStatus === 200) expected.pagesResolved += 1;
    /** A page that did not answer, or answered with no table, is recorded as a failure — not invented paths. */
    if (!Array.isArray(provider.paths) || provider.paths.length === 0) {
      if (provider.storedCheapestVerdict !== "no-challenge") {
        problems.push(`${where}: a provider with no listed path cannot claim "${provider.storedCheapestVerdict}"`);
      }
      const emptyState = deriveChallengeState([]);
      if (provider.challengeState !== emptyState.challengeState) {
        problems.push(`${where}: challengeState is "${provider.challengeState}", a provider with no listed path derives "${emptyState.challengeState}"`);
      }
      expected.storedCheapestNoChallenge += 1;
      continue;
    }
    expected.pagesWithPaths += 1;
    if (provider.pathCount !== provider.paths.length) problems.push(`${where}: pathCount does not equal the paths array`);
    /** The count is kept beside the list, not replaced by it: a reader can compare the two. */
    if (!Number.isInteger(provider.endpointCount)) problems.push(`${where}: the old endpoints count is not kept beside the path list`);
    expected.pathsRead += provider.paths.length;
    for (const path of provider.paths) {
      if (typeof path.url !== "string" || !/^https:\/\//.test(path.url)) problems.push(`${where}: a path is not an https URL`);
      let host = null;
      try {
        host = new URL(path.url).host.toLowerCase();
      } catch {
        problems.push(`${where}: a path URL does not parse`);
      }
      if (host !== null && host !== String(provider.host).toLowerCase()) problems.push(`${where}: path ${path.url} belongs to ${host}`);
      if (typeof path.path !== "string" || path.path === "") problems.push(`${where}: a path has no pathname`);
      if (typeof path.method !== "string" || !/^[A-Z]+$/.test(path.method)) problems.push(`${where}: a path has no HTTP method`);
      if (!path.probe) {
        expected.pathUnprobed += 1;
        if (path.state !== "unprobed") problems.push(`${where}: an unprobed path is labelled "${path.state}"`);
        continue;
      }
      expected.pathsProbed += 1;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(path.probe.readOn))) problems.push(`${where}: a probe has no read date`);
      const state = classifyPathProbe(path.probe);
      if (path.state !== state) problems.push(`${where}: state is "${path.state}", the probe derives "${state}"`);
      if (state === "live") expected.pathAnswered += 1;
      if (state === "stale-path") expected.pathStale += 1;
      if (state === "dead-host") expected.pathDead += 1;
      if (state === "live" && (!Number.isInteger(path.probe.pathStatus) || path.probe.pathStatus === 404)) {
        problems.push(`${where}: a live path has no answering status`);
      }
      if (path.challenge) {
        const comparator =
          typeof path.pagePriceUsd === "number" && Number.isFinite(path.pagePriceUsd)
            ? Math.round(path.pagePriceUsd * MICRO_USD_PER_USD)
            : null;
        const compared = challengeVerdict(path.challenge, comparator);
        const pageVerdict = comparator === null ? "no-page-price" : compared.verdict;
        if (path.pageVerdict !== pageVerdict) problems.push(`${where}: pageVerdict is "${path.pageVerdict}", the page price derives "${pageVerdict}"`);
        if (path.observedMicroUsd !== compared.observedMicroUsd) problems.push(`${where}: observed amount does not re-derive`);
        /** #783: the rendered figure is the challenge amount, its date is the same fetch, and a mismatch stays a mismatch. */
        if (path.challengePriceMicroUsd !== compared.observedMicroUsd) problems.push(`${where}: challengePriceMicroUsd does not re-derive from the 402`);
        if (path.challengePriceText !== formatMicroUsd(compared.observedMicroUsd)) problems.push(`${where}: challengePriceText is "${path.challengePriceText}", the 402 derives "${formatMicroUsd(compared.observedMicroUsd)}"`);
        if (path.challengeReadOn !== path.probe.readOn) problems.push(`${where}: challengeReadOn is not the probe's read date`);
        if (path.disagreement !== (pageVerdict === "mismatch")) problems.push(`${where}: disagreement is "${path.disagreement}", the page verdict derives "${pageVerdict === "mismatch"}"`);
        if (Number.isInteger(compared.observedMicroUsd) && path.challengeSource === "body") expected.challengeFromBody += 1;
        if (Number.isInteger(compared.observedMicroUsd) && path.challengeSource === "payment-required-header") expected.challengeFromHeader += 1;
        if (pageVerdict === "matched") expected.matchedPage += 1;
        if (pageVerdict === "mismatch") {
          expected.mismatchedPage += 1;
          expected.pageAidDisagreements += 1;
          if (!path.disagreementText || !/402 says/.test(path.disagreementText)) problems.push(`${where}: a disagreement has no sentence naming the 402`);
        }
        if (pageVerdict === "no-page-price") expected.noPagePrice += 1;
        if (pageVerdict === "no-challenge" || pageVerdict === "no-amount") expected.noChallenge += 1;
      } else {
        if (path.challengePriceMicroUsd !== null || path.challengePriceText !== null) problems.push(`${where}: a path with no challenge carries a challenge price`);
        if (path.disagreement === true) problems.push(`${where}: a path with no challenge claims a disagreement`);
      }
      if (Number.isInteger(path.challengePriceMicroUsd)) expected.pricedPaths += 1;
    }
    const probedCounts = provider.paths.filter((path) => path.probe).length;
    const liveCounts = provider.paths.filter((path) => path.state === "live").length;
    if (provider.counts?.listed !== provider.paths.length) problems.push(`${where}: counts.listed does not equal the paths array`);
    if (provider.counts?.probed !== probedCounts) problems.push(`${where}: counts.probed does not equal the probed paths`);
    if (provider.counts?.answered !== liveCounts) problems.push(`${where}: counts.answered does not equal the answering paths`);
    const answerDerived = provider.paths.length === 0 ? "unchecked" : liveCounts > 0 ? "answered" : "not-answered";
    if (provider.answerState !== answerDerived) problems.push(`${where}: answerState is ${provider.answerState}, but ${liveCounts} listed path(s) answered`);
    /** #783: a host's price comes from a readable 402, and one that has none says why. */
    const derivedChallenge = deriveChallengeState(provider.paths);
    if (provider.challengeState !== derivedChallenge.challengeState) {
      problems.push(`${where}: challengeState is "${provider.challengeState}", the paths derive "${derivedChallenge.challengeState}"`);
    }
    if (provider.challengeNote !== derivedChallenge.challengeNote) problems.push(`${where}: the challenge note does not re-derive`);
    if (provider.challengeState === "unreadable" && !provider.challengeNote) problems.push(`${where}: an unreadable challenge is not explained`);
    if (provider.pricedPathCount !== provider.paths.filter((path) => Number.isInteger(path.challengePriceMicroUsd)).length) {
      problems.push(`${where}: pricedPathCount does not re-derive`);
    }
    if (provider.disagreementCount !== provider.paths.filter((path) => path.disagreement).length) {
      problems.push(`${where}: disagreementCount does not re-derive`);
    }
    if (provider.challengeState === "priced") expected.providersWithChallenge += 1;
    if (provider.challengeState === "unreadable") expected.providersWithoutReadableChallenge += 1;

    const observed = provider.paths.filter((path) => path.observedMicroUsd !== null).map((path) => path.observedMicroUsd);
    const storedObserved = observed.length ? Math.min(...observed) : null;
    const storedVerdict =
      observed.length === 0 ? "no-challenge" : storedObserved === provider.storedCheapestUsdMicroUsd ? "matched" : "mismatch";
    if (provider.storedCheapestObservedMicroUsd !== storedObserved) problems.push(`${where}: storedCheapestObservedMicroUsd does not re-derive`);
    if (provider.storedCheapestVerdict !== storedVerdict) problems.push(`${where}: storedCheapestVerdict is "${provider.storedCheapestVerdict}", derives "${storedVerdict}"`);
    if (storedVerdict === "matched") expected.storedCheapestMatched += 1;
    if (storedVerdict === "mismatch") expected.storedCheapestMismatched += 1;
    if (storedVerdict === "no-challenge") expected.storedCheapestNoChallenge += 1;
    if (provider.countAgreesWithList === true) expected.providersWithCountAgreeing += 1;
  }
  expected.challenges402 = expected.matchedPage + expected.mismatchedPage;
  expected.providersSampled = providers.length;
  for (const [key, value] of Object.entries(expected)) {
    if (record.population?.[key] !== value) problems.push(`population.${key} is ${record.population?.[key]}, the rows derive ${value}`);
  }
  return problems;
}
