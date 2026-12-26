import POPULATION from "./market-population.generated.json";

/**
 * #1136 — the three market denominators, read from the committed sweep artefact.
 *
 * R338 measured the 2026-12-06 host sweep: 5,113 probed → 4,250 answered 402 → 4,122 with a
 * decoded payTo → 4,120 a real (non-zero) payee. 863 probed hosts never returned a 402 and all
 * have a null payTo; 128 answered 402 with a null payTo; the two zero-address rows
 * (`api.cleave.fi`, `witan.markets`) are excluded from `realPayee`.
 *
 * Every published share names its denominator kind (probed / answered402 / realPayee), the
 * denominator value from `market-population.generated.json`, and the cell's window. The copy guard
 * refuses a share rendered without a denominator or with a denominator that does not match the JSON,
 * and refuses a seller share over the probed 5,113 denominator.
 */

export type MarketDenominatorKind = "probed" | "answered402" | "realPayee";

export interface MarketPopulation {
  schema: string;
  row: number;
  measuredOn: string;
  measuredAt: string | null;
  sweep: string;
  window: string;
  probed: number;
  answered402: number;
  withPayee: number;
  realPayee: number;
  never402: number;
  null402: number;
  zeroAddresses: string[];
  definitions: Record<MarketDenominatorKind, string>;
  note: string;
}

export const MARKET_POPULATION = POPULATION as MarketPopulation;

export const MARKET_DENOMINATOR_KINDS: readonly MarketDenominatorKind[] = ["probed", "answered402", "realPayee"];

export const MARKET_DENOMINATOR_LABELS: Record<MarketDenominatorKind, string> = {
  probed: "probed hosts",
  answered402: "answered 402 hosts",
  realPayee: "real payees",
};

export function formatMarketCount(value: number): string {
  return value.toLocaleString("en-US");
}

export function marketDenominatorValue(kind: MarketDenominatorKind): number {
  return MARKET_POPULATION[kind];
}

export function marketSharePct(part: number, kind: MarketDenominatorKind): string {
  const whole = marketDenominatorValue(kind);
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return "not measured";
  return `${((part / whole) * 100).toFixed(1)}%`;
}

export interface MarketShare {
  id: string;
  label: string;
  numerator: number;
  denominatorKind: MarketDenominatorKind;
  denominator: number;
  window: string;
  pct: string;
}

function makeShare(id: string, label: string, numerator: number, kind: MarketDenominatorKind): MarketShare {
  return {
    id,
    label,
    numerator,
    denominatorKind: kind,
    denominator: marketDenominatorValue(kind),
    window: MARKET_POPULATION.window,
    pct: marketSharePct(numerator, kind),
  };
}

/** Every share the population panel publishes, each tied to its own denominator and the sweep window. */
export const MARKET_SHARES: readonly MarketShare[] = [
  makeShare("never402", "never returned a 402", MARKET_POPULATION.never402, "probed"),
  makeShare("answered402", "answered 402", MARKET_POPULATION.answered402, "probed"),
  makeShare("null402", "402 with a null payTo", MARKET_POPULATION.null402, "answered402"),
  makeShare("withPayee", "answered 402 with a decoded payTo", MARKET_POPULATION.withPayee, "answered402"),
  makeShare("realPayee", "answered 402 with a real payee", MARKET_POPULATION.realPayee, "answered402"),
];

const DENOMINATOR_TEXT_RE: Record<MarketDenominatorKind, RegExp> = {
  probed: /\bprobed\b/i,
  answered402: /\banswered\s*402\b/i,
  realPayee: /\breal\s*payees?\b/i,
};

const SHARE_ELEMENT_RE = /<([A-Za-z][A-Za-z0-9:-]*)\b([^>]*\bdata-market-share(?![\w-])[^>]*)>([\s\S]*?)<\/\1>/gi;

function attrsOf(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  return attrs;
}

function plainText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export interface MarketShareProblem {
  label: string;
  sentence: string;
  missing: string[];
}

