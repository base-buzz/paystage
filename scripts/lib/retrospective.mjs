/**
 * The process-retrospective shape, shared by five processes (#1207).
 *
 * One template, read a process's own log, classify each event by cause, count causes, and emit at most two proposed
 * rows — each one carrying the count that justified it. The retrospective is **read-only**: it never merges, never
 * pushes, never edits the queue, and never writes a file. Its output is a row proposal, not a commit.
 *
 * ## The recursion guard
 *
 * A self-improving lane may propose changes to a process's **inputs** — which files a lane may touch, how fixtures
 * are named, when a rebase happens, which probe shapes are tried. It may **not** change the **criteria** it is
 * judged by: the acceptance suite, the conflict policy, the review bar, or the definition of done. An improver that
 * can edit its own success test will always pass. Those criteria stay with the CoS and the operator.
 *
 * ## The five processes, one shape
 *
 * | process | reads | classifies |
 * |---|---|---|
 * | `merge` | `merge-queue-events.jsonl` (one row per pop) | conflict files, stale base, red suite, push failure |
 * | `probe-sweep` | probe/sweep run log | which request shape produced a null |
 * | `research-loop` | research loop log | subjects that produced no row or no startable row |
 * | `listings-release` | listings/release log | drift causes |
 * | `row-closure` | row closure log | rows closed without the instrument existing |
 *
 * Each is: read the process's own log, classify by cause, file the cause that repeats, and let the two named
 * owners (CoS and operator) decide the fix.
 */

/** The processes this template serves, in the order the row names them. */
export const PROCESS_NAMES = ["merge", "probe-sweep", "research-loop", "listings-release", "row-closure"];

/**
 * The criteria a retrospective may never change. Kept as patterns so the check can test both a positive and a
 * negative case; a proposal that targets one of these is a guard violation, not a row.
 */
export const CRITERIA_PATTERNS = [
  /(^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/i,
  /(^|\/)(?:test|tests)\//i,
  /^scripts\/check-[^/]+\.mjs$/,
  /^scripts\/ci-local\.mjs$/,
  /^\.github\/workflows\/ci\.ya?ml$/,
];

/** The static statement of the guard, quoted by the runbook and the check. */
export const GUARD = Object.freeze({
  allowed_inputs: [
    "which files a lane may touch",
    "how fixtures are named",
    "when a rebase happens",
    "which probe shapes are tried",
  ],
  forbidden_criteria: [
    "the acceptance suite",
    "the conflict policy",
    "the review bar",
    "the definition of done",
  ],
  owners: ["CoS", "operator"],
  output: "a row, never a commit",
  actions: ["never merges", "never pushes", "never edits the queue"],
});

/** Events older than this window are outside the default weekly report. */
export const DEFAULT_WINDOW_DAYS = 7;

/** Sources above this commit distance from their base are classified as a stale base. */
export const STALE_BASE_COMMITS = 25;

/** At most two rows per run, as the row requires. */
export const MAX_PROPOSALS = 2;

/** A cause has to repeat before it earns a row. */
export const MIN_PROPOSAL_COUNT = 2;

const SUCCESS_OUTCOMES = new Set([
  "merged", "lane_merged", "ok", "success", "filed", "row-filed", "published", "released",
  "closed", "closed-with-instrument", "answered", "started", "answered-with-row",
]);

/** Does this path belong to the acceptance suite or one of the other criteria? */
export function isCriteriaPath(value) {
  const path = String(value ?? "").replace(/^\.\//, "").replace(/\\/g, "/");
  if (!path) return false;
  return CRITERIA_PATTERNS.some((pattern) => pattern.test(path));
}

/**
 * Parse a JSONL file or a JSON array. Blank lines are skipped; a malformed line is returned as an error entry rather
 * than silently dropped, so the report can say how many rows it could not read.
 */
export function parseEvents(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { events: [], badLines: [] };
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return { events: parsed, badLines: [] };
    } catch {
      /* fall through to line parsing so the caller sees the malformed lines */
    }
  }
  const events = [];
  const badLines = [];
  trimmed.split("\n").forEach((line, index) => {
    const raw = line.trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) events.push(...parsed);
      else events.push(parsed);
    } catch {
      badLines.push({ line: index + 1, text: raw.slice(0, 120) });
    }
  });
  return { events, badLines };
}

/** `loop.events` carries `reason` as JSONB or as a JSON string depending on the export path; normalise both. */
function reasonOf(event) {
  if (!event || typeof event !== "object") return {};
  const raw = event.reason;
  if (raw && typeof raw === "object") return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : { why: raw };
    } catch {
      return { why: raw };
    }
  }
  return {};
}

