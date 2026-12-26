import manifest from "./unclaimed-query-class.generated.json";
import fanoutInputs from "./unclaimed-fanout.json";

/**
 * #1560 — the 50-state unclaimed-property portal query class.
 *
 * The flat "#714 / 47 states" fan-out assumed every state was a browser render. R455 read the
 * official state portals on 2026-12-17 and found: **1 plain GET (Missouri), 7 site-search-only
 * pages, 33 JavaScript or browser-only apps, 9 blocked** (the other 8 + Florida's WAF page). R552
 * then drove the three states that had shown a POST form in a browser and re-classed all three as
 * js-app: Wisconsin answers owner-level results with no challenge, while Arkansas (Turnstile) and
 * Georgia (reCAPTCHA) never pass the challenge, so `post` is now 0.
 * This module exposes the dated manifest and derives the fan-out price **per class** — never one
 * flat per-state number — from the same hosting quote and per-state rate #714 committed.
 *
 * A class that cannot be priced (`session` site-search-only, `blocked`) stays `null` with
 * `unverified` / `not-priced`; it never becomes 0. `get` and `post` are 0 browser-minutes because
 * no browser opens in this model, not because a cost was measured to be zero.
 */

export type QueryClass = "get" | "post" | "session" | "js-app" | "blocked";
export type ClassBasis = "measured" | "inferred";
export type ClassFanOutStatus = "measured" | "extrapolated" | "unverified" | "not-priced";

export interface SeedResult {
  state: string;
  url: string;
  method: string;
  name: string;
  status: number;
  bytes: number;
  ms: number;
  matches_html_case_sensitive: number;
  matches_case_insensitive: number;
  is_results_page: boolean;
  read_date: string;
  read_at: string;
}

export interface QueryClassState {
  state: string;
  name: string;
  slug: string;
  url: string;
  final_url: string;
  query_class: QueryClass;
  basis: ClassBasis;
  basis_note: string;
  evidence: string;
  read_date: string;
  status: number;
  bytes: number;
  anti_bot: string[];
  get_url?: string;
  seed_result?: SeedResult;
  browser_r552?: {
    read_date: string;
    result: string;
    challenge?: string;
    query_seconds?: number;
    page_seconds?: number;
    match_cap?: number;
    per_page?: number;
    pages?: number;
  };
}

export interface QueryClassMeta {
  id: QueryClass;
  label: string;
  definition: string;
  basis: ClassBasis;
  basis_note: string;
}

export interface QueryClassManifest {
  id: string;
  title: string;
  read_at: string;
  read_date: string;
  source: string;
  method: string;
  user_agent: string;
  class_order: QueryClass[];
  classes: QueryClassMeta[];
  counts: Record<QueryClass, number>;
  class_ids: Record<QueryClass, string[]>;
  measured_vs_inferred: {
    measured_classes: QueryClass[];
    inferred_classes: QueryClass[];
    measured_states: number;
    inferred_states: number;
    seeded_states: string[];
    rule: string;
  };
  seed_query: SeedResult;
  states: QueryClassState[];
}

const data = manifest as unknown as QueryClassManifest;

export const READ_DATE = data.read_date;
export const READ_AT = data.read_at;
export const CLASS_ORDER = data.class_order;
export const CLASSES = data.classes;
export const COUNTS = data.counts;
export const CLASS_IDS = data.class_ids;
export const MEASURED_INFERRED = data.measured_vs_inferred;
export const STATES = data.states;
export const SEED_QUERY = data.seed_query;
export const MISSOURI = STATES.find((state) => state.state === "MO");
export const MISSOURI_GET_URL = MISSOURI?.get_url ?? "";
export const CLASS_LABELS = Object.fromEntries(CLASSES.map((c) => [c.id, c.label])) as Record<QueryClass, string>;
export const STATE_BY_NAME = new Map(STATES.map((state) => [state.name, state]));

export interface ClassFanOut {
  id: QueryClass;
  states: number;
  browserStates: number | null;
  browserMinutes: number | null;
  costUsd: number | null;
  status: ClassFanOutStatus;
  basis: ClassBasis;
  note: string;
}

const USD_PER_MINUTE =
  fanoutInputs.hosting.usdPerHour / 60 / fanoutInputs.hosting.concurrentBrowserSessions;
const SECONDS_PER_STATE = fanoutInputs.measurement.secondsPerStatePerName;

