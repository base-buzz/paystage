/**
 * The weekly loop series (#1202): reliability and throughput are different claims.
 *
 * A week carries:
 *  - `reliability.daysWithClosure` — how many observed UTC days had at least one closure (the binary per
 *    day, summed). A week with no outage has one every day; an outage day is the day with zero.
 *  - `throughput.closures` and `throughput.closuresPerDay` — the count and its rate over the observed days.
 *  - `merges` and `lanesPushed` — beside the closure count, because a flat closure count with zero merges is
 *    a merge-path problem, not a build problem. The loop store did not record these before 2026-12-07, so
 *    a window with an unmeasured day carries `null` with a note, never a fabricated zero.
 *  - `queue.openRows` and `queue.availableRows` — the queue beside the week's activity.
 *  - `comparison` — whether this week's throughput doubled against the prior week, and by how much.
 *
 * Weeks are 7 consecutive UTC days starting at `seriesStart` (2026-12-02, the first full day after the
 * 2026-12-01 index seed). The final week may be in progress: it records how many days it observed rather
 * than treating pending days as zero.
 *
 * This module is pure: no clock, no network, no filesystem. The generator and the check both call it.
 */

export const SCHEMA = "paystage-loop-series/v1";
export const SOURCE_SCHEMA = "paystage-loop-series-source/v1";
export const WEEK_DAYS = 7;
export const DAY_MS = 86_400_000;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The public sentence the page and the series share. The row says the series must not become a target:
 * a doubling target with a flat merge path produces filler rows.
 */
export const NOT_A_TARGET_SENTENCE =
  "This series reports what happened; it does not set a doubling target.";

const round = (value, digits) => Number(Number(value).toFixed(digits));

/** Parse a `YYYY-MM-DD` UTC date to epoch milliseconds, or null when it is not a real calendar date. */
export function dateMs(value) {
  if (typeof value !== "string" || !DATE_RE.test(value)) return null;
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
}

export function isoDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(value, days) {
  const ms = dateMs(value);
  if (ms === null) throw new Error(`loop-series: ${JSON.stringify(value)} is not a YYYY-MM-DD date`);
  return isoDate(ms + days * DAY_MS);
}