/** The timestamp an event carries, across the merge log and the four generic logs. */
export function eventTime(event) {
  const raw = event?.at ?? event?.created_at ?? event?.timestamp ?? event?.ts ?? event?.time ?? null;
  if (!raw) return null;
  const time = Date.parse(raw);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

/**
 * Keep only the events inside the report window. Default is the last seven days — the weekly cadence. An event with
 * no readable timestamp cannot be placed in a week; it is counted separately as `undated` rather than silently
 * admitted into the window.
 */
export function filterWindow(events, { now = new Date(), days = DEFAULT_WINDOW_DAYS, since = null, until = null } = {}) {
  const untilMs = until ? Date.parse(until) : (now instanceof Date ? now.getTime() : Date.parse(now));
  const sinceMs = since ? Date.parse(since) : untilMs - days * 86_400_000;
  const kept = [];
  const undated = [];
  for (const event of events) {
    const time = eventTime(event);
    if (!time) {
      undated.push(event);
      continue;
    }
    const ms = Date.parse(time);
    if (ms >= sinceMs && ms <= untilMs) kept.push(event);
  }
  return {
    events: kept,
    undated,
    since: new Date(sinceMs).toISOString(),
    until: new Date(untilMs).toISOString(),
    days,
  };
}

function uniqueCauses(list) {
  const seen = new Set();
  const out = [];
  for (const entry of list) {
    const cause = String(entry?.cause ?? "").trim();
    if (!cause || seen.has(cause)) continue;
    seen.add(cause);
    out.push({ ...entry, cause });
  }
  return out;
}

/** The merge log is `bin/merge-queue.mjs`'s event shape; `loop.events` rows share it. */
export function classifyMergeEvent(event) {
  const reason = reasonOf(event);
  const outcome = String(event?.outcome ?? "");
  const why = String(reason.why ?? event?.why ?? "");
  const causes = [];

  if (outcome === "lane_merged" || why === "merged") return [];

  if (/^rebase-conflict/.test(why)) {
    causes.push({ cause: "rebase-conflict" });
    if (why === "rebase-conflict-twice") causes.push({ cause: "killed-after-two-conflicts" });
    const paths = Array.isArray(reason.paths) ? reason.paths : Array.isArray(event?.paths) ? event.paths : [];
    for (const path of new Set(paths.filter((p) => typeof p === "string" && p.trim()))) {
      causes.push({ cause: `conflict-file:${path}`, path });
    }
  } else if (why === "suite-failed") {
    causes.push({ cause: "suite-failed" });
  } else if (why === "push-failed") {
    causes.push({ cause: "push-failed" });
  } else if (why === "stale-base" || why === "stale") {
    causes.push({ cause: "stale-base" });
  } else if (outcome === "lane_killed") {
    causes.push({ cause: "lane-killed" });
  } else if (outcome === "lane_refused") {
    causes.push({ cause: `refused:${why || "unknown"}` });
  } else if (outcome) {
    causes.push({ cause: `unknown:${outcome}` });
  } else {
    causes.push({ cause: "unclassified" });
  }

  const behind = Number(reason.commits_behind ?? event?.commits_behind ?? 0);
  if (Number.isFinite(behind) && behind >= STALE_BASE_COMMITS) causes.push({ cause: "stale-base" });

  return uniqueCauses(causes);
}

function genericCause(process, event) {
  const reason = reasonOf(event);
  const outcome = String(event?.outcome ?? event?.status ?? "");
  const why = String(reason.why ?? event?.why ?? event?.cause ?? "");
  if (!why && event?.ok === true) return null;
  if (!why && event?.success === true) return null;
  if (why && SUCCESS_OUTCOMES.has(why)) return null;
  if (!why && outcome && SUCCESS_OUTCOMES.has(outcome)) return null;

  if (process === "probe-sweep") {
    const shape = event?.null_shape ?? event?.shape ?? reason.null_shape ?? reason.shape;
    if (why) return why;
    if (shape) return `null-shape:${shape}`;
    if (event?.alive === false) return "unreachable";
    if (outcome) return outcome;
    return "unclassified";
  }
  if (process === "research-loop") {
    if (event?.row_filed === false || outcome === "no-row") return "subject-produced-no-row";
    if (event?.startable === false || outcome === "row-not-startable") return "row-not-startable";
    if (why) return why;
    if (outcome) return outcome;
    return "unclassified";
  }
  if (process === "listings-release") {
    if (why) return why;
    if (typeof event?.drift === "string" && event.drift.trim()) return `drift:${event.drift.trim()}`;
    if (event?.drift === true) return "drift";
    if (outcome) return outcome;
    return "unclassified";
  }
  if (process === "row-closure") {
    if (event?.instrument_exists === false || event?.instrument === false) return "closed-without-instrument";
    if (why) return why;
    if (outcome) return outcome;
    return "unclassified";
  }
  if (why) return why;
  if (outcome) return outcome;
  return "unclassified";
}

/** Classify one event for a process; returns an array so one merge conflict can name several paths. */
export function classifyEvent(process, event) {
  if (process === "merge") return classifyMergeEvent(event);
  const cause = genericCause(process, event);
  return cause ? [{ cause }] : [];
}

/** Count causes across the events. Sorted by count descending, then cause name for a stable report. */
export function countCauses(process, events) {
  const counts = new Map();
  for (const event of events) {
    for (const entry of classifyEvent(process, event)) {
      const current = counts.get(entry.cause) ?? { cause: entry.cause, count: 0, paths: new Set() };
      current.count += 1;
      if (entry.path) current.paths.add(entry.path);
      counts.set(entry.cause, current);
    }
  }
  return [...counts.values()]
    .map((entry) => ({
      cause: entry.cause,
      count: entry.count,
      ...(entry.paths.size ? { paths: [...entry.paths].sort() } : {}),
    }))
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause));
}

