/**
 * Derivation for #721 — the unclaimed hit rate's provenance, one figure, one state, one file, one date at a time.
 *
 * Two measurements exist and they are not interchangeable:
 *
 *  - **Wisconsin** (R69, read 2026-12-03) counts owner-level records in the state's published `HeirFinderCD.xlsx`:
 *    595,677 distinct owners in 774,221 rows, a $270.89 median and a $1,595.00 p90. Its "hit rate" is those distinct
 *    owners divided by a population of about 5.9 million — a share of residents, with an **approximate** denominator.
 *  - **Oklahoma** (R704/R789, read 2026-12-05) screens 1,000 neutral names against the state's owner-level CSV and gets
 *    638 matches (recall, 63.8%) and 16 plausible one-person matches out of 100 sampled (precision, 16.0%).
 *
 * Merging them into one "hit rate" would divide Wisconsin's owner count by Oklahoma's denominator. So every row this
 * module produces carries its own `state`, `file` and `dateRead`, the percentages are **computed from their own counts**
 * rather than stored, and `sourceProblems()` refuses a transcription whose quote does not contain the figure it claims to
 * support. The page renders rows, never percentages.
 */

const RATE_LABEL = "hit rate";

const money = (value, digits = Number.isInteger(value) ? 0 : 2) =>
  value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const count = (value) => value.toLocaleString("en-US");

/** One decimal place: the Wisconsin denominator is approximate and the Oklahoma interval is ±3 points, so a second
 * decimal would claim precision neither measurement has. */
const percent = (value) => `${(value * 100).toFixed(1)}%`;

const digitsOf = (value) => String(value).replace(/[^0-9]/g, "");

/** The quote must contain the figure, in the transcription's own formatting, or the figure is unsupported. */
function quoteSupports(quote, value) {
  if (typeof quote !== "string" || quote.length === 0) return false;
  return digitsOf(quote).includes(digitsOf(value));
}

function requireField(object, field, problems, where) {
  const value = object?.[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    problems.push(`${where}.${field} is missing — every figure must name its ${field}`);
  }
  return value;
}

/**
 * Structural checks on the committed transcription. Runs in the generator (`exit 2`) and in the guard. A missing state,
 * file or date is not a formatting nit: it is the exact defect the row exists to prevent, so it is refused before any
 * row can be derived.
 */