function eachDay(start, end) {
  const from = dateMs(start);
  const to = dateMs(end);
  if (from === null || to === null || to < from) throw new Error(`loop-series: bad day range ${start}..${end}`);
  const days = [];
  for (let at = from; at <= to; at += DAY_MS) days.push(isoDate(at));
  return days;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayLabel(date) {
  const [year, month, day] = date.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** A short, human window label. The label is derived from the dates; it is never typed by hand. */
export function weekLabel(start, end, _complete) {
  const sameMonth = start.slice(0, 7) === end.slice(0, 7);
  const startText = sameMonth ? String(Number(start.slice(8, 10))) : dayLabel(start);
  return `${startText}–${dayLabel(end)}`;
}

function hasNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Derive the full projection from the committed daily source.
 *
 * Throws with a named reason rather than returning a partial series: a missing day, an unreadable date or
 * a missing queue snapshot is a refusal, never a zero.
 */
export function deriveSeries(source) {
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("loop-series: the source is not an object");
  }
  if (source.schema !== SOURCE_SCHEMA) {
    throw new Error(`loop-series: source schema ${JSON.stringify(source.schema)} is not ${SOURCE_SCHEMA}`);
  }
  for (const [label, value] of [
    ["queriedAt", source.queriedAt],
    ["seriesStart", source.seriesStart],
    ["measuredThrough", source.measuredThrough],
  ]) {
    if (typeof value !== "string" || Number.isNaN(Date.parse(dateMs(value) === null ? value : `${value}T00:00:00Z`))) {
      throw new Error(`loop-series: source has no readable \`${label}\``);
    }
  }
  const startMs = dateMs(source.seriesStart);
  const throughMs = dateMs(source.measuredThrough);
  if (startMs === null) throw new Error("loop-series: source.seriesStart is not a YYYY-MM-DD date");
  if (throughMs === null) throw new Error("loop-series: source.measuredThrough is not a YYYY-MM-DD date");
  if (throughMs < startMs) throw new Error("loop-series: measuredThrough predates seriesStart");

  if (!Array.isArray(source.days) || source.days.length === 0) {
    throw new Error("loop-series: source.days is empty, so there is no daily input to group");
  }
  const byDate = new Map();
  for (const day of source.days) {
    if (!day || typeof day !== "object" || dateMs(day.date) === null) {
      throw new Error(`loop-series: source day ${JSON.stringify(day)} has no readable date`);
    }
    if (byDate.has(day.date)) throw new Error(`loop-series: source day ${day.date} appears twice`);
    if (!Number.isInteger(day.closures) || day.closures < 0) {
      throw new Error(`loop-series: ${day.date} closures ${JSON.stringify(day.closures)} is not a non-negative integer`);
    }
    for (const field of ["merges", "lanesPushed"]) {
      if (day[field] !== null && (!Number.isInteger(day[field]) || day[field] < 0)) {
        throw new Error(`loop-series: ${day.date} ${field} ${JSON.stringify(day[field])} is neither null nor a non-negative integer`);
      }
    }
    byDate.set(day.date, day);
  }
  const expectedDays = eachDay(source.seriesStart, source.measuredThrough);
  const missingDays = expectedDays.filter((date) => !byDate.has(date));
  if (missingDays.length > 0) {
    throw new Error(`loop-series: the source is missing day(s) ${missingDays.join(", ")}`);
  }

  if (!Array.isArray(source.queue) || source.queue.length === 0) {
    throw new Error("loop-series: source.queue has no open/available row snapshots");
  }
  const queueByDate = new Map();
  for (const snapshot of source.queue) {
    if (!snapshot || typeof snapshot !== "object" || dateMs(snapshot.date) === null) {
      throw new Error(`loop-series: queue snapshot ${JSON.stringify(snapshot)} has no readable date`);
    }
    if (queueByDate.has(snapshot.date)) throw new Error(`loop-series: queue snapshot ${snapshot.date} appears twice`);
    for (const field of ["openRows", "availableRows"]) {
      if (!Number.isInteger(snapshot[field]) || snapshot[field] < 0) {
        throw new Error(`loop-series: queue snapshot ${snapshot.date} ${field} is not a non-negative integer`);
      }
    }
    if (snapshot.availableRows > snapshot.openRows) {
      throw new Error(`loop-series: queue snapshot ${snapshot.date} says more available (${snapshot.availableRows}) than open (${snapshot.openRows}) rows`);
    }
    queueByDate.set(snapshot.date, snapshot);
  }

  const weeks = [];
  for (let start = source.seriesStart; dateMs(start) <= throughMs; start = addDays(start, WEEK_DAYS)) {
    const end = addDays(start, WEEK_DAYS - 1);
    const lastObserved = dateMs(end) <= throughMs ? end : source.measuredThrough;
    const dates = eachDay(start, lastObserved);
    const observedDays = dates.length;
    const rows = dates.map((date) => byDate.get(date));
    const closures = rows.reduce((sum, row) => sum + row.closures, 0);
    const daysWithClosure = rows.filter((row) => row.closures > 0).length;
    const closuresPerDay = round(closures / observedDays, 2);
    const reliabilityPct = round((100 * daysWithClosure) / observedDays, 1);
    const complete = observedDays === WEEK_DAYS;

    const aggregate = (field) => {
      const values = rows.map((row) => row[field]);
      if (values.some((value) => !hasNumber(value))) return null;
      return values.reduce((sum, value) => sum + value, 0);
    };
    const merges = aggregate("merges");
    const lanesPushed = aggregate("lanesPushed");
    const queue = queueByDate.get(lastObserved);
    if (!queue) {
      throw new Error(`loop-series: the week starting ${start} has no queue snapshot at its last measured day ${lastObserved}`);
    }

    const prior = weeks.length > 0 ? weeks[weeks.length - 1] : null;
    let comparison;
    if (!prior) {
      comparison = {
        priorWeek: null,
        priorClosuresPerDay: null,
        ratio: null,
        changePct: null,
        doubled: null,
        statement: "first week — no prior week",
      };
    } else if (!(prior.throughput.closuresPerDay > 0)) {
      comparison = {
        priorWeek: prior.week,
        priorClosuresPerDay: prior.throughput.closuresPerDay,
        ratio: null,
        changePct: null,
        doubled: null,
        statement: `not comparable — the prior week (${prior.week}) had no closures per day`,
      };
    } else {
      const ratio = round(closuresPerDay / prior.throughput.closuresPerDay, 3);
      const changePct = round((ratio - 1) * 100, 1);
      const doubled = ratio >= 2;
      const signed = `${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}%`;
      comparison = {
        priorWeek: prior.week,
        priorClosuresPerDay: prior.throughput.closuresPerDay,
        ratio,
        changePct,
        doubled,
        statement: `${doubled ? "throughput doubled" : "throughput did not double"}${complete ? "" : " so far"} — ${ratio.toFixed(2)}× the prior week (${signed})`,
      };
    }

    weeks.push({
      schema: SCHEMA,
      week: start,
      label: weekLabel(start, end, complete),
      window: { start, end, days: WEEK_DAYS, observedDays, complete },
      reliability: {
        daysWithClosure,
        observedDays,
        pct: reliabilityPct,
        definition: "a UTC day with at least one closure",
      },
      throughput: {
        closures,
        closuresPerDay,
        definition: "closures divided by observed days",
      },
      merges,
      lanesPushed,
      mergeNote:
        merges === null
          ? "before 2026-12-07, when the loop store began"
          : "closed through the loop gate (loop.items.closed_at)",
      queue: {
        openRows: queue.openRows,
        availableRows: queue.availableRows,
        measuredAt: lastObserved,
        source: typeof queue.source === "string" ? queue.source : null,
      },
      comparison,
    });
  }

  if (weeks.length === 0) throw new Error("loop-series: no weeks were derived from the source");
  const latest = weeks[weeks.length - 1];
  return {
    schema: SCHEMA,
    generatedAt: source.queriedAt,
    seriesStart: source.seriesStart,
    measuredThrough: source.measuredThrough,
    source: {
      file: "loop-series.source.json",
      queriedAt: source.queriedAt,
      timezone: source.timezone ?? "UTC",
      basis: source.basis ?? {},
      query: source.query ?? null,
    },
    definitions: {
      week: "7 consecutive UTC days starting at seriesStart; the last week may be in progress with observedDays < 7",
      reliability: "daysWithClosure = UTC days with at least one closure, over observedDays",
      throughput: "closures per observed day",
      merges: "rows closed through the loop gate (loop.items.closed_at); null where the loop store did not record the window",
      queue: "open and available rows at the last measured day of the window",
    },
    notATarget: NOT_A_TARGET_SENTENCE,
    weeks,
    latest,
  };
}

/** Stable JSONL: one compact object per line, ascending by week. */
export function serialiseJsonl(weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) throw new Error("loop-series: cannot serialise an empty series");
  return `${weeks.map((week) => JSON.stringify(week)).join("\n")}\n`;
}

