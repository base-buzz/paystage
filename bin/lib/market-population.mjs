/**
 * #1136 — the three market denominators and the share rule.
 *
 * R338 measured the 2026-12-06 host sweep: 5,113 hosts probed, 4,250 answered 402, 4,122 had a
 * decoded payTo and 4,120 a real (non-zero) payee. 863 probed hosts never returned a 402 and all
 * have a null payTo; 128 answered 402 with a null payTo; two rows carry the zero address
 * (`api.cleave.fi`, `witan.markets`) and are excluded from `realPayee`.
 *
 * Three numbers, three questions:
 *  - `probed` (5,113) is every host we sent a request to — never a seller count;
 *  - `answered402` (4,250) is the x402 seller population by this evidence;
 *  - `realPayee` (4,120) is the payable-seller population, excluding the two zero addresses.
 *
 * Every published market share names its denominator kind (probed / answered402 / realPayee),
 * the denominator value from `docs/state/market-population.json`, and the cell's window. A share
 * of sellers over the 5,113 probe denominator fails; a 4,120-denominator share passes.
 *
 * Pure: no network, no clock, no React. The generator/check own the artifact and console mirror;
 * `--surface` runs the share guard on one file.
 */

export const MARKET_POPULATION_SCHEMA = "market-population/v1";
export const MARKET_POPULATION_ARTIFACT = "docs/state/market-population.json";
export const MARKET_POPULATION_CONSOLE_MIRROR = "apps/console/src/lib/market-population.generated.json";
export const MARKET_POPULATION_SWEEP = "docs/state/host-sweep-2026-12-06.json";
export const MARKET_POPULATION_FIXTURE = "scripts/fixtures/market-population/shares.json";
export const MARKET_POPULATION_ROW = 1136;

export const DENOMINATOR_KINDS = ["probed", "answered402", "realPayee"];
export const DENOMINATOR_LABELS = {
  probed: "probed hosts",
  answered402: "answered 402",
  realPayee: "real payees",
};
export const DENOMINATOR_TEXT_RE = {
  probed: /\bprobed\b/i,
  answered402: /\banswered\s*402\b/i,
  realPayee: /\breal\s*payees?\b/i,
};

const ZERO_ADDRESS_RE = /^0x0{40}$/i;
const ZERO_ADDRESSES = new Set(["0x0000000000000000000000000000000000000000"]);

const fmt = (n) => Number(n).toLocaleString("en-US");

function hasPayee(row) {
  return typeof row?.payTo === "string" && row.payTo.trim() !== "";
}

function isZeroAddress(value) {
  return typeof value === "string" && ZERO_ADDRESS_RE.test(value.trim());
}

function dateFromPath(path) {
  const m = /host-sweep-(\d{4}-\d{2}-\d{2})\.json$/.exec(String(path ?? ""));
  return m ? m[1] : null;
}