export function sourceProblems(source) {
  const problems = [];
  if (!source || typeof source !== "object") return ["the transcription is not an object"];
  if (source.schema !== "paystage-hit-rate-provenance-source/v1") {
    problems.push(`schema is ${JSON.stringify(source.schema)}, expected paystage-hit-rate-provenance-source/v1`);
  }
  if (source.row !== 721) problems.push(`row is ${JSON.stringify(source.row)}, expected 721`);

  const reports = Array.isArray(source.reports) ? source.reports : [];
  if (reports.length === 0) problems.push("no source reports are cited");
  for (const report of reports) {
    for (const field of ["id", "path", "date"]) requireField(report, field, problems, `reports[${report.id ?? "?"}]`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date ?? "")) problems.push(`report ${report.id} has no ISO date`);
    if (!/^(?:\/work\/ops\/docs\/research\/r\d+-|docs\/research\/r\d+-)/.test(report.path ?? "")) {
      problems.push(`report ${report.id} does not cite an r-numbered research note path`);
    }
  }
  const reportIds = new Set(reports.map((report) => report.id));

  if (source.pilot?.firstState !== "Wisconsin") {
    problems.push(`pilot.firstState is ${JSON.stringify(source.pilot?.firstState)} — the pilot's first state is Wisconsin`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source.pilot?.filedOn ?? "")) problems.push("pilot.filedOn is not an ISO date");

  const wi = source.wisconsin ?? {};
  requireField(wi, "state", problems, "wisconsin");
  requireField(wi, "file", problems, "wisconsin");
  requireField(wi, "dateRead", problems, "wisconsin");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wi.dateRead ?? "")) problems.push("wisconsin.dateRead is not an ISO date");
  if (!reportIds.has(wi.report)) problems.push(`wisconsin.report ${JSON.stringify(wi.report)} is not a cited report`);
  if (!Number.isInteger(wi.bytes) || wi.bytes <= 0) problems.push("wisconsin.bytes is not a positive integer");
  if (!(wi.counts?.propertyRows > 0) || !(wi.counts?.distinctOwners > 0)) {
    problems.push("wisconsin counts are missing — property rows and distinct owners are the numerators");
  }
  if (wi.counts?.distinctOwners > wi.counts?.propertyRows) {
    problems.push("wisconsin distinct owners exceed property rows — one owner can hold many rows, never fewer");
  }
  if (!(wi.amountsUsd?.median > 0) || !(wi.amountsUsd?.p90 > 0)) problems.push("wisconsin amounts are missing");
  if (wi.amountsUsd?.median > wi.amountsUsd?.p90) problems.push("wisconsin median exceeds p90");
  if (!(wi.population?.value > 0)) problems.push("wisconsin.population is missing — the owner share has no denominator");
  if (wi.population?.status !== "approximate") {
    problems.push("wisconsin.population is not labelled approximate — that denominator was never verified");
  }
  const quotes = wi.quotes ?? {};
  const quoted = [
    ["file", wi.file, quotes.file],
    ["bytes", wi.bytes, quotes.bytes],
    ["propertyRows", wi.counts?.propertyRows, quotes.propertyRows],
    ["distinctOwners", wi.counts?.distinctOwners, quotes.distinctOwners],
    ["rowsWithAmount", wi.counts?.rowsWithAmount, quotes.rowsWithAmount],
    ["totalAmountUsd", wi.counts?.totalAmountUsd, quotes.totalAmountUsd],
    ["median", wi.amountsUsd?.median, quotes.median],
    ["p90", wi.amountsUsd?.p90, quotes.p90],
  ];
  for (const [label, value, quote] of quoted) {
    const supported = label === "file" ? typeof quote === "string" && quote.includes(value) : quoteSupports(quote, value);
    if (!supported) {
      problems.push(`wisconsin.quotes.${label} does not contain ${value} — the transcription is not supported by its quote`);
    }
  }
  if (!quoteSupports(quotes.rate, wi.counts?.distinctOwners)) {
    problems.push("wisconsin.quotes.rate does not contain the distinct-owner count");
  }

  const second = source.secondState ?? {};
  if (!reportIds.has(second.report)) problems.push("secondState.report is not a cited report");
  if (second.ownerLevelFiles !== 1) problems.push(`secondState.ownerLevelFiles is ${JSON.stringify(second.ownerLevelFiles)}, expected 1`);
  if (!(second.portalsScanned > 0)) problems.push("secondState.portalsScanned is missing — the scan size is the basis");
  if (!quoteSupports(second.quote, second.ownerLevelFiles)) {
    problems.push("secondState.quote does not contain the owner-level file count");
  }
  if (!/measured in Wisconsin; unverified elsewhere/.test(second.sentenceQuote ?? "")) {
    problems.push("secondState.sentenceQuote does not carry the verbatim 'measured in Wisconsin; unverified elsewhere' sentence");
  }

  const ok = source.oklahoma ?? {};
  requireField(ok, "state", problems, "oklahoma");
  requireField(ok, "file", problems, "oklahoma");
  requireField(ok, "dateRead", problems, "oklahoma");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ok.dateRead ?? "")) problems.push("oklahoma.dateRead is not an ISO date");
  if (!Array.isArray(ok.reports) || !ok.reports.every((id) => reportIds.has(id))) {
    problems.push("oklahoma.reports names a report that is not cited");
  }
  requireField(ok, "artefact", problems, "oklahoma");
  return problems;
}

/**
 * Build the published rows from the transcription plus the committed Oklahoma artefact. Every rate is a division here,
 * so a percentage typed into the page cannot survive: it is not in the data.
 */
