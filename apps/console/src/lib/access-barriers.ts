import inputs from "./access-barriers.json";

/**
 * Backlog #972 — the access barrier beside every vertical we sell into.
 *
 * The question this module exists to answer is not "what does the API cost" but "what stands
 * between a buyer and the data". Three things can go wrong on a page like that, and each is made
 * unrenderable here:
 *
 *  1. **a guessed barrier** — a vertical with no established access path rendered as `none`. Every
 *     `none` row must quote a sentence that says no approval is needed, and `gapsFor()` names the
 *     missing proof. A licence that merely says "free" is not enough: the sentence has to state the
 *     access condition, not only the absence of a fee.
 *  2. **a price without a source** — every barrier and every cost carries a URL, the exact sentence
 *     and the date it was read. `assertAccessBarriers()` stops the build on the first gap.
 *  3. **an unpublished price rendered as zero** — a contract-only source stores
 *     `unknown — not stated`, never `0` and never a blank. A paid plan must carry both an amount and
 *     an interval, so "£225" without "per month" cannot render.
 *
 * The barrier describes **consuming** the data. It is not a resale licence: the legal-entity rows
 * can be consumed freely and two of the court rows cannot be resold at all, which is #965's finding
 * and stays on `/catalogue`. A page that let "free to read" imply "free to resell" would be the
 * failure this table is meant to prevent.
 *
 * The facts are stacked from the lanes that already read them — GLEIF, Wisconsin, PACER and Docket
 * Alarm from #965; Companies House, OpenCorporates, CourtListener and Docket Alarm's monthly plan
 * from #966 — and the two `none` proofs were re-read on 2026-12-10 because the earlier lanes quoted
 * the licence, not the access condition.
 */

export const RESEARCH_ID = inputs.researchId;
export const READ_ON = inputs.readOn;
export const BARRIER_NOTE = inputs.barrierNote;

/** The only spelling of an unpublished price. A blank reads as free and a zero is a price nobody stated. */
export const UNKNOWN_COST = "unknown — not stated";

export type Barrier = "none" | "registration" | "manual approval" | "paid plan" | "contract only";
export const BARRIERS: Barrier[] = ["none", "registration", "manual approval", "paid plan", "contract only"];

export type CostKind = "free" | "free-with-registration" | "paid-plan" | "unknown" | "contract-only";
export const COST_KINDS: CostKind[] = ["free", "free-with-registration", "paid-plan", "unknown", "contract-only"];

export type CostLabel = "free" | "free + registration" | "paid plan" | "unknown — no stated cost" | "contract only";
export const COST_LABEL: Record<CostKind, CostLabel> = {
  free: "free",
  "free-with-registration": "free + registration",
  "paid-plan": "paid plan",
  unknown: "unknown — no stated cost",
  "contract-only": "contract only",
};

/** What a sentence is evidence for. A `none` row needs `no-approval`; a paid plan needs `paid-plan`. */
export type Proof =
  | "no-approval"
  | "registration-route"
  | "free-cost"
  | "paid-plan"
  | "contract-only"
  | "approval-unknown";
export const PROOFS: Proof[] = ["no-approval", "registration-route", "free-cost", "paid-plan", "contract-only", "approval-unknown"];

export interface Evidence {
  url: string;
  quote: string;
  readOn: string;
  proves: Proof;
  note?: string;
}

export interface Cost {
  kind: CostKind;
  /** What the reader sees. For an unpublished price this is exactly `unknown — not stated`. */
  text: string;
  /** The amount as the source states it, e.g. `£225` or `$0.10 per page`. Required for a paid plan. */
  amount?: string;
  /** The interval the amount buys, e.g. `per month` or `per document`. Required for a paid plan. */
  interval?: string;
  /** The self-serve route for a free-but-registered source. Required for `free-with-registration`. */
  registrationRoute?: string;
  detail?: string;
}

export interface BarrierRow {
  id: string;
  vertical: string;
  source: string;
  barrier: Barrier;
  cost: Cost;
  evidence: Evidence[];
  note?: string;
}