/** Derive the population artifact from a sweep snapshot (the sweep index rows). */
export function deriveMarketPopulation(sweep, { sweepPath = MARKET_POPULATION_SWEEP } = {}) {
  if (!sweep || typeof sweep !== "object") throw new Error("sweep is not an object");
  if (!Array.isArray(sweep.rows) || sweep.rows.length === 0) throw new Error("sweep.rows is empty or not an array");
  const rows = sweep.rows;
  const measuredOn = dateFromPath(sweepPath) ?? String(sweep.at ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(measuredOn)) throw new Error(`cannot determine the sweep date from ${sweepPath}`);

  const probed = rows.length;
  const answeredRows = rows.filter((row) => row?.status === 402);
  const answered402 = answeredRows.length;
  const withPayeeRows = answeredRows.filter((row) => hasPayee(row));
  const withPayee = withPayeeRows.length;
  const zeroRows = withPayeeRows.filter((row) => isZeroAddress(row?.payTo));
  const zeroAddresses = [...new Set(zeroRows.map((row) => String(row.host ?? "")).filter(Boolean))].sort();
  const realPayee = withPayeeRows.length - zeroRows.length;
  const never402 = probed - answered402;
  const null402 = answeredRows.filter((row) => !hasPayee(row)).length;

  const window = `${measuredOn} host sweep`;
  const definitions = {
    probed:
      `the probe population: every host we sent a request to in the ${measuredOn} host sweep (${fmt(probed)}). ` +
      `Correct for "how many hosts did we test", never for "how many sellers".`,
    answered402:
      `hosts that returned HTTP 402 in the ${measuredOn} host sweep (${fmt(answered402)}) — the x402 seller population ` +
      `by this evidence; ${fmt(never402)} probed hosts never returned a 402 and all have a null payTo.`,
    realPayee:
      `hosts with a decoded payee that is a real, non-zero address in the ${measuredOn} host sweep (${fmt(realPayee)}): ` +
      `${fmt(withPayee)} with a decoded payTo minus the ${zeroAddresses.length} zero-address ` +
      `${zeroAddresses.length === 1 ? "row" : "rows"} (${zeroAddresses.join(", ")}). The payable-seller population; ` +
      `${fmt(null402)} answered 402 with a null payTo.`,
  };

  return {
    schema: MARKET_POPULATION_SCHEMA,
    row: MARKET_POPULATION_ROW,
    measuredOn,
    measuredAt: typeof sweep.at === "string" ? sweep.at : null,
    sweep: sweepPath,
    window,
    probed,
    answered402,
    withPayee,
    realPayee,
    never402,
    null402,
    zeroAddresses,
    definitions,
    note:
      `The sweep is a probe population, not a seller population: ${fmt(probed)} probed, ${fmt(answered402)} answered 402, ` +
      `${fmt(realPayee)} real payee; ${fmt(never402)} never returned a 402 and all have a null payTo; ` +
      `${fmt(null402)} answered 402 with a null payTo; ${zeroAddresses.length} zero-address ` +
      `${zeroAddresses.length === 1 ? "host is" : "hosts are"} excluded from realPayee (${zeroAddresses.join(", ")}).`,
  };
}

/** Validate an artifact against the counts re-derived from the sweep. */
export function populationProblems(artifact, expected) {
  const problems = [];
  if (!artifact || typeof artifact !== "object") return ["artifact is not an object"];
  if (artifact.schema !== MARKET_POPULATION_SCHEMA) {
    problems.push(`schema is ${JSON.stringify(artifact.schema)}, expected "${MARKET_POPULATION_SCHEMA}"`);
  }
  if (artifact.row !== MARKET_POPULATION_ROW) problems.push(`row is ${JSON.stringify(artifact.row)}, expected ${MARKET_POPULATION_ROW}`);
  const numeric = ["probed", "answered402", "withPayee", "realPayee", "never402", "null402"];
  for (const key of numeric) {
    if (!Number.isInteger(artifact[key])) problems.push(`${key} is ${JSON.stringify(artifact[key])}, expected an integer`);
    else if (expected && artifact[key] !== expected[key]) {
      problems.push(`${key} is ${artifact[key]}, expected ${expected[key]} from ${expected.sweep ?? "the sweep"}`);
    }
  }
  if (!Array.isArray(artifact.zeroAddresses)) problems.push("zeroAddresses is not an array of hosts");
  else {
    const got = JSON.stringify(artifact.zeroAddresses);
    if (expected && got !== JSON.stringify(expected.zeroAddresses)) {
      problems.push(`zeroAddresses is ${got}, expected ${JSON.stringify(expected.zeroAddresses)}`);
    }
    if (artifact.zeroAddresses.length !== 2) problems.push(`zeroAddresses has ${artifact.zeroAddresses.length} hosts, expected 2`);
  }
  if (artifact.measuredOn !== (expected?.measuredOn ?? "2026-12-06")) {
    problems.push(`measuredOn is ${JSON.stringify(artifact.measuredOn)}, expected ${JSON.stringify(expected?.measuredOn ?? "2026-12-06")}`);
  }
  if (!String(artifact.window ?? "").includes("2026-12-06")) problems.push(`window ${JSON.stringify(artifact.window)} does not name the 2026-12-06 sweep`);
  for (const kind of DENOMINATOR_KINDS) {
    const text = String(artifact.definitions?.[kind] ?? "");
    if (!text.trim()) problems.push(`definitions.${kind} is missing`);
    if (artifact[kind] !== undefined && !text.includes(fmt(artifact[kind]))) {
      problems.push(`definitions.${kind} does not state its denominator ${fmt(artifact[kind])}`);
    }
  }
  if (artifact.answered402 + artifact.never402 !== artifact.probed) {
    problems.push(`answered402 + never402 (${artifact.answered402} + ${artifact.never402}) does not equal probed (${artifact.probed})`);
  }
  if (artifact.withPayee + artifact.null402 !== artifact.answered402) {
    problems.push(`withPayee + null402 (${artifact.withPayee} + ${artifact.null402}) does not equal answered402 (${artifact.answered402})`);
  }
  if (artifact.withPayee - artifact.zeroAddresses.length !== artifact.realPayee) {
    problems.push(`withPayee - zeroAddresses (${artifact.withPayee} - ${artifact.zeroAddresses.length}) does not equal realPayee (${artifact.realPayee})`);
  }
  if (artifact.null402 > artifact.answered402) problems.push("null402 exceeds answered402");
  return problems;
}