export function deriveProvenance(source, oklahomaGenerated) {
  const wi = source.wisconsin;
  const counts = wi.counts;
  const amounts = wi.amountsUsd;
  const ok = source.oklahoma;
  const okSource = oklahomaGenerated.source ?? {};
  const okCounts = oklahomaGenerated.counts ?? {};
  const okPrecision = oklahomaGenerated.precision?.counts ?? {};

  if (okSource.fileName !== ok.file) {
    throw new Error(
      `the Oklahoma artefact names ${JSON.stringify(okSource.fileName)} but the transcription names ${JSON.stringify(ok.file)} — one file, one name`,
    );
  }
  if (!Number.isInteger(okCounts.hits) || !Number.isInteger(okCounts.denominator) || okCounts.denominator <= 0) {
    throw new Error("the Oklahoma artefact has no recall counts — a rate over zero names is undefined, not 0%");
  }
  if (!Number.isInteger(okPrecision.plausible) || !Number.isInteger(okPrecision.sampled) || okPrecision.sampled <= 0) {
    throw new Error("the Oklahoma artefact has no precision counts — a rate over zero matches is undefined, not 0%");
  }

  const ownerShare = counts.distinctOwners / wi.population.value;

  const rows = [
    {
      id: "wi-hit-rate",
      figure: `${RATE_LABEL} — distinct owners as a share of residents (approximate denominator)`,
      kind: "rate",
      value: ownerShare,
      valueDisplay: percent(ownerShare),
      numerator: counts.distinctOwners,
      denominator: wi.population.value,
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      dateReadBasis: "the date R69 was measured; the file itself carries no publication date in the note",
      basis: `distinct owners ÷ Wisconsin population of about ${count(wi.population.value)}. ${wi.population.basis}`,
      sourceId: wi.report,
      quote: wi.quotes.rate,
    },
    {
      id: "wi-distinct-owners",
      figure: "distinct owners (last + first + ZIP) in the file",
      kind: "count",
      value: counts.distinctOwners,
      valueDisplay: count(counts.distinctOwners),
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      basis: "counted by last name + first name + ZIP across the file's 14 sheets, each sheet mapped by its own header row",
      sourceId: wi.report,
      quote: wi.quotes.distinctOwners,
    },
    {
      id: "wi-property-rows",
      figure: "property rows in the file",
      kind: "count",
      value: counts.propertyRows,
      valueDisplay: count(counts.propertyRows),
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      basis: "every data row in the file; one owner can hold several rows, which is why the owner count is smaller",
      sourceId: wi.report,
      quote: wi.quotes.propertyRows,
    },
    {
      id: "wi-median",
      figure: "median amount per property row",
      kind: "money",
      value: amounts.median,
      valueDisplay: money(amounts.median, 2),
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      basis: `median over the ${count(counts.rowsWithAmount)} rows carrying a parseable amount`,
      sourceId: wi.report,
      quote: wi.quotes.median,
    },
    {
      id: "wi-p90",
      figure: "p90 amount per property row",
      kind: "money",
      value: amounts.p90,
      valueDisplay: money(amounts.p90, 2),
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      basis: `p90 over the same ${count(counts.rowsWithAmount)} rows carrying a parseable amount`,
      sourceId: wi.report,
      quote: wi.quotes.p90,
    },
    {
      id: "wi-total",
      figure: "total amount held in the file",
      kind: "money",
      value: counts.totalAmountUsd,
      valueDisplay: money(counts.totalAmountUsd),
      state: wi.state,
      file: wi.file,
      dateRead: wi.dateRead,
      basis: `sum of the ${count(counts.rowsWithAmount)} rows carrying a parseable amount`,
      sourceId: wi.report,
      quote: wi.quotes.totalAmountUsd,
    },
    {
      id: "ok-recall",
      figure: "name-match recall — names that matched at least one record",
      kind: "rate",
      value: okCounts.hits / okCounts.denominator,
      valueDisplay: percent(okCounts.hits / okCounts.denominator),
      numerator: okCounts.hits,
      denominator: okCounts.denominator,
      state: ok.state,
      file: ok.file,
      dateRead: ok.dateRead,
      dateReadBasis: `the file was published ${ok.publishedDate}; the measurement was read on ${ok.dateRead}`,
      basis: `${count(okCounts.hits)} of ${count(okCounts.denominator)} neutral names matched by last name + given-name initial. A common name returns a record for someone else, so this is an upper bound on finding the screened person — not the probability that a person owns property.`,
      sourceId: "R704",
      quote: null,
    },
    {
      id: "ok-precision",
      figure: "precision — matches that plausibly belong to one person",
      kind: "rate",
      value: okPrecision.plausible / okPrecision.sampled,
      valueDisplay: percent(okPrecision.plausible / okPrecision.sampled),
      numerator: okPrecision.plausible,
      denominator: okPrecision.sampled,
      state: ok.state,
      file: ok.file,
      dateRead: ok.dateRead,
      dateReadBasis: `the file was published ${ok.publishedDate}; the measurement was read on ${ok.dateRead}`,
      basis: `${count(okPrecision.plausible)} of ${count(okPrecision.sampled)} recalled names, sampled from the matches, carry the sampled full given name plus a usable city and street address. A different denominator and a different question from recall.`,
      sourceId: "R789",
      quote: null,
    },
  ];

  return {
    schema: "paystage-hit-rate-provenance/v1",
    row: 721,
    pilot: {
      state: source.pilot.firstState,
      first: true,
      why: source.pilot.why,
    },
    unverifiedElsewhere: {
      wisconsin: `measured in Wisconsin on ${wi.dateRead}; unverified elsewhere`,
      oklahoma: "measured in Oklahoma; unverified elsewhere",
      basis: `R82 scanned all ${count(source.secondState.portalsScanned)} state portals in the NAUPA directory and found ${count(source.secondState.ownerLevelFiles)} owner-level data file: ${source.wisconsin.state}'s. A rate from one state is not a national rate, and no page here presents it as one.`,
    },
    sources: source.reports.map((report) => ({ ...report })),
    rows,
  };
}