/** Event outcomes for the merge log's summary line. */
export function mergeSummary(events) {
  let merged = 0;
  let refused = 0;
  let killed = 0;
  for (const event of events) {
    if (event?.outcome === "lane_merged") merged += 1;
    else if (event?.outcome === "lane_refused") refused += 1;
    else if (event?.outcome === "lane_killed") killed += 1;
  }
  return { popped: events.length, merged, refused, killed };
}

const SUGGESTIONS = {
  merge: (cause) => {
    if (cause.startsWith("conflict-file:")) {
      const path = cause.slice("conflict-file:".length);
      if (isCriteriaPath(path)) {
        return {
          title: "Sequence lane edits to a shared acceptance file so it stops conflicting",
          body: `Lanes conflicted on ${path}, which belongs to the acceptance suite. The input change is lane sequencing or fragmenting the authoring workflow; the acceptance suite itself is not relaxed.`,
          inputs: ["lane sequencing", "file ownership by lane"],
        };
      }
      return {
        title: `Stop lanes conflicting on ${path}`,
        body: `Namespace the file, render it from per-lane fragments, or assign it to one lane at a time. The input is how the file is shaped or owned; the conflict policy is unchanged.`,
        inputs: ["file ownership by lane", "per-lane fragments rendered at integration"],
      };
    }
    if (cause === "rebase-conflict") {
      return {
        title: "Shorten the gap between a lane's last commit and its rebase",
        body: "Pop and rebase lanes sooner, or rebase the branch as part of the propose step, so the lane is tested against the code it will land on.",
        inputs: ["when a rebase happens"],
      };
    }
    if (cause === "killed-after-two-conflicts") {
      return {
        title: "Refile or split a lane before its second rebase conflict",
        body: "A lane that conflicts twice is usually too large or too stale; split it or refile it against the current base earlier.",
        inputs: ["when a lane is rebased or refiled"],
      };
    }
    if (cause === "suite-failed") {
      return {
        title: "Run the fast suite inside the lane before it is proposed",
        body: "The merge gate is doing the first run of the suite. Run the same suite at propose time and name the failing check, so a red lane never reaches the queue.",
        inputs: ["pre-propose check timing"],
      };
    }
    if (cause === "push-failed") {
      return {
        title: "Check the merge window and push identity before popping",
        body: "A push failure stops the queue. Check the merge-window holder and the push identity's credentials before the pop, not after the build.",
        inputs: ["merge-window check timing", "push configuration"],
      };
    }
    if (cause === "stale-base") {
      return {
        title: "Rebase stale lanes before they enter the pop",
        body: "A lane far behind its base carries conflicts the queue then has to discover. Rebase at propose time and record the distance in the event.",
        inputs: ["when a rebase happens"],
      };
    }
    return {
      title: `Remove the repeating merge refusal cause \`${cause}\``,
      body: "Classify the refusal in the merge log and change the input that produced it; the refusal criteria stay as they are.",
      inputs: ["merge process inputs"],
    };
  },
  "probe-sweep": (cause) => ({
    title: `Try the alternate probe shapes that avoid \`${cause}\``,
    body: "The sweep recorded the same null-producing shape repeatedly. Try the other request shapes before recording a null, as the R339/R348 lesson showed.",
    inputs: ["which probe shapes are tried"],
  }),
  "research-loop": (cause) => ({
    title: `Tighten the research subject input behind \`${cause}\``,
    body: "Subjects are arriving in a shape that produces no row or no startable row. Change the subject format or the required surface before it enters the queue.",
    inputs: ["subject format", "required surface named before the subject runs"],
  }),
  "listings-release": (cause) => ({
    title: `Derive the release and listing inputs that drift on \`${cause}\``,
    body: "The same drift cause repeated. Generate the listing or release field from one manifest instead of editing it in several places.",
    inputs: ["listing/release generators", "manifest source"],
  }),
  "row-closure": (cause) => ({
    title: `Build the instrument before closing a row that hit \`${cause}\``,
    body: "Rows are closing without the instrument that proves the claim. Put the instrument build ahead of the closure step as a process input, without changing what makes a row done.",
    inputs: ["closure procedure input", "instrument build ordering"],
  }),
};

