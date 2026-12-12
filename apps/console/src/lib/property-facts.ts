/**
 * The first-date ledger for the seven property success sentences (row #1001).
 *
 * Source: `docs/plan/property-value.md` (2026-12-12) §1 for each success sentence and its state, §5 for the first-date
 * column; `docs/state/property-value-review.md` (2026-12-12) §4 for the rule that the four editorial facts — success
 * sentence, state, first-date, revenue flag — live in code with their citations, and that the first-date cell stays
 * blank rather than estimated.
 *
 * `firstDate` is the ISO date the sentence first came true — not the date a domain was registered, and not a launch
 * date. `null` means no artefact proves it yet, which is a fact rather than a gap. A non-null date must carry an
 * `evidence` URI: a repository-relative path that exists, or an https URL that appears in the citation ledger
 * (`docs/state/artefact-ledger.jsonl`, read from `/work/ops` in this checkout). `validatePropertyFacts` enforces that,
 * and `tests/property-facts.test.ts` proves the validator rejects each failure.
 *
 * The seven rows match the seven rows `/properties` renders today. The ops plan's prose says "seven domains" while its
 * table prints six success sentences (402board.xyz is an alias of 402board.com and shares its sentence); the console's
 * seventh row is sift402.com, which the operator struck as "not our property" on 2026-12-12 (`docs/backlog.md` §1001
 * neighbourhood, `lane/sift402-not-ours`). Until that drop lands on this branch, this ledger keeps the row so it stays
 * 1:1 with the page export the row's test compares against; it must be removed here when it is removed there.
 */

/**
 * The plan's four honest states (§5.1). A property is exactly one of these; there is no "unknown" and no percentage.
 */
export type PropertyState = "live" | "live-but-promise-broken" | "registered-no-site" | "planned";

export const PROPERTY_STATES: readonly PropertyState[] = [
  "live",
  "live-but-promise-broken",
  "registered-no-site",
  "planned",
] as const;

export interface PropertyFact {
  /** The domain as written in the plan's table: no scheme, no trailing slash. */
  property: string;
  /** The property's own objective, verbatim from the plan. Never a summary of it. */
  successSentence: string;
  state: PropertyState;
  /** ISO `YYYY-MM-DD` the sentence first came true, or `null` when no artefact proves it. */
  firstDate: string | null;
  /**
   * The artefact proving `firstDate`: a repository-relative path that exists, or an https URL that appears in the
   * citation ledger. Required whenever `firstDate` is non-null; absent when it is null.
   */
  evidence?: string;
  /** True when the success sentence is about money rather than use. Only mint402.xyz is (review §1). */
  revenueFlag: boolean;
}

export const PROPERTY_FACTS: readonly PropertyFact[] = [
  {
    property: "paystage.xyz",
    state: "live",
    successSentence: "a package installed and a guard actually run — not a page view",
    // No artefact dates the sentence yet. It would be settled by an npm install that is not CI plus a guard run
    // recorded in a deployment's receipts; neither exists as a dated, linkable artefact.
    firstDate: null,
    revenueFlag: false,
  },
  {
    property: "402board.com",
    state: "live",
    successSentence:
      "cited by someone outside the project, refreshed every 15 seconds, with the join gap stated on the page",
    // Would be settled by an external citation with a URL and date, plus the 15-second refresh and join-gap sentence
    // observed on the same page. No such citation is in the ledger.
    firstDate: null,
    revenueFlag: false,
  },
  {
    property: "vouchguard.app",
    state: "live",
    successSentence: "a pass issued, used for a real purchase, and its limit respected",
    // Would be settled by a mandate read showing one charged purchase and its window total inside the per-24h cap.
    // No charge rows exist for a live serial yet.
    firstDate: null,
    revenueFlag: false,
  },
  {
    property: "intel402.xyz",
    state: "live-but-promise-broken",
    successSentence: "a first paid intelligence call, and a provenance page that resolves to a snapshot",
    // Would be settled by a paid call receipt on the deployed routes plus a provenance snapshot URL. The paid routes
    // answer 404 today, so there is nothing to date.
    firstDate: null,
    revenueFlag: false,
  },
  {
    property: "the402pump.fun",
    state: "live",
    successSentence: "endpoints launched, agents pointed at them, and real settlements behind the leaderboard",
    // Would be settled by a labelled settlement tape behind a leaderboard row (tx hash, date, amount, payer label).
    // Standings render `pts unknown`, so no row is backed by a settlement yet.
    firstDate: null,
    revenueFlag: false,
  },
  {
    property: "mint402.xyz",
    state: "registered-no-site",
    successSentence: "the first hosted seller serving a paid record that is not ours",
    // Would be settled by the first hosted seller's paid record (request id plus settlement). No site exists, so there
    // is no seller and no record to date.
    firstDate: null,
    revenueFlag: true,
  },
  {
    property: "sift402.com",
    state: "planned",
    successSentence: "a served record resolves to an R2 object and a snapshot_id, visible on one screen",
    // Would be settled by one served record whose page links an R2 object and a snapshot_id. The private dashboard's
    // figures render `unknown` until its tokens exist, and the operator has struck this domain from the property plan.
    firstDate: null,
    revenueFlag: false,
  },
] as const;

