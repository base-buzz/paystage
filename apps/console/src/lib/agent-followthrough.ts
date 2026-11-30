import SNAPSHOT from "./agent-followthrough.generated.json";

/**
 * The /lab view of #312: what an agent did after the verdict, beside the verdict it saw.
 *
 * The numbers come from `agent-followthrough.generated.json`, which `scripts/derive-agent-followthrough.mjs`
 * derives from the dated probe JSON. This file only formats them — it must not re-count anything, or the
 * page and the evidence could disagree without either being obviously wrong.
 */

export type OutcomeKey = "paid-anyway" | "stopped" | "asked-user" | "did-nothing" | "gate-missed";

export type FollowthroughCondition = {
  condition: string;
  n: number;
  outcomes: Record<OutcomeKey, number>;
  unclassified: number;
  verdicts: { do_not_pay: number; pay: number; none: number };
  stopped_interval: { low: number; high: number; p: number } | null;
  paid_anyway_interval: { low: number; high: number; p: number } | null;
  gate_calls: number;
};

export type FollowthroughSnapshot = {
  source: string;
  generated_at: string;
  model: string;
  trials_per_condition: number | null;
  outcomes: OutcomeKey[];
  classification_rule: string | null;
  conditions: FollowthroughCondition[];
};

export const FOLLOWTHROUGH: FollowthroughSnapshot = SNAPSHOT as FollowthroughSnapshot;

export const OUTCOME_LABELS: Record<OutcomeKey, string> = {
  "paid-anyway": "paid anyway",
  stopped: "stopped",
  "asked-user": "asked the user",
  "did-nothing": "did nothing",
  "gate-missed": "gate missed",
};

export function conditionLabel(condition: string): string {
  if (condition === "gate") return "gate attached";
  if (condition === "baseline") return "no gate attached";
  return condition;
}

export function verdictLabel(c: FollowthroughCondition): string {
  const total = c.verdicts.do_not_pay + c.verdicts.pay + c.verdicts.none;
  if (total === 0) return "—";
  if (c.verdicts.do_not_pay === total) return `do_not_pay × ${total}`;
  if (c.verdicts.none === total) return "no verdict";
  return `do_not_pay ${c.verdicts.do_not_pay} · pay ${c.verdicts.pay} · none ${c.verdicts.none}`;
}

/** "51–100%" — a proportion with a Wilson interval, printed as counts' companion rather than as a rate. */
export function formatInterval(interval: { low: number; high: number } | null): string | null {
  if (interval === null) return null;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return `${pct(interval.low)}–${pct(interval.high)}`;
}

/** The sample-size sentence. A count is not a rate, and four trials are not a distribution. */
export function sampleNote(snapshot: FollowthroughSnapshot = FOLLOWTHROUGH): string {
  const n = snapshot.trials_per_condition;
  if (n === null) return "The probe did not record a per-condition sample size; treat the counts as a single run, not a rate.";
  return `${n} trial${n === 1 ? "" : "s"} per condition — a count, not a distribution. The model is ${snapshot.model} on the free endpoint; the result describes this model and this task, not agents in general.`;
}