/** Stable projection JSON. */
export function serialiseProjection(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** Parse a JSONL series text into rows, naming the first unreadable line. */
export function parseJsonl(text) {
  const rows = [];
  for (const [index, line] of String(text ?? "").split("\n").entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch (error) {
      throw new Error(`loop-series: JSONL line ${index + 1} is not JSON — ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return rows;
}

const close = (a, b, tolerance = 0.006) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tolerance;

/**
 * Every structural and arithmetic problem in a series projection. Empty array means valid.
 * This does not check whether a week is missing from the calendar; `missingWeeks` does that.
 */
export function seriesProblems(record) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    return ["the series is not an object"];
  }
  if (record.schema !== SCHEMA) fail(`schema is ${JSON.stringify(record.schema)}, expected ${SCHEMA}`);
  if (dateMs(record.seriesStart) === null) fail("seriesStart is not a readable YYYY-MM-DD date");
  if (dateMs(record.measuredThrough) === null) fail("measuredThrough is not a readable YYYY-MM-DD date");
  if (!Array.isArray(record.weeks) || record.weeks.length === 0) {
    fail("weeks is empty");
    return problems;
  }

  let previous = null;
  for (const [index, week] of record.weeks.entries()) {
    const name = `week ${week?.week ?? `#${index + 1}`}`;
    if (!week || typeof week !== "object") {
      fail(`${name} is not an object`);
      continue;
    }
    if (week.schema !== SCHEMA) fail(`${name}: schema is ${JSON.stringify(week.schema)}`);
    if (dateMs(week.week) === null) fail(`${name}: week key is not a date`);
    const window = week.window;
    if (!window || typeof window !== "object") {
      fail(`${name}: missing window`);
      continue;
    }
    if (week.week !== window.start) fail(`${name}: week key ${JSON.stringify(week.week)} does not equal window.start ${JSON.stringify(window.start)}`);
    if (dateMs(window.start) === null || dateMs(window.end) === null) {
      fail(`${name}: window dates are not readable`);
      continue;
    }
    if (addDays(window.start, WEEK_DAYS - 1) !== window.end) {
      fail(`${name}: window ${window.start}..${window.end} is not a 7-day window`);
    }
    if (window.days !== WEEK_DAYS) fail(`${name}: window.days is ${JSON.stringify(window.days)}, expected ${WEEK_DAYS}`);
    if (!Number.isInteger(window.observedDays) || window.observedDays < 1 || window.observedDays > WEEK_DAYS) {
      fail(`${name}: observedDays ${JSON.stringify(window.observedDays)} is outside 1..${WEEK_DAYS}`);
    }
    if (window.complete !== (window.observedDays === WEEK_DAYS)) {
      fail(`${name}: complete=${JSON.stringify(window.complete)} disagrees with observedDays=${JSON.stringify(window.observedDays)}`);
    }
    if (previous) {
      if (!(String(week.week) > String(previous.week))) fail(`${name}: weeks are not strictly ascending after ${previous.week}`);
      if (window.start !== addDays(previous.window.end, 1)) {
        fail(`${name}: window starts ${window.start}, leaving a gap after ${previous.window.end}`);
      }
    } else if (record.seriesStart && window.start !== record.seriesStart) {
      fail(`${name}: the first week starts ${window.start}, not at seriesStart ${record.seriesStart}`);
    }

    const reliability = week.reliability;
    const throughput = week.throughput;
    if (!reliability || typeof reliability !== "object") fail(`${name}: missing reliability block`);
    if (!throughput || typeof throughput !== "object") fail(`${name}: missing throughput block`);
    if (reliability && throughput && Number.isInteger(window.observedDays)) {
      const d = reliability.daysWithClosure;
      const closures = throughput.closures;
      if (!Number.isInteger(d) || d < 0 || d > window.observedDays) {
        fail(`${name}: daysWithClosure ${JSON.stringify(d)} is outside 0..${window.observedDays}`);
      }
      if (!Number.isInteger(closures) || closures < 0) {
        fail(`${name}: closures ${JSON.stringify(closures)} is not a non-negative integer`);
      }
      if (Number.isInteger(d) && Number.isInteger(closures)) {
        if (closures > 0 && d === 0) fail(`${name}: closures is ${closures} while daysWithClosure is 0`);
        if (closures === 0 && d > 0) fail(`${name}: daysWithClosure is ${d} while closures is 0`);
        if (d > closures) fail(`${name}: daysWithClosure ${d} cannot exceed closures ${closures} (more than one closure per day at most)`);
      }
      const expectedRate = round(closures / window.observedDays, 2);
      if (!close(throughput.closuresPerDay, expectedRate)) {
        fail(`${name}: closuresPerDay ${JSON.stringify(throughput.closuresPerDay)} does not re-derive from ${JSON.stringify(closures)}/${window.observedDays} = ${expectedRate}`);
      }
      const expectedPct = round((100 * d) / window.observedDays, 1);
      if (!close(reliability.pct, expectedPct, 0.06)) {
        fail(`${name}: reliability.pct ${JSON.stringify(reliability.pct)} does not re-derive as ${expectedPct}`);
      }
    }

    if (week.merges !== null && (!Number.isInteger(week.merges) || week.merges < 0)) {
      fail(`${name}: merges ${JSON.stringify(week.merges)} is neither null nor a non-negative integer`);
    }
    if (typeof week.merges === "number" && typeof throughput?.closures === "number" && week.merges > throughput.closures) {
      fail(`${name}: merges ${week.merges} exceeds closures ${throughput.closures}`);
    }
    if (week.lanesPushed !== null && (!Number.isInteger(week.lanesPushed) || week.lanesPushed < 0)) {
      fail(`${name}: lanesPushed ${JSON.stringify(week.lanesPushed)} is neither null nor a non-negative integer`);
    }
    if (week.merges === null && !/(not measured|before 2026-12-07)/i.test(String(week.mergeNote ?? ""))) {
      fail(`${name}: merges is null without a note saying why it was not measured`);
    }

    const queue = week.queue;
    if (!queue || typeof queue !== "object") fail(`${name}: missing queue block`);
    else {
      if (!Number.isInteger(queue.openRows) || queue.openRows < 0) fail(`${name}: openRows ${JSON.stringify(queue.openRows)} is not a non-negative integer`);
      if (!Number.isInteger(queue.availableRows) || queue.availableRows < 0) fail(`${name}: availableRows ${JSON.stringify(queue.availableRows)} is not a non-negative integer`);
      if (Number.isInteger(queue.openRows) && Number.isInteger(queue.availableRows) && queue.availableRows > queue.openRows) {
        fail(`${name}: availableRows ${queue.availableRows} exceeds openRows ${queue.openRows}`);
      }
      if (dateMs(queue.measuredAt) === null) fail(`${name}: queue has no readable measuredAt`);
      else if (dateMs(window.start) !== null && dateMs(window.end) !== null) {
        if (queue.measuredAt < window.start || queue.measuredAt > window.end) {
          fail(`${name}: queue.measuredAt ${queue.measuredAt} is outside the window ${window.start}..${window.end}`);
        }
      }
    }

    const comparison = week.comparison;
    if (!comparison || typeof comparison !== "object") {
      fail(`${name}: missing comparison block`);
    } else if (!previous) {
      if (comparison.priorWeek !== null || comparison.doubled !== null || comparison.ratio !== null) {
        fail(`${name}: the first week cannot compare against a prior week`);
      }
      if (!/first week/i.test(String(comparison.statement ?? ""))) fail(`${name}: no statement that this is the first week`);
    } else {
      if (comparison.priorWeek !== previous.week) fail(`${name}: priorWeek ${JSON.stringify(comparison.priorWeek)} is not ${previous.week}`);
      const priorRate = previous.throughput?.closuresPerDay;
      if (!close(comparison.priorClosuresPerDay, priorRate)) {
        fail(`${name}: priorClosuresPerDay ${JSON.stringify(comparison.priorClosuresPerDay)} is not the prior week's ${JSON.stringify(priorRate)}`);
      }
      if (typeof priorRate === "number" && priorRate > 0 && typeof throughput?.closuresPerDay === "number") {
        const ratio = round(throughput.closuresPerDay / priorRate, 3);
        const changePct = round((ratio - 1) * 100, 1);
        const doubled = ratio >= 2;
        if (!close(comparison.ratio, ratio, 0.0015)) fail(`${name}: ratio ${JSON.stringify(comparison.ratio)} does not re-derive as ${ratio}`);
        if (!close(comparison.changePct, changePct, 0.06)) fail(`${name}: changePct ${JSON.stringify(comparison.changePct)} does not re-derive as ${changePct}`);
        if (comparison.doubled !== doubled) fail(`${name}: doubled=${JSON.stringify(comparison.doubled)} disagrees with ratio ${ratio}`);
        if (typeof comparison.ratio === "number" && comparison.doubled !== (comparison.ratio >= 2)) {
          fail(`${name}: doubled=${JSON.stringify(comparison.doubled)} disagrees with the published ratio ${comparison.ratio}`);
        }
        const statement = String(comparison.statement ?? "");
        if (!new RegExp(doubled ? "throughput doubled" : "throughput did not double").test(statement)) {
          fail(`${name}: the statement does not say whether throughput doubled`);
        }
        if (!statement.includes(ratio.toFixed(2))) fail(`${name}: the statement does not state the multiple ${ratio.toFixed(2)}×`);
        if (!statement.includes(`${changePct >= 0 ? "+" : ""}${changePct.toFixed(1)}%`)) fail(`${name}: the statement does not state the change ${changePct.toFixed(1)}%`);
      }
    }
    previous = week;
  }

  const last = record.weeks[record.weeks.length - 1];
  if (last && record.measuredThrough) {
    const observedLast = addDays(last.window.start, last.window.observedDays - 1);
    if (observedLast !== record.measuredThrough) {
      fail(`measuredThrough is ${record.measuredThrough} but the last week observes through ${observedLast}`);
    }
    if (dateMs(record.measuredThrough) < dateMs(last.window.start) || dateMs(record.measuredThrough) > dateMs(last.window.end)) {
      fail(`measuredThrough ${record.measuredThrough} is outside the last week ${last.window.start}..${last.window.end}`);
    }
  }
  if (record.latest) {
    if (JSON.stringify(record.latest) !== JSON.stringify(last)) fail("latest is not the last row of weeks");
  } else if (record.latest !== undefined) {
    fail("latest is present but empty");
  }
  if (record.notATarget !== NOT_A_TARGET_SENTENCE) fail("the series does not carry the not-a-target sentence");
  return problems;
}

/**
 * Weeks that should have an entry through `asOf` (inclusive) and do not.
 *
 * A 7-day window is expected once its start is on or before `asOf`. `asOf` defaults to the series' own
 * `measuredThrough`, so the static check is deterministic and cannot rot with the calendar; a caller that
 * wants "through today" passes `--as-of YYYY-MM-DD` or today's date explicitly.
 */
export function missingWeeks(record, asOf = record?.measuredThrough) {
  if (!record || dateMs(record.seriesStart) === null || dateMs(asOf) === null) {
    return [{ weekStart: String(record?.seriesStart ?? "?"), weekEnd: "?", reason: "the series or the as-of date is unreadable" }];
  }
  const present = new Set((Array.isArray(record.weeks) ? record.weeks : []).map((week) => week?.window?.start ?? week?.week));
  const missing = [];
  const limit = dateMs(asOf);
  for (let start = record.seriesStart; dateMs(start) <= limit; start = addDays(start, WEEK_DAYS)) {
    if (!present.has(start)) missing.push({ weekStart: start, weekEnd: addDays(start, WEEK_DAYS - 1), reason: "no entry for this week" });
  }
  return missing;
}