/**
 * Compare a committed artefact with a fresh derivation **by id set and value**, not by serialised bytes.
 *
 * The byte comparison this replaces was a formatting trap: a formatter that changed indentation or reordered
 * object keys turned the guard red with "no longer re-derives", which named neither the row nor the change. The
 * row ids are the stable identity of this artefact, so they are compared first and named separately:
 *
 *   - an id a fresh derivation produces but the artefact does not is **missing** — a measurement vanished;
 *   - an id the artefact carries but a fresh derivation does not is **added** — a row no source supports.
 *
 * Dropping the byte comparison must not drop the value check, because "same id, different figure" is exactly the
 * drift the generator exists to catch. So the rows are also compared id by id, and every field outside `rows` is
 * compared as a canonical value. Canonicalisation sorts object keys and id-bearing arrays, so formatting and order
 * are ignored while a changed value, sentence or citation is still red.
 */
const canonical = (value) => {
  if (Array.isArray(value)) {
    const items = value.map(canonical);
    const idBearing = items.every(
      (item) => item !== null && typeof item === "object" && !Array.isArray(item) && typeof item.id === "string",
    );
    return idBearing ? [...items].sort((left, right) => left.id.localeCompare(right.id)) : items;
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
};

export const canonicalJson = (value) => JSON.stringify(canonical(value));

/** Return human-readable drift problems; empty means the committed artefact matches a fresh derivation. */
export function artefactDriftProblems(committed, derived) {
  const problems = [];
  const rowsOf = (value, label) => {
    const rows = Array.isArray(value?.rows) ? value.rows : [];
    if (rows.length === 0) problems.push(`${label} has no rows — the page would have nothing to render`);
    return rows;
  };

  const indexRows = (rows, label) => {
    const byId = new Map();
    for (const row of rows) {
      if (typeof row?.id !== "string" || row.id.trim() === "") {
        problems.push(`${label} has a row without an id`);
        continue;
      }
      if (byId.has(row.id)) problems.push(`${label} repeats row id ${row.id}`);
      byId.set(row.id, row);
    }
    return byId;
  };

  const committedRows = indexRows(rowsOf(committed, "the committed artefact"), "the committed artefact");
  const derivedRows = indexRows(rowsOf(derived, "a fresh derivation"), "a fresh derivation");

  const missing = [...derivedRows.keys()].filter((id) => !committedRows.has(id));
  const added = [...committedRows.keys()].filter((id) => !derivedRows.has(id));
  if (missing.length > 0) {
    problems.push(
      `the committed artefact is missing ${missing.length} id(s) a fresh derivation contains: ${missing.join(", ")} — a dropped id is a measurement that vanished, not a formatting change`,
    );
  }
  if (added.length > 0) {
    problems.push(
      `the committed artefact has ${added.length} id(s) a fresh derivation does not produce: ${added.join(", ")} — an added id is a figure no source supports`,
    );
  }

  for (const id of [...derivedRows.keys()].sort()) {
    if (!committedRows.has(id)) continue;
    if (canonicalJson(committedRows.get(id)) !== canonicalJson(derivedRows.get(id))) {
      problems.push(`${id}: the committed row differs from a fresh derivation in value — same id, changed figure or provenance`);
    }
  }

  // Every field outside `rows` (schema, pilot, sentences, sources) must still match in value; key order is ignored.
  const { rows: _committedRows, ...committedRest } = committed ?? {};
  const { rows: _derivedRows, ...derivedRest } = derived ?? {};
  if (canonicalJson(committedRest) !== canonicalJson(derivedRest)) {
    problems.push("the artefact differs from a fresh derivation in value outside `rows` — a sentence, citation or schema changed");
  }

  return problems;
}

/**
 * The pages that quote the unclaimed hit rate, and whether each names Wisconsin as its single population (#1867).
 *
 * The open-data-portal route produced one state-level file (Texas 2021, non-tabular, row API 403) and no API, and the
 * Socrata federation search for unclaimed property returns five datasets, four of them municipal/demo. None of them is
 * a second comparable observation, so a page that quotes the unclaimed hit rate has exactly one population it may
 * name: Wisconsin. A page that prints a measured rate, an owner count or the price band's hit-rate input must carry the
 * dated Wisconsin sentence, and any "measured in <state>" on it must be Wisconsin or the labelled Oklahoma sentence.
 *
 * A page quotes the rate when it reads the provenance module, prints one of the measured rate values, prints an owner
 * count, or prints one of the money figures (the median, the p90, the total) the rate is sold beside. Generic talk about
 * a different hit rate (payee address matching on `/state-of-x402`) is not this rate.
 *
 * The open-data route is the second half of the rule: R851 found one state-level listing (Texas, a 2021 non-tabular file
 * whose row API answers 403) and four municipal/demo datasets in the Socrata federation search, so a page that mentions
 * an open-data/Socrata route must say the Texas file is unmeasured rather than imply that route yields the rows.
 *
 * `pages` is `[{ path, text }]`. Returns human-readable problems; empty means every quoting page names Wisconsin.
 */
export function hitRatePageProblems(
  pages,
  { wisconsin, oklahoma, measuredValues = [], ownerCounts = [], moneyValues = [] } = {},
) {
  const problems = [];
  const quotesRate = (text) =>
    /@\/lib\/(?:hit-rate-provenance|unclaimed-hit-rate)/.test(text) ||
    measuredValues.some((value) => text.includes(value)) ||
    ownerCounts.some((count) => text.includes(count)) ||
    moneyValues.some((value) => text.includes(value));

  /** An open-data portal, the federation search, or a state's Socrata host. */
  const OPEN_DATA_ROUTE = /open[- ]data|socrata|data\.[a-z]{2}\.gov/i;
  /** The qualification R851 supports: Texas's listing is a file, so it is not a measurement of the rows. */
  const TEXAS_UNMEASURED = /(?:unmeasured|not measured|no measurement|non-tabular)/i;
  /** The same qualification declared as a shared constant and rendered by the two quoting pages. */
  const namesTexasUnmeasured = (text) =>
    /\bOPEN_DATA_ROUTE_UNMEASURED\b/.test(text) ||
    (TEXAS_UNMEASURED.test(text) && /Texas[^.\n]{0,160}2021|2021[^.\n]{0,160}Texas/i.test(text));

  for (const { path, text } of pages) {
    if (!quotesRate(text)) continue;
    /* The literal sentence, or the exported constant that carries it (`\b` keeps `OKLAHOMA_UNVERIFIED_ELSEWHERE` from
       counting). The generated sentence itself is checked above, so referencing the constant is naming Wisconsin. */
    const namesWisconsin = typeof wisconsin === "string" && (text.includes(wisconsin) || /\bUNVERIFIED_ELSEWHERE\b/.test(text));
    if (!namesWisconsin) {
      problems.push(`${path}: quotes the unclaimed hit rate without naming Wisconsin as its population${typeof wisconsin === "string" ? ` ("${wisconsin}")` : ""}`);
    }
    /* "measured in X" is the phrase that names a population. Only Wisconsin and the labelled Oklahoma sentence may appear. */
    for (const match of text.matchAll(/measured in ([A-Z][a-z]+)/g)) {
      const state = match[1];
      if (state === "Wisconsin") continue;
      if (state === "Oklahoma" && oklahoma && text.includes(oklahoma)) continue;
      problems.push(`${path}: says "measured in ${state}", which presents a second population as the rate's source`);
    }
    /* A page quoting the rate must also name the Texas 2021 file as unmeasured: R851 found the open-data route gives
       one 2021 non-tabular file (row API 403) and four municipal/demo datasets, not a second observation. */
    if (!namesTexasUnmeasured(text)) {
      problems.push(
        `${path}: quotes the unclaimed hit rate without naming the Texas 2021 file as unmeasured — the open-data route gives one non-tabular 2021 file, not a second population`,
      );
    }
  }
  return problems;
}
