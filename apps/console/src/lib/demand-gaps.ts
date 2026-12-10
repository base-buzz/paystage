/**
 * The three capabilities agents ask for that nothing in the catalogue sells (#967).
 *
 * **This module is the page's honesty gate, not its decoration.** A capability may only appear if it carries a demand
 * observation with a class, a source and a date; the class is one of `measured`, `quoted` or `anecdotal`, and the page
 * renders that word next to the claim rather than in a footnote. `validateDemandGap` fails on a missing field, on a
 * source that is neither a URL nor a committed path, and on an entry that calls itself `measured` without a count.
 *
 * **Why the demand side is quoted, not measured.** There is no committed per-request demand capture in this repo. The
 * only demand-side read of `events` is r155 (2026-12-06): 22,754 rows, 22,749 with `demand_host` null, 5 with a host and
 * 2 distinct hosts. #921 added the free-path writer on 2026-12-09, but no capture from it has been committed. So the
 * page states that absence in `DEMAND_CAPTURE` and labels every entry with the strongest class it can defend.
 *
 * **Why the supply side is a name scan.** The committed catalogue artefacts carry host, advertised name and path — not
 * a description of what each endpoint does. The count therefore says "no listed endpoint advertises this by name", and
 * the limitation travels with it on the page. A zero is never printed as "nobody sells it" without that sentence.
 */
import generated from "@/lib/demand-gaps.generated.json";

/** The only three classes this page accepts. A fourth would be an unlabelled claim. */
export const EVIDENCE_CLASSES = ["measured", "quoted", "anecdotal"] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export interface DemandGapSupply {
  id: string;
  label: string;
  date: string;
  source: string;
  total: number;
  matched: number;
}

export interface DemandGapEntry {
  id: string;
  capability: string;
  whoAsks: string;
  evidenceClass: EvidenceClass | string;
  evidence: string;
  source: string;
  sourceDate: string;
  readDate: string;
  supplyClaim: string;
  supplyTerms: string[];
  supply: DemandGapSupply[];
  /** Present only on a `measured` entry: the count the class promises. */
  measuredCount?: number;
}

export interface DemandCapture {
  headline: string;
  statement: string;
  measured: {
    events: number;
    demandHostNull: number;
    demandHostSet: number;
    distinctHosts: number;
    detail: string;
    source: string;
    sourceLabel: string;
    date: string;
  };
  sources: { label: string; path: string; date: string }[];
}

export interface DemandGapSnapshot {
  schema: string;
  generatedAt: string;
  method: { scan: string; limitation: string };
  capture: DemandCapture;
  entries: DemandGapEntry[];
}

export const DEMAND_GAPS = generated as DemandGapSnapshot;
export const DEMAND_CAPTURE: DemandCapture = DEMAND_GAPS.capture;
export const DEMAND_GAP_METHOD = DEMAND_GAPS.method;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Every reason an entry must not be published. Empty means the entry may render.
 *
 * The `anecdotal`/`measured` split is enforced here rather than trusted from the JSON: an entry that says `measured`
 * must carry a count from a named source, because that is the one claim a reader is entitled to check against an
 * artefact. Our entries are `quoted`; the negative fixtures in `tests/demand-gaps.test.ts` prove this catches a label
 * silently upgraded to `measured`.
 */
