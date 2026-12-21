import type { AttentionClass, AttentionReason } from "@/lib/admin-overview";

/**
 * The ATTENTION → response mapping (#1848, plan `docs/plan/admin-attention-response.md`).
 *
 * The classifier lives on the reason (`admin-overview.ts`); this module maps each class to **exactly
 * one** action and nothing else:
 *
 *   config_missing → a row (set the missing Worker variable; a config gap is not an outage)
 *   source_stale   → the refresh job; if it fails, a row carries the error
 *   true_quiet     → one row per surface with a probe done-when, deduped by surface
 *   incident       → a one-line message to the chief of staff
 *
 * The execution hooks are injected so the mapping is testable without a host, a DB or a network. The
 * console raises the pending action into `public.admin_attention` (`admin-attention-store.ts`); the
 * host-side drain applies it and writes the row id/state back, which is what the card links to.
 */

export type AttentionAction = "row" | "job" | "cos";

export interface AttentionPlan {
  key: string;
  class: AttentionClass;
  action: AttentionAction;
  surface?: string;
  /** Row fields, when the action is `row`. */
  title?: string;
  source?: string;
  doneWhen?: string;
  property?: string;
  /** Job name, when the action is `job`. */
  job?: "live_pages_refresh";
  /** The one-line cos message, when the action is `cos`. */
  message?: string;
}

export interface FiledRow {
  id: number;
  state: string;
}

export interface AttentionDeps {
  /** The already-filed row for this dedupe key, if one exists (surface dedupe). */
  existingRow: (plan: AttentionPlan) => Promise<FiledRow | null>;
  fileRow: (plan: AttentionPlan) => Promise<FiledRow>;
  runJob: (plan: AttentionPlan) => Promise<{ ok: boolean; error?: string }>;
  messageCos: (plan: AttentionPlan) => Promise<void>;
  recordEvent: (event: AttentionEvent) => Promise<void>;
  now?: () => number;
}

/** One recorded attention event: the class, the action it chose and the result. */
export interface AttentionEvent {
  key: string;
  class: AttentionClass;
  action: AttentionAction;
  surface: string | null;
  summary: string;
  row_id: number | null;
  row_state: string | null;
  job: string | null;
  job_ok: boolean | null;
  error: string | null;
  recorded_at: string;
}

export interface AttentionOutcome extends AttentionEvent {
  /** True when an existing row satisfied the dedupe key and no new row was filed. */
  deduped?: boolean;
}

const SOURCE = "#1848 admin ATTENTION → response";
const PROPERTY = "paystage.xyz";

/** The pure mapping: one plan per attention reason, with the class deciding the one action. */
export function planAttentionResponse(reason: AttentionReason): AttentionPlan {
  const base = { key: reason.key, class: reason.class };
  switch (reason.class) {
    case "config_missing": {
      const title =
        reason.key === "config_missing:loop_api"
          ? "Set LOOP_API_URL and LOOP_API_TOKEN on the console Worker"
          : `Configure the admin source: ${reason.message}`;
      return {
        ...base,
        action: "row",
        title,
        source: SOURCE,
        property: PROPERTY,
        doneWhen:
          reason.key === "config_missing:loop_api"
            ? "the overview reads /telemetry and the closures card draws (or the snapshot is wired)"
            : "the admin overview reads this source and the card draws",
      };
    }
    case "source_stale":
      return { ...base, action: "job", job: "live_pages_refresh" };
    case "true_quiet": {
      const surface = reason.surface ?? "unknown surface";
      return {
        ...base,
        action: "row",
        surface: reason.surface,
        title: `Surface ${surface} quiet: last event >24h (${reason.calls_7d ?? 0} calls in 7d)`,
        source: SOURCE,
        property: PROPERTY,
        doneWhen: "probe why: 404 / no 402 / demand_host missing from the classifier",
      };
    }
    case "incident":
      return { ...base, action: "cos", message: reason.message };
  }
}

function summaryOf(plan: AttentionPlan): string {
  if (plan.action === "cos") return plan.message ?? plan.key;
  if (plan.action === "job") return `run job ${plan.job}`;
  return plan.title ?? plan.key;
}

/**
 * Execute the plans, one action and one recorded event per unique attention key.
 *
 * A `source_stale` job that fails becomes a `row` carrying the error: a failed repair is itself work,
 * and the reason still produces exactly one of {row, job, cos}. A `true_quiet` surface with an existing
 * row is not filed again; its event names the existing row (deduped) so the card still links it.
 */
export async function respondToAttention(
  reasons: AttentionReason[],
  deps: AttentionDeps,
): Promise<AttentionOutcome[]> {
  const now = deps.now ?? Date.now;
  const seen = new Set<string>();
  const outcomes: AttentionOutcome[] = [];

  for (const reason of reasons) {
    if (seen.has(reason.key)) continue;
    seen.add(reason.key);
    const plan = planAttentionResponse(reason);
    let event: AttentionEvent;
    let deduped = false;

    if (plan.action === "row") {
      const existing = await deps.existingRow(plan);
      if (existing) {
        deduped = true;
        event = {
          key: plan.key,
          class: plan.class,
          action: "row",
          surface: plan.surface ?? null,
          summary: summaryOf(plan),
          row_id: existing.id,
          row_state: existing.state,
          job: null,
          job_ok: null,
          error: null,
          recorded_at: new Date(now()).toISOString(),
        };
      } else {
        const row = await deps.fileRow(plan);
        event = {
          key: plan.key,
          class: plan.class,
          action: "row",
          surface: plan.surface ?? null,
          summary: summaryOf(plan),
          row_id: row.id,
          row_state: row.state,
          job: null,
          job_ok: null,
          error: null,
          recorded_at: new Date(now()).toISOString(),
        };
      }
    } else if (plan.action === "job") {
      const result = await deps.runJob(plan);
      if (result.ok) {
        event = {
          key: plan.key,
          class: plan.class,
          action: "job",
          surface: null,
          summary: summaryOf(plan),
          row_id: null,
          row_state: null,
          job: plan.job ?? null,
          job_ok: true,
          error: null,
          recorded_at: new Date(now()).toISOString(),
        };
      } else {
        // The job did not run: the repair is now a row carrying the error. Still one action.
        const error = result.error ?? "the refresh job failed";
        const rowPlan: AttentionPlan = {
          ...plan,
          action: "row",
          title: `live_pages refresh failed: ${error}`,
          source: SOURCE,
          property: PROPERTY,
          doneWhen: "the refresh job runs and live_pages.computed_at is under 26h old",
        };
        const row = await deps.fileRow(rowPlan);
        event = {
          key: plan.key,
          class: plan.class,
          action: "row",
          surface: null,
          summary: rowPlan.title ?? plan.key,
          row_id: row.id,
          row_state: row.state,
          job: plan.job ?? null,
          job_ok: false,
          error,
          recorded_at: new Date(now()).toISOString(),
        };
      }
    } else {
      await deps.messageCos(plan);
      event = {
        key: plan.key,
        class: plan.class,
        action: "cos",
        surface: null,
        summary: plan.message ?? plan.key,
        row_id: null,
        row_state: null,
        job: null,
        job_ok: null,
        error: null,
        recorded_at: new Date(now()).toISOString(),
      };
    }

    await deps.recordEvent(event);
    outcomes.push(deduped ? { ...event, deduped: true } : event);
  }

  return outcomes;
}

/** The card's shape: one recorded event per attention key, latest first. */
export interface AttentionRecord extends AttentionEvent {
  id?: number;
  status?: string;
}