/**
 * Guard rendered market-share markup: every `data-market-share` element must carry a denominator
 * kind, the denominator value from the JSON and the cell's window; prose shares must still name a
 * denominator and a date. A seller share over the 5,113 probed denominator is refused.
 */
export function marketShareProblems(
  input: string,
  population: Pick<MarketPopulation, "probed" | "answered402" | "realPayee" | "measuredOn"> = MARKET_POPULATION,
  label = "surface",
): MarketShareProblem[] {
  const problems: MarketShareProblem[] = [];
  const rest = String(input ?? "").replace(SHARE_ELEMENT_RE, (full, _tag: string, attrRaw: string, inner: string) => {
    const attrs = attrsOf(attrRaw);
    const kind = attrs["data-denominator-kind"] ?? "";
    const value = String(attrs["data-denominator-value"] ?? "").trim();
    const window = String(attrs["data-window"] ?? "").trim();
    const text = plainText(inner);
    const missing: string[] = [];
    const known = MARKET_DENOMINATOR_KINDS.includes(kind as MarketDenominatorKind);
    if (!kind) missing.push("a denominator kind (probed / answered402 / realPayee)");
    else if (!known) missing.push(`a valid denominator kind (got "${kind}")`);
    const expected = known ? population[kind as MarketDenominatorKind] : null;
    if (!value) missing.push("the denominator value from market-population.generated.json");
    else if (expected !== null && value.replace(/,/g, "") !== String(expected)) {
      missing.push(`a denominator matching ${kind}=${expected} (got ${value})`);
    }
    if (!window) missing.push("the cell's window");
    else if (population.measuredOn && !window.includes(population.measuredOn)) {
      missing.push(`a window naming the sweep date ${population.measuredOn} (got "${window}")`);
    }
    if (known && !DENOMINATOR_TEXT_RE[kind as MarketDenominatorKind].test(text)) {
      missing.push(`the denominator name "${kind}" in the text`);
    }
    if (kind === "probed" && /\b(?:sellers?|payable|market)\b/i.test(text)) {
      missing.push("a seller denominator — the probed 5,113 denominator cannot be used for a seller/market share");
    }
    for (const m of text.matchAll(/\bof\s+([\d,]+)/gi)) {
      const stated = Number(m[1].replace(/,/g, ""));
      if (!Number.isFinite(stated)) continue;
      const isDenom = MARKET_DENOMINATOR_KINDS.some((k) => population[k] === stated);
      if (isDenom && expected !== null && stated !== expected) {
        missing.push(`a denominator matching ${kind}=${expected} (text states of ${m[1]})`);
      }
    }
    if (missing.length > 0) problems.push({ label, sentence: text, missing: [...new Set(missing)] });
    return " ";
  });

  for (const piece of plainText(rest).split(/(?<=[.!?])\s+/)) {
    const sentence = piece.trim();
    if (!sentence || !/\d+(?:\.\d+)?\s?%/.test(sentence)) continue;
    if (!/\b(?:share|sellers?|payees?|hosts?|probed|answered\s*402|market|sweep|denominator)\b/i.test(sentence)) continue;
    const missing: string[] = [];
    if (!/\b(?:probed|answered\s*402|real\s*payees?)\b/i.test(sentence)) {
      missing.push("a denominator kind (probed / answered402 / realPayee)");
    }
    if (!/\b20\d{2}-\d{2}-\d{2}\b/.test(sentence)) missing.push("the cell's window (YYYY-MM-DD)");
    if (/5,?113/.test(sentence) && /\b(?:sellers?|payable|market)\b/i.test(sentence)) {
      missing.push("a seller denominator — 5,113 is the probed population, not the seller denominator");
    }
    if (missing.length > 0) problems.push({ label, sentence, missing: [...new Set(missing)] });
  }
  return problems;
}

/** The definition sentence for one denominator kind, as published in the JSON artefact. */
export function denominatorDefinition(kind: MarketDenominatorKind): string {
  return MARKET_POPULATION.definitions[kind];
}