/** One class's fan-out price: browser-minutes and hosting dollars per name. */
export function fanOutForClass(id: QueryClass, states: QueryClassState[]): ClassFanOut {
  const members = states.filter((state) => state.query_class === id);
  if (id === "js-app") {
    const browserMinutes = (members.length * SECONDS_PER_STATE) / 60;
    return {
      id,
      states: members.length,
      browserStates: members.length,
      browserMinutes,
      costUsd: browserMinutes * USD_PER_MINUTE,
      status: "extrapolated",
      basis: "measured",
      note: `${members.length} JS-shell states × ${SECONDS_PER_STATE} s = ${browserMinutes.toFixed(2)} browser-minutes; the 10 s rate was measured on 3 portals (#714), so this is an extrapolation, not a measurement on ${members.length} states. Wisconsin was measured in a browser at ~4 s per query and 2.57 s per result page (R552); the ${members.length} includes 2 anti-bot states (AR Turnstile, GA reCAPTCHA) where no browser gets a token.`,
    };
  }
  if (id === "get") {
    return {
      id,
      states: members.length,
      browserStates: 0,
      browserMinutes: 0,
      costUsd: 0,
      status: "measured",
      basis: "measured",
      note: `One state (${members.map((state) => state.state).join(", ")}) answers a plain GET; no browser opens, so browser-minutes are 0 by construction. HTTP request time is not converted to dollars in this model.`,
    };
  }
  if (id === "post") {
    const tokenStates = members
      .filter((state) => state.anti_bot.some((token) => /recaptcha|turnstile/i.test(token)))
      .map((state) => state.state);
    return {
      id,
      states: members.length,
      browserStates: 0,
      browserMinutes: 0,
      costUsd: 0,
      status: "measured",
      basis: "measured",
      note: `${members.length} states post a form; no browser opens in this model. R552 moved AR/GA/WI out of this class after driving their real lookups, so it is empty: ${
        tokenStates.length
          ? `${tokenStates.join(", ")} carries an anti-bot token, so its browser cost is unverified (not priced as 0).`
          : "no state is left here, and the three former members are priced as js-app or as a human."
      } HTTP request time is not converted to dollars.`,
    };
  }
  if (id === "session") {
    return {
      id,
      states: members.length,
      browserStates: null,
      browserMinutes: null,
      costUsd: null,
      status: "unverified",
      basis: "inferred",
      note: `${members.length} states show only a site-search form, not the property lookup; browser-minutes stay unverified (null), not 0.`,
    };
  }
  return {
    id,
    states: members.length,
    browserStates: null,
    browserMinutes: null,
    costUsd: null,
    status: "not-priced",
    basis: "measured",
    note: `${members.length} states are blocked to this client (403/000/WAF); not priced.`,
  };
}

export const CLASS_FAN_OUT = Object.fromEntries(
  CLASS_ORDER.map((id) => [id, fanOutForClass(id, STATES)]),
) as Record<QueryClass, ClassFanOut>;

/** The twelve-state population tranche, priced by the classes its states actually fall in. */
export function trancheClassCounts(chosenNames: string[]): Record<QueryClass, number> {
  const counts = Object.fromEntries(CLASS_ORDER.map((id) => [id, 0])) as Record<QueryClass, number>;
  for (const name of chosenNames) {
    const state = STATE_BY_NAME.get(name);
    if (!state) throw new Error(`tranche state ${name} is not in the manifest`);
    counts[state.query_class] += 1;
  }
  return counts;
}

export function fanOutForTranche(chosenNames: string[]) {
  const counts = trancheClassCounts(chosenNames);
  const browserStates = counts["js-app"];
  const browserMinutes = (browserStates * SECONDS_PER_STATE) / 60;
  return {
    counts,
    browserStates,
    browserMinutes,
    costUsd: browserMinutes * USD_PER_MINUTE,
    status: "extrapolated" as const,
  };
}