/** Describe the input-side action a repeating cause suggests. Never a change to the criteria. */
export function suggestionFor(process, cause) {
  const rule = SUGGESTIONS[process] ?? SUGGESTIONS.merge;
  return rule(cause);
}

/**
 * Validate one proposal against the recursion guard. Returns an array of problems; empty means it is a valid
 * row proposal.
 */
export function validateProposal(proposal) {
  const problems = [];
  if (!proposal || typeof proposal !== "object") return ["proposal is not an object"];
  if (typeof proposal.title !== "string" || !proposal.title.trim()) problems.push("proposal has no title");
  if (!Number.isInteger(proposal.count) || proposal.count < MIN_PROPOSAL_COUNT) {
    problems.push(`proposal count must be an integer >= ${MIN_PROPOSAL_COUNT}, got ${proposal.count}`);
  }
  if (proposal.scope !== "inputs") problems.push(`proposal scope must be "inputs", got ${proposal.scope}`);
  if (proposal.touches_criteria !== false) problems.push("proposal must declare touches_criteria: false");
  if (proposal.kind !== "row") problems.push(`proposal kind must be "row", got ${proposal.kind}`);
  for (const target of proposal.proposed_targets ?? []) {
    if (isCriteriaPath(target)) problems.push(`proposal targets a criteria path: ${target}`);
  }
  if (Array.isArray(proposal.owners)) {
    if (typeof proposal.owners[0] !== "string" || typeof proposal.owners[1] !== "string") {
      problems.push("proposal must name two owners: CoS and operator");
    }
  } else {
    problems.push("proposal must name two owners: CoS and operator");
  }
  if (!/count[\s:]+[0-9]+/i.test(proposal.count_text ?? "") && !/\bcount\b.*[0-9]+/i.test(proposal.body ?? "")) {
    problems.push("proposal body does not carry the numeric count that justified it");
  }
  if (/\b(remove|relax|disable|skip|delete)\b[^.]*\b(test|suite|check|criteria|policy)\b/i.test(proposal.body ?? "")) {
    problems.push("proposal text reads as a change to the criteria");
  }
  return problems;
}

export function validateProposals(proposals) {
  const problems = [];
  if (!Array.isArray(proposals)) return ["proposals is not an array"];
  if (proposals.length > MAX_PROPOSALS) problems.push(`${proposals.length} proposals exceed the cap of ${MAX_PROPOSALS}`);
  proposals.forEach((proposal, index) => {
    for (const problem of validateProposal(proposal)) problems.push(`proposal ${index + 1}: ${problem}`);
  });
  return problems;
}

/**
 * Build at most two row proposals from the cause counts. Each carries the count that justified it. A cause seen once
 * is an anecdote, not a row, so it is reported in the cause counts and not proposed.
 */
export function proposeRows(process, causeCounts, { totalEvents, windowDays = DEFAULT_WINDOW_DAYS, max = MAX_PROPOSALS, minCount = MIN_PROPOSAL_COUNT } = {}) {
  const eligible = causeCounts.filter((entry) => entry.count >= minCount).slice(0, max);
  return eligible.map((entry, index) => {
    const suggestion = suggestionFor(process, entry.cause);
    const body =
      `${suggestion.body} Cause: \`${entry.cause}\`. Count: ${entry.count} of ${totalEvents} event(s) in the ` +
      `${windowDays}-day window. Owners: CoS and operator. Changes inputs only — not the acceptance suite, conflict ` +
      `policy, review bar, or definition of done.`;
    const proposal = {
      index: index + 1,
      kind: "row",
      process,
      cause: entry.cause,
      count: entry.count,
      total_events: totalEvents,
      share: totalEvents > 0 ? Number((entry.count / totalEvents).toFixed(4)) : 0,
      title: `${suggestion.title} — cause seen ${entry.count} time(s) in the ${process} log`,
      body,
      count_text: `count: ${entry.count}`,
      owners: [...GUARD.owners],
      scope: "inputs",
      touches_criteria: false,
      proposed_targets: [...suggestion.inputs],
      guard: "inputs only; the CoS and the operator decide the fix",
    };
    return proposal;
  });
}