export function validateDemandGap(entry: Partial<DemandGapEntry>, supported: readonly string[] = EVIDENCE_CLASSES): string[] {
  const problems: string[] = [];
  const id = nonEmpty(entry.id) ? entry.id : "(unnamed)";

  for (const field of ["capability", "whoAsks", "evidence", "supplyClaim"] as const) {
    if (!nonEmpty(entry[field])) problems.push(`${id}: ${field} is empty`);
  }
  if (!nonEmpty(entry.source)) {
    problems.push(`${id}: source is empty`);
  } else if (!/^https?:\/\//.test(entry.source) && !/\.(json|jsonl|md|ts|tsx|mjs)$/.test(entry.source)) {
    problems.push(`${id}: source ${JSON.stringify(entry.source)} is neither an http(s) URL nor a committed artefact path`);
  }
  if (!nonEmpty(entry.sourceDate) || !ISO_DATE.test(entry.sourceDate)) problems.push(`${id}: sourceDate is not YYYY-MM-DD`);
  if (!nonEmpty(entry.readDate) || !ISO_DATE.test(entry.readDate)) problems.push(`${id}: readDate is not YYYY-MM-DD`);
  if (nonEmpty(entry.sourceDate) && nonEmpty(entry.readDate) && ISO_DATE.test(entry.sourceDate) && ISO_DATE.test(entry.readDate)) {
    if (entry.sourceDate > entry.readDate) problems.push(`${id}: sourceDate ${entry.sourceDate} is after readDate ${entry.readDate}`);
  }

  const evidenceClass = typeof entry.evidenceClass === "string" ? entry.evidenceClass : "";
  if (!supported.includes(evidenceClass)) {
    problems.push(
      `${id}: evidenceClass ${entry.evidenceClass === undefined ? "undefined" : JSON.stringify(entry.evidenceClass)} is not one of ${supported.join(" | ")}`,
    );
  }
  /**
   * The class is a promise about the evidence. `measured` without a count is an anecdote wearing a measurement's name;
   * `anecdotal` with a count is a measurement downgraded until it cannot be checked. Both are refused here.
   */
  if (evidenceClass === "measured" && !Number.isInteger(entry.measuredCount)) {
    problems.push(`${id}: evidenceClass is measured but no measuredCount is carried`);
  }
  if (evidenceClass === "anecdotal" && entry.measuredCount !== undefined) {
    problems.push(`${id}: evidenceClass is anecdotal but a measuredCount is carried; label it measured or drop the count`);
  }

  if (!Array.isArray(entry.supply) || entry.supply.length === 0) {
    problems.push(`${id}: supply scan is missing`);
  } else {
    for (const scan of entry.supply) {
      if (!Number.isInteger(scan.total) || scan.total <= 0) problems.push(`${id}: supply ${scan.id} has no positive population`);
      if (!Number.isInteger(scan.matched) || scan.matched < 0) problems.push(`${id}: supply ${scan.id} has no match count`);
      if (Number.isInteger(scan.total) && Number.isInteger(scan.matched) && scan.matched > scan.total) {
        problems.push(`${id}: supply ${scan.id} matched more rows than its population`);
      }
      if (!nonEmpty(scan.source)) problems.push(`${id}: supply ${scan.id} has no source`);
      if (!nonEmpty(scan.date) || !ISO_DATE.test(scan.date)) problems.push(`${id}: supply ${scan.id} has no capture date`);
    }
  }

  if (!Array.isArray(entry.supplyTerms) || entry.supplyTerms.length === 0) problems.push(`${id}: supplyTerms is empty`);

  return problems;
}

/** Every problem across the snapshot. Empty means the section may render as published. */
export function demandGapProblems(snapshot: DemandGapSnapshot = DEMAND_GAPS): string[] {
  const problems: string[] = [];
  if (!nonEmpty(snapshot.capture?.headline) || !nonEmpty(snapshot.capture?.statement)) {
    problems.push("capture: the page does not say that no committed demand capture exists");
  }
  if (!Array.isArray(snapshot.entries) || snapshot.entries.length !== 3) {
    problems.push(`entries: expected exactly three capabilities, found ${snapshot.entries?.length ?? 0}`);
  }
  for (const entry of snapshot.entries ?? []) problems.push(...validateDemandGap(entry));
  return problems;
}

/**
 * The build gate. The section calls this before rendering, so a snapshot with an unlabelled or unsourced entry fails the
 * page instead of publishing a claim the rules forbid. Empty problems means the section may render.
 */
export function assertDemandGapsPublishable(snapshot: DemandGapSnapshot = DEMAND_GAPS): void {
  const problems = demandGapProblems(snapshot);
  if (problems.length > 0) {
    throw new Error(`demand gaps: refusing to publish ${problems.length} problem(s): ${problems.join("; ")}`);
  }
}

function count(value: number): string {
  return value.toLocaleString("en-US");
}

/** The supply half of an entry, built from the counts so no number is retyped in JSX. */
export function supplySentence(entry: DemandGapEntry): string {
  const parts = entry.supply.map(
    (scan) => `${count(scan.matched)} of ${count(scan.total)} ${scan.label} (captured ${scan.date})`,
  );
  return `No ${entry.supplyClaim} in ${parts.join(", ")}.`;
}

/** The rendered class word. A single source of truth, so a test can assert it appears beside the claim. */
export function evidenceLabel(entry: DemandGapEntry): string {
  return entry.evidenceClass;
}

/** True only when an entry carries the field its class promises. Used by the negative fixtures, not to soften render. */
export function isHonestClass(entry: Partial<DemandGapEntry>): boolean {
  if (entry.evidenceClass === "measured") return typeof (entry as { measuredCount?: unknown }).measuredCount === "number";
  if (entry.evidenceClass === "anecdotal") return (entry as { measuredCount?: unknown }).measuredCount === undefined;
  return entry.evidenceClass === "quoted";
}