export interface UnreadSource {
  name: string;
  url: string;
  quote: string;
  readOn: string;
  /** Must begin `not read —`; a source nobody read cannot be assigned a barrier. */
  reason: string;
}

export const ROWS: BarrierRow[] = inputs.rows as BarrierRow[];
export const UNREAD: UnreadSource[] = inputs.unread as UnreadSource[];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTP = /^https?:\/\//;

/**
 * A sentence that proves no approval is needed. It must say the access condition, not merely that the
 * data is good: "free of charge", "no registration", "CC0", "any interested party", "public domain".
 * A quote that only says a price is missing is not this proof.
 */
export const NO_APPROVAL_SENTENCE =
  /\bno (?:licen[cs]e|registration|permission|approval)\b|\bfree of charge\b|\bany interested party\b|\bpublic domain\b|\bCC0\b|\bwithout (?:a )?(?:key|registration|login|account)\b/i;

/** The barrier a row must state, given the cost it carries. One cost kind per barrier. */
const COST_FOR_BARRIER: Record<Barrier, CostKind> = {
  none: "free",
  registration: "free-with-registration",
  "manual approval": "unknown",
  "paid plan": "paid-plan",
  "contract only": "contract-only",
};

function labelOf(row: BarrierRow, index: number): string {
  return row?.id?.trim() ? row.id : `row #${index + 1}`;
}

/** What this row is missing before it may be published. Empty means complete. */
export function gapsFor(row: BarrierRow): string[] {
  const gaps: string[] = [];
  if (!row?.id?.trim()) gaps.push("no id");
  if (!row?.vertical?.trim()) gaps.push("no vertical");
  if (!row?.source?.trim()) gaps.push("no data source");
  if (!BARRIERS.includes(row?.barrier)) gaps.push(`barrier "${row?.barrier}" is not one of ${BARRIERS.join(" / ")}`);

  const cost = row?.cost;
  if (!cost) {
    gaps.push("no cost to hold");
  } else {
    if (!COST_KINDS.includes(cost.kind)) gaps.push(`cost kind "${cost.kind}" is not one of ${COST_KINDS.join(" / ")}`);
    if (!cost.text?.trim()) gaps.push("cost: no text");
  }

  if (!Array.isArray(row?.evidence) || row.evidence.length === 0) {
    gaps.push("no evidence");
  } else {
    for (const [index, evidence] of row.evidence.entries()) {
      const label = `evidence #${index + 1}`;
      if (!evidence?.url?.trim() || !HTTP.test(evidence.url)) gaps.push(`${label}: no source URL`);
      if (!evidence?.quote?.trim()) gaps.push(`${label}: no quoted sentence`);
      if (!evidence?.readOn?.trim() || !ISO_DATE.test(evidence.readOn)) gaps.push(`${label}: no read date`);
      if (!PROOFS.includes(evidence?.proves)) gaps.push(`${label}: proves "${evidence?.proves}" is not a known proof`);
    }
  }

  if (!row || !cost || !BARRIERS.includes(row.barrier)) return gaps;

  const expectedCost = COST_FOR_BARRIER[row.barrier];
  if (cost.kind !== expectedCost) gaps.push(`${row.barrier}: cost kind must be "${expectedCost}", got "${cost.kind}"`);

  const has = (proof: Proof) => row.evidence?.some((evidence) => evidence.proves === proof) === true;
  const noApprovalEvidence = row.evidence?.filter((evidence) => evidence.proves === "no-approval") ?? [];

  if (row.barrier !== "none" && noApprovalEvidence.length > 0) {
    gaps.push(`${row.barrier}: carries a no-approval sentence, which only a none barrier may use`);
  }

  if (row.barrier === "none") {
    if (!has("no-approval")) gaps.push("none: no quoted sentence proving no approval is needed");
    for (const evidence of noApprovalEvidence) {
      if (!NO_APPROVAL_SENTENCE.test(evidence.quote)) {
        gaps.push(`none: the sentence does not state that no approval is needed — "${evidence.quote}"`);
      }
    }
  }

  if (row.barrier === "registration") {
    if (!has("registration-route")) gaps.push("registration: no quoted sentence stating the registration route");
    if (!has("free-cost")) gaps.push("registration: no quoted sentence stating the cost");
    if (!cost.registrationRoute?.trim() || !HTTP.test(cost.registrationRoute)) {
      gaps.push("registration: no registration route URL");
    }
  }

  if (row.barrier === "paid plan") {
    if (!has("paid-plan")) gaps.push("paid plan: no quoted sentence stating the price");
    if (!cost.amount?.trim() || !/\d/.test(cost.amount)) gaps.push("paid plan: no amount");
    if (!cost.interval?.trim()) gaps.push("paid plan: no interval");
  }

  if (row.barrier === "manual approval") {
    if (!has("approval-unknown")) gaps.push("manual approval: no quoted sentence showing the approval gate");
    if (cost.text !== UNKNOWN_COST) gaps.push(`manual approval: cost must read "${UNKNOWN_COST}", got "${cost.text}"`);
  }

  if (row.barrier === "contract only") {
    if (!has("contract-only")) gaps.push("contract only: no quoted sentence showing the contract gate");
    if (cost.text !== UNKNOWN_COST) gaps.push(`contract only: cost must read "${UNKNOWN_COST}", got "${cost.text}"`);
    if (!cost.detail?.trim()) gaps.push("contract only: no detail naming the agreement");
  }

  if (cost.kind === "free" && !/\bfree\b/i.test(cost.text)) gaps.push("free: cost text does not say free");

  return gaps;
}