/** Scoped styles for the query-class section; kept here so the preview fixture and page share them. */
export const QUERY_CLASS_CSS = `
.uqc { color: var(--lp-text); }
.uqc h2 { font-size: clamp(22px, 2.4vw, 28px); line-height: 1.2; margin: 44px 0 12px; padding-top: 20px; border-top: 1px solid color-mix(in oklab, currentColor 14%, transparent); }
.uqc h3 { font-size: 18px; line-height: 1.35; margin: 28px 0 8px; }
.uqc p, .uqc li { font-size: 16px; line-height: 1.65; }
.uqc .uqc-lead { font-size: 18px; line-height: 1.6; color: var(--lp-dim); margin: 0 0 22px; }
.uqc .uqc-stamp { font-size: 13px; color: var(--lp-dim); margin: 0 0 18px; }
.uqc .uqc-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 26px; }
.uqc .uqc-chip { display: inline-flex; align-items: baseline; gap: 7px; border: 1px solid var(--lp-line); border-radius: 999px; padding: 6px 12px; font-size: 13px; background: var(--lp-panel); color: var(--lp-text); }
.uqc .uqc-chip strong { font-size: 15px; font-variant-numeric: tabular-nums; }
.uqc .uqc-chip.get { border-color: var(--lp-mint); color: var(--lp-mint); }
.uqc .uqc-chip.post { border-color: var(--lp-amber); color: var(--lp-amber); }
.uqc .uqc-chip.session { border-color: var(--lp-line); color: var(--lp-dim); }
.uqc .uqc-chip.js-app { border-color: var(--lp-mint-dim); color: var(--lp-mint-dim); }
.uqc .uqc-chip.blocked { border-color: var(--lp-red); color: var(--lp-red); }
.uqc .uqc-chip.request-only { border-color: var(--lp-amber); color: var(--lp-amber); }
.uqc table { width: 100%; border-collapse: collapse; margin: 10px 0 20px; font-size: 14px; }
.uqc th, .uqc td { text-align: left; vertical-align: top; padding: 9px 10px 9px 0; border-bottom: 1px solid color-mix(in oklab, currentColor 12%, transparent); overflow-wrap: anywhere; }
.uqc th { font-weight: 600; color: var(--lp-dim); font-size: 12px; letter-spacing: .04em; text-transform: uppercase; }
.uqc code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .88em; padding: 1px 5px; border-radius: 4px; background: color-mix(in oklab, currentColor 8%, transparent); overflow-wrap: anywhere; word-break: break-word; }
.uqc a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.uqc .uqc-badge { display: inline-block; font: 600 11px/1.3 ui-monospace, SFMono-Regular, Menlo, monospace; border-radius: 5px; padding: 4px 7px; border: 1px solid var(--lp-line); white-space: nowrap; color: var(--lp-text); }
.uqc .uqc-badge.get { background: color-mix(in oklab, var(--lp-mint) 12%, transparent); color: var(--lp-mint); border-color: var(--lp-mint); }
.uqc .uqc-badge.post { background: color-mix(in oklab, var(--lp-amber) 12%, transparent); color: var(--lp-amber); border-color: var(--lp-amber); }
.uqc .uqc-badge.session { background: color-mix(in oklab, var(--lp-dim) 12%, transparent); color: var(--lp-dim); border-color: var(--lp-line); }
.uqc .uqc-badge.js-app { background: color-mix(in oklab, var(--lp-mint-dim) 12%, transparent); color: var(--lp-mint-dim); border-color: var(--lp-mint-dim); }
.uqc .uqc-badge.blocked { background: color-mix(in oklab, var(--lp-red) 12%, transparent); color: var(--lp-red); border-color: var(--lp-red); }
.uqc .uqc-badge.request-only { background: color-mix(in oklab, var(--lp-amber) 12%, transparent); color: color-mix(in oklab, var(--lp-amber) 85%, var(--lp-text)); border-color: var(--lp-amber); }
.uqc .uqc-basis { font-size: 12px; color: var(--lp-dim); white-space: nowrap; }
.uqc td strong { white-space: nowrap; }
.uqc .uqc-basis.inferred { color: var(--lp-amber); }
.uqc .uqc-note { font-size: 12.5px; color: var(--lp-dim); margin: 4px 0 0; }
.uqc .uqc-callout { border: 1px solid var(--lp-mint); background: color-mix(in oklab, var(--lp-mint) 8%, var(--lp-panel)); border-radius: 10px; padding: 14px 16px; margin: 16px 0 22px; }
.uqc .uqc-callout h3 { margin: 0 0 6px; color: var(--lp-mint); }
.uqc .uqc-callout p { margin: 0 0 6px; font-size: 14px; }
.uqc .uqc-url { display: block; font: 500 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--lp-text); background: color-mix(in oklab, var(--lp-text) 6%, var(--lp-panel)); border: 1px solid var(--lp-line); border-radius: 6px; padding: 8px 10px; margin: 8px 0; overflow-wrap: anywhere; word-break: break-all; }
.uqc .uqc-states { margin-top: 8px; }
.uqc .uqc-state-url { font-size: 12px; color: var(--lp-dim); }
@media (max-width: 720px) {
  .uqc table { display: block; width: 100%; }
  .uqc table thead { display: none; }
  .uqc table tbody, .uqc table tr, .uqc table td { display: block; width: 100%; }
  .uqc table tr { border: 1px solid var(--lp-line); border-radius: 10px; padding: 10px 12px; margin: 0 0 10px; background: var(--lp-panel); box-sizing: border-box; }
  .uqc table td { border: 0; padding: 3px 0; }
  .uqc table.uqc-states td::before { content: attr(data-label) " "; color: var(--lp-faint); font-size: 11px; text-transform: uppercase; letter-spacing: .05em; }
  .uqc table.uqc-states td.uqc-state-cell::before { display: none; }
  .uqc table.uqc-states td.uqc-state-cell { font-size: 15px; font-weight: 600; padding-bottom: 4px; }
  .uqc .uqc-url { font-size: 11px; }
}
.uqc table[data-dataset-registry] .uqc-state-url { white-space: nowrap; }
`;
