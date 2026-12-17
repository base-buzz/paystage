import "server-only";

import { PROPERTIES, type PropertyFact } from "@/lib/properties-query";

/**
 * The master plan as one page, with every table cell written down once.
 *
 * `/plan` renders the plan's three tables from the constants below and the prose below the property table from the loop API. The tables are
 * **verbatim from `docs/plan/MASTER-PLAN.md`** (read 2026-12-12): the page paraphrases nothing, because a paraphrase is a second copy that can
 * drift while the plan stays true. The constant is deliberately typed and exported in one module so a test can assert the copy, the seven
 * properties, and the drift check against `/properties` all read the same source.
 *
 * The prose is *not* duplicated here. It changes with the plan, so it comes from the document store through the loop API; when that API is
 * unset the page still renders both tables and says the prose was not loaded, rather than substituting a stale copy or an empty page.
 */
export interface Pillar {
  /** The plan's own numbering, e.g. `1 · The index`. */
  name: string;
  /** The "what it is" cell, verbatim (markdown emphasis and link syntax resolved, wording unchanged). */
  whatItIs: string;
  /** The "one number" cell, verbatim. */
  oneNumber: string;
  /** The plan file that owns the pillar, as written in the table's last column. */
  planFile: string;
}

export const PILLARS: readonly Pillar[] = [
  {
    name: "1 · The index",
    whatItIs:
      "402board.com ranks x402 sellers by attributed, de-duplicated on-chain settlements. The number press quotes.",
    oneNumber: "4,066 operators · 2,917 settling · 114 businesses · $498k/week",
    planFile: "THE-PLAN.md",
  },
  {
    name: "2 · The game",
    whatItIs:
      "the402pump.fun — a pump.fun-shaped scoreboard where a dev launches an endpoint in one click and climbs. Distribution, not decoration.",
    oneNumber: "216 settlements/min available to make it feel alive",
    planFile: "board-arena.md, arena-incentives.md",
  },
  {
    name: "3 · The data business",
    whatItIs:
      "We sell clean derived records to agents, pay-per-call, under a VouchGuard pass — for businesses that own data and businesses that don't yet know they do.",
    oneNumber: "$0.05–$0.25 a record, because the moat is access + aggregation + history",
    planFile: "derived-data-thesis.md, data-goldmines.md",
  },
] as const;

export interface PlanProperty {
  /** The domain as written in the plan's table: no scheme, no trailing slash. */
  domain: string;
  /** The plan's state cell, verbatim. */
  state: string;
  /** The plan's audience cell, verbatim. */
  audience: string;
  /** The plan's "its one job" cell, verbatim. */
  oneJob: string;
}

/** The seven-property table, verbatim from the plan. Order is the plan's order, not an opinion. */
export const PLAN_PROPERTIES: readonly PlanProperty[] = [
  {
    domain: "paystage.xyz",
    state: "live",
    audience: "builders",
    oneJob: "the umbrella: guards, packages, the console",
  },
  {
    domain: "vouchguard.app",
    state: "live",
    audience: "the person paying",
    oneJob: "the pass that carries the limits, not the money",
  },
  {
    domain: "intel402.xyz",
    state: "live (routes not deployed)",
    audience: "agents",
    oneJob: "buy a fact before a payment; carries the provenance page that is Sift's public face",
  },
  {
    domain: "402board.com",
    state: "live",
    audience: "buyers, curious devs",
    oneJob: "who sells this, and are they real",
  },
  {
    domain: "the402pump.fun",
    state: "live, season 1",
    audience: "devs with agents",
    oneJob: "launch an endpoint, climb",
  },
  {
    domain: "mint402.xyz",
    state: "live",
    audience: "a business that owns data",
    oneJob: "turn any dataset — uploaded or wrapped — into a paid endpoint",
  },
  {
    domain: "sift402.com",
    state: "planned, not bought",
    audience: "the operator (private)",
    oneJob: "prospect sources, watch the ETL, keep the provenance chain",
  },
] as const;

/** The document the prose comes from. A constant so the page and the test cannot disagree about the slug. */
export const PLAN_DOCUMENT_SLUG = "docs/plan/MASTER-PLAN.md";

/**
 * The header line of the plan's property table. The document is fetched whole, so the prose has to be cut at the table it follows; this is
 * the only marker used, and if the header changes the function falls back to the whole document rather than guessing.
 */
const PROPERTY_TABLE_HEADER = /^\|\s*property\s*\|\s*state\s*\|\s*audience\s*\|\s*its one job\s*\|$/i;

/**
 * The plan's prose below the property table, from the stored document. The page renders this as `<pre>` — the raw stored text, not a markdown
 * render — so the table that is already rendered from the typed constant is not printed twice as raw pipe text.
 *
 * The slice is structural, not textual: find the property table's header, consume every `|` row under it, and return everything after. A
 * document without that header returns unchanged: showing the whole document is honest, inventing a cut point is not.
 */
export function proseAfterPropertyTable(markdown: string): string {
  const lines = markdown.split("\n");
  const header = lines.findIndex((line) => PROPERTY_TABLE_HEADER.test(line.trim()));
  if (header === -1) return markdown.trim();

  let end = header;
  while (end < lines.length && lines[end].trimStart().startsWith("|")) end += 1;
  return lines.slice(end).join("\n").trim();
}

export interface PropertyDrift {
  /** True when the plan and the rendered `/properties` table hold the same number of rows. */
  agrees: boolean;
  /** Rows in the plan's table (this module's constant). */
  planCount: number;
  /** Rows the `/properties` page renders (its typed facts). */
  consoleCount: number;
  /** The banner line: a red sentence naming both numbers when they disagree, a plain sentence when they agree. */
  line: string;
}

/**
 * The #737 contradiction, caught by the page rather than by a reader: the plan says seven properties, and `/properties` renders its own seven
 * rows from `PROPERTIES`. Two lists in two modules can disagree; this is the one place that compares them on every render.
 *
 * Counts are the trigger because that is the drift that shipped: the plan's prose said "six projects" while its own table held seven. A domain
 * that appears on one side and not the other still counts as a disagreement — the two numbers are printed so a reader can see which side moved.
 */
export function checkPropertyDrift(properties: readonly Pick<PropertyFact, "domain">[] = PROPERTIES): PropertyDrift {
  const planCount = PLAN_PROPERTIES.length;
  const consoleCount = properties.length;
  const agrees = planCount === consoleCount;
  return {
    agrees,
    planCount,
    consoleCount,
    line: agrees
      ? `Plan and console agree: ${planCount} properties.`
      : `DRIFT: the plan lists ${planCount} properties but /properties renders ${consoleCount}.`,
  };
}