/**
 * Build the whole report: window, event totals, cause counts, at most two proposals, and any guard escalations.
 * Pure and synchronous so tests can pin the shape without a filesystem or a database.
 */
export function buildReport({
  process = "merge",
  events = [],
  sources = [],
  badLines = [],
  now = new Date(),
  days = DEFAULT_WINDOW_DAYS,
  since = null,
  until = null,
} = {}) {
  if (!PROCESS_NAMES.includes(process)) throw new Error(`unknown retrospective process: ${process}`);
  const window = filterWindow(events, { now, days, since, until });
  const causeCounts = countCauses(process, window.events);
  const total = window.events.length;
  const proposals = proposeRows(process, causeCounts, { totalEvents: total, windowDays: window.days });
  const escalationCauses = causeCounts.filter((entry) =>
    entry.cause.startsWith("conflict-file:") && isCriteriaPath(entry.cause.slice("conflict-file:".length)));
  const escalations = escalationCauses.map((entry) => ({
    cause: entry.cause,
    count: entry.count,
    owner: "CoS and operator",
    note: "the conflict touches the acceptance suite; the suite itself is not changed by the retrospective",
  }));
  const proposalProblems = validateProposals(proposals);
  if (proposalProblems.length) throw new Error(`recursion guard refused the proposals: ${proposalProblems.join("; ")}`);

  return {
    process,
    generated_at: window.until,
    window: {
      days: window.days,
      since: window.since,
      until: window.until,
      events_read: events.length,
      events_in_window: total,
      undated: window.undated.length,
    },
    sources,
    unreadable_lines: badLines,
    ...(process === "merge" ? { summary: mergeSummary(window.events) } : {}),
    cause_counts: causeCounts.map((entry) => ({
      ...entry,
      share: total > 0 ? Number((entry.count / total).toFixed(4)) : 0,
    })),
    proposals,
    escalations,
    guard: {
      ...GUARD,
      proposals_are_rows: true,
      modified_files: [],
    },
  };
}

/** The human report. Counts, not anecdotes; the rows it would file carry their own count. */
export function formatReport(report) {
  const lines = [];
  lines.push(
    `retrospective: ${report.process} · ${report.window.days}d window ${report.window.since} — ${report.window.until} · ` +
    `${report.window.events_in_window} event(s) in window (${report.window.events_read} read` +
    (report.window.undated ? `, ${report.window.undated} undated` : "") + ")",
  );
  if (report.sources?.length) {
    lines.push(`sources: ${report.sources.map((s) => `${s.path} (${s.lines} line(s))`).join(", ")}`);
  } else {
    lines.push("sources: none readable — this is a zero-event week, not a claim that nothing happened");
  }
  if (report.unreadable_lines?.length) {
    lines.push(`unreadable lines: ${report.unreadable_lines.length}`);
  }
  if (report.summary) {
    lines.push(
      `merge log: popped ${report.summary.popped} · merged ${report.summary.merged} · ` +
      `refused ${report.summary.refused} · killed ${report.summary.killed}`,
    );
  }
  lines.push("cause counts:");
  if (report.cause_counts.length === 0) lines.push("  (none)");
  for (const entry of report.cause_counts) {
    lines.push(`  count ${entry.count} · ${entry.cause}${entry.paths?.length ? ` (paths: ${entry.paths.join(", ")})` : ""}`);
  }
  lines.push(`proposed rows (at most ${MAX_PROPOSALS}, each carrying its count):`);
  if (report.proposals.length === 0) lines.push("  (none — no cause repeated enough to justify a row)");
  for (const proposal of report.proposals) {
    lines.push(`  ${proposal.index}. [${proposal.process}] ${proposal.title}`);
    lines.push(`     ${proposal.count_text} · owners: ${proposal.owners.join(" + ")} · changes inputs only`);
  }
  if (report.escalations?.length) {
    lines.push(`escalated to ${GUARD.owners.join(" + ")} (criteria, never edited by the retrospective):`);
    for (const entry of report.escalations) lines.push(`  count ${entry.count} · ${entry.cause}`);
  }
  lines.push(
    `recursion guard: proposes inputs only, never ${GUARD.forbidden_criteria.join(" / ")}; ` +
    `output is a row, never a commit; ${GUARD.actions.join(", ")}.`,
  );
  return lines.join("\n");
}