/** A source nobody could price is listed with the reason, never given a barrier. */
export function gapsForUnread(entry: UnreadSource): string[] {
  const gaps: string[] = [];
  if (!entry?.name?.trim()) gaps.push("no name");
  if (!entry?.url?.trim() || !HTTP.test(entry.url)) gaps.push("no source URL");
  if (!entry?.quote?.trim()) gaps.push("no quoted sentence");
  if (!entry?.readOn?.trim() || !ISO_DATE.test(entry.readOn)) gaps.push("no read date");
  if (!/^not read — \S/.test(entry?.reason?.trim() ?? "")) gaps.push('reason must begin "not read — <why>"');
  return gaps;
}

/** Build-time gate: an incomplete row stops the page rather than publishing an uncheckable barrier. */
export function assertAccessBarriers(rows: BarrierRow[] = ROWS, unread: UnreadSource[] = UNREAD): void {
  const problems = [
    ...rows.flatMap((row, index) => gapsFor(row).map((gap) => `${labelOf(row, index)}: ${gap}`)),
    ...unread.flatMap((entry, index) => gapsForUnread(entry).map((gap) => `unread #${index + 1} (${entry?.name ?? "?"}): ${gap}`)),
  ];
  if (problems.length > 0) {
    throw new Error(`access-barriers: incomplete access row — ${problems.join("; ")}`);
  }
}

export interface BarrierCensusEntry {
  barrier: Barrier;
  rows: number;
  sources: string[];
}

/** Counts are derived from the rows, never typed. A zero is printed as a zero. */
export function barrierCensus(rows: BarrierRow[] = ROWS): BarrierCensusEntry[] {
  return BARRIERS.map((barrier) => {
    const matching = rows.filter((row) => row.barrier === barrier);
    return { barrier, rows: matching.length, sources: matching.map((row) => row.source) };
  });
}

export function verticals(rows: BarrierRow[] = ROWS): string[] {
  return [...new Set(rows.map((row) => row.vertical))];
}

/** The rows in the order the page prints them: by vertical, then by source. */
export function groupedRows(rows: BarrierRow[] = ROWS): { vertical: string; rows: BarrierRow[] }[] {
  return verticals(rows).map((vertical) => ({
    vertical,
    rows: rows.filter((row) => row.vertical === vertical),
  }));
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Every distinct read date on a row, so a row with two reads says both. */
export function readDates(row: BarrierRow): string[] {
  return [...new Set(row.evidence.map((evidence) => evidence.readOn))].sort();
}