/** Strip tags and decode the entities our surfaces emit, so the guard reads sentences rather than markup. */
export function copyToText(input) {
  return String(input ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(?:p|tr|h[1-6]|caption|li|article|div|section|dt|dd|span)>/gi, "\u0001")
    .replace(/<br\s*\/?>/gi, "\u0001")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&#x2014;|&mdash;/g, "—")
    .replace(/&#x2013;|&ndash;/g, "–")
    .replace(/&#x2715;|&#215;/g, "×");
}

function parseAttrs(raw) {
  const attrs = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(raw))) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  return attrs;
}

const SHARE_ELEMENT_RE = /<([A-Za-z][A-Za-z0-9:-]*)\b([^>]*\bdata-market-share(?![\w-])[^>]*)>([\s\S]*?)<\/\1>/gi;

function elementProblems(attrs, inner, population, label) {
  const missing = [];
  const kind = attrs["data-denominator-kind"] ?? "";
  const value = String(attrs["data-denominator-value"] ?? "").trim();
  const window = String(attrs["data-window"] ?? "").trim();
  const text = copyToText(inner).replace(/[ \t\r\n]+/g, " ").trim();

  if (!kind) missing.push("a denominator kind (probed / answered402 / realPayee)");
  else if (!DENOMINATOR_KINDS.includes(kind)) {
    missing.push(`a valid denominator kind (got "${kind}", expected probed / answered402 / realPayee)`);
  }
  const expected = DENOMINATOR_KINDS.includes(kind) ? population[kind] : null;
  if (!value) missing.push("the denominator value from market-population.json");
  else if (expected !== null && value.replace(/,/g, "") !== String(expected)) {
    missing.push(`a denominator matching market-population.json (${kind}=${expected}; got ${value})`);
  }
  if (!window) missing.push("the cell's window");
  else if (population.measuredOn && !window.includes(String(population.measuredOn))) {
    missing.push(`a window naming the sweep date ${population.measuredOn} (got "${window}")`);
  }
  if (kind && DENOMINATOR_KINDS.includes(kind) && !DENOMINATOR_TEXT_RE[kind].test(text)) {
    missing.push(`the denominator name "${kind}" (${DENOMINATOR_LABELS[kind]}) in the text`);
  }
  if (kind === "probed" && /\b(?:sellers?|payable|market)\b/i.test(text)) {
    missing.push("a seller denominator — the probed 5,113 denominator cannot be used for a seller/market share (use answered402 4,250 or realPayee 4,120)");
  }
  for (const m of text.matchAll(/\bof\s+([\d,]+)/gi)) {
    const stated = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(stated)) continue;
    if (DENOMINATOR_KINDS.some((k) => population[k] === stated) && expected !== null && stated !== expected) {
      missing.push(`a denominator matching ${kind}=${expected} (text states of ${m[1]})`);
    }
  }
  return missing.length ? [{ label, sentence: text, missing: [...new Set(missing)] }] : [];
}