/** The citation ledger a URL evidence must appear in, relative to the ops tree (read-only outside this repository). */
export const DEFAULT_CITATION_LEDGER = "/work/ops/docs/state/artefact-ledger.jsonl";

export interface ValidateOptions {
  /** Repository root that relative evidence paths are resolved against. */
  repoRoot: string;
  /** The citation ledger read for URL evidence. Defaults to the ops ledger. */
  ledgerPath?: string;
}

/** `YYYY-MM-DD` that is also a real calendar day (`2026-02-30` is rejected, not rolled into March). */
export function isIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/**
 * Every reason the ledger cannot be trusted, as sentences, or `[]`.
 *
 * A non-null date without evidence, a date that is not a real ISO calendar day, a relative path that does not exist
 * under `repoRoot`, and an https URL that does not appear in the citation ledger are all failures. A null date with
 * evidence is also a failure: the evidence would be describing a date the ledger says it does not have.
 */
export async function validatePropertyFacts(
  facts: readonly PropertyFact[],
  options: ValidateOptions,
): Promise<string[]> {
  // Imported here rather than at module scope: `/properties` imports this module, and a static `node:fs` import would
  // put a filesystem dependency in the Cloudflare bundle for a validator the page never calls. The other fs-using lib in
  // this console takes the same path.
  const { existsSync, readFileSync } = await import("node:fs");
  const { resolve } = await import("node:path");

  const problems: string[] = [];
  const seen = new Set<string>();
  let ledger: string | null = null;

  for (const fact of facts) {
    const name = fact.property;
    if (seen.has(name)) problems.push(`${name}: duplicate property row`);
    seen.add(name);

    if (!PROPERTY_STATES.includes(fact.state)) {
      problems.push(`${name}: state "${fact.state}" is not one of the four values`);
    }

    if (fact.firstDate === null) {
      if (fact.evidence !== undefined) {
        problems.push(`${name}: evidence "${fact.evidence}" is set on a null firstDate`);
      }
      continue;
    }

    if (!isIsoCalendarDate(fact.firstDate)) {
      problems.push(`${name}: firstDate "${fact.firstDate}" is not an ISO calendar date`);
      continue;
    }

    if (fact.evidence === undefined || fact.evidence.trim() === "") {
      problems.push(`${name}: firstDate ${fact.firstDate} has no evidence`);
      continue;
    }

    const evidence = fact.evidence.trim();
    if (/^https?:\/\//i.test(evidence)) {
      const ledgerPath = options.ledgerPath ?? DEFAULT_CITATION_LEDGER;
      if (ledger === null) {
        try {
          ledger = readFileSync(ledgerPath, "utf8");
        } catch {
          problems.push(`${name}: evidence URL ${evidence} cannot be checked: no citation ledger at ${ledgerPath}`);
          continue;
        }
      }
      if (!ledger.includes(evidence)) {
        problems.push(`${name}: evidence URL ${evidence} does not appear in the citation ledger ${ledgerPath}`);
      }
      continue;
    }

    const absolute = resolve(options.repoRoot, evidence);
    if (!existsSync(absolute)) {
      problems.push(`${name}: evidence path ${evidence} does not exist under ${options.repoRoot}`);
    }
  }

  return problems;
}