/**
 * A published market share must name its denominator kind, its value from the JSON and the cell's
 * window. Returns `{label, sentence, missing}` entries; empty = publishable.
 */
export function findMarketShareProblems(input, population, { label = "surface" } = {}) {
  const problems = [];
  if (!population || typeof population !== "object") {
    return [{ label, sentence: "", missing: ["a readable market-population.json"] }];
  }
  let text = String(input ?? "");

  // 1. structured shares: every cell carrying data-market-share is checked attribute by attribute.
  text = text.replace(SHARE_ELEMENT_RE, (full, _tag, attrRaw, inner) => {
    const attrs = parseAttrs(attrRaw);
    for (const p of elementProblems(attrs, inner, population, label)) problems.push(p);
    return "\u0001";
  });

  // 2. prose shares: a percentage in a market sentence must still name a denominator and a date.
  const plain = copyToText(text);
  const units = [];
  for (const rawBlock of plain.split(/\u0001+/)) {
    const block = rawBlock.replace(/\s+/g, " ").trim();
    if (!block) continue;
    for (const piece of block.split(/(?<=[.!?])\s+(?=[A-Z0-9$~(“"'(])/)) {
      const sentence = piece.trim();
      if (sentence) units.push(sentence);
    }
  }
  const MARKET_CONTEXT = /\b(?:share|sellers?|payees?|hosts?|probed|answered\s*402|market|sweep|denominator|zero-address)\b/i;
  for (const sentence of units) {
    if (!MARKET_CONTEXT.test(sentence)) continue;
    if (!/\d+(?:\.\d+)?\s?%/.test(sentence)) continue;
    const missing = [];
    if (!/\b(?:probed|answered\s*402|real\s*payees?)\b/i.test(sentence)) {
      missing.push("a denominator kind (probed / answered402 / realPayee)");
    }
    if (!/\b20\d{2}-\d{2}-\d{2}\b/.test(sentence)) missing.push("the cell's window (YYYY-MM-DD)");
    if (/5,?113/.test(sentence) && /\b(?:sellers?|payable|market)\b/i.test(sentence) && !/\bprobed\b/i.test(sentence)) {
      missing.push("a seller denominator — 5,113 is the probed population, not the seller denominator (use answered402 4,250 or realPayee 4,120)");
    }
    if (/5,?113/.test(sentence) && /\b(?:probed)\b/i.test(sentence) && /\b(?:sellers?|payable|market)\b/i.test(sentence)) {
      missing.push("a non-seller framing — the probed 5,113 denominator cannot be published as a seller share");
    }
    if (missing.length) problems.push({ label, sentence, missing: [...new Set(missing)] });
  }
  return problems;
}

export function sameJson(a, b) {
  const canon = (value) => {
    if (Array.isArray(value)) return value.map(canon);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canon(value[key])]));
    }
    return value;
  };
  return JSON.stringify(canon(a)) === JSON.stringify(canon(b));
}

/** Evaluate the 5,113-fails / 4,120-passes fixture cases against the guard. */
export function evaluateShareFixture(fixture, population) {
  const results = [];
  for (const item of fixture?.cases ?? []) {
    const problems = findMarketShareProblems(item.html ?? item.text ?? "", population, { label: item.name ?? "fixture" });
    const actual = problems.length > 0 ? "fail" : "pass";
    results.push({ name: item.name, expect: item.expect, actual, problems });
  }
  return results;
}
