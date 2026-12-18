/**
 * Two-capture arena comparison, filtered to a shared `checkedAt` window.
 *
 * #1123 / R329: a host's `transfers7d` is a seven-day count, and the observatory's `checkedAt` carries the
 * end date of the window the row reports. Comparing two captures' `transfers7d` on a host whose window moved
 * compares two different weeks, so the difference is a period change, not growth. The 730 cheap-tier hosts
 * whose window did not move changed by a median of 0.0% while the 437 that moved changed by +119.0%.
 *
 * The rule enforced here:
 *
 *   - `deltaPct` is emitted only when both captures carry the same non-null `checkedAt` date (UTC YYYY-MM-DD).
 *   - `growthPct` throws on anything else, so a caller cannot quietly derive a growth figure across windows.
 *   - where windows differ the host keeps its counts (`transfers7d` / `previousTransfers7d`) with `deltaPct: null`,
 *     and the output carries the two groups — `window-ended-unchanged` and `window-moved` — with their medians
 *     and populations. `window-unknown` is counted but never given a median change.
 *
 * A capture can mix windows in both directions, so any unfiltered statistic mixes two weeks. Persistence counts
 * (presence, not magnitude) survive, with the caveat that a stale-window host can never read zero transfers —
 * its zero-rate is understated.
 */

export const WINDOW_UNCHANGED = "window-ended-unchanged";
export const WINDOW_MOVED = "window-moved";
export const WINDOW_UNKNOWN = "window-unknown";

const DATE_ONLY = /^(\d{4}-\d{2}-\d{2})/;

const finiteNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);

/** The UTC date of a row's `checkedAt`, or null when the row carries no readable date. */
export function windowDate(row) {
  const value = row?.checkedAt;
  if (typeof value !== "string") return null;
  const match = DATE_ONLY.exec(value.trim());
  return match ? match[1] : null;
}

/** The window relationship between the same host in the baseline and the current capture. */
export function windowState(baselineRow, currentRow) {
  const from = windowDate(baselineRow);
  const to = windowDate(currentRow);
  if (!from || !to) {
    return {
      status: WINDOW_UNKNOWN,
      shared: false,
      from,
      to,
      reason: "checkedAt is missing or unreadable on at least one side",
    };
  }
  if (from === to) {
    return { status: WINDOW_UNCHANGED, shared: true, from, to, reason: null };
  }
  return {
    status: WINDOW_MOVED,
    shared: false,
    from,
    to,
    reason: `checkedAt window moved from ${from} to ${to}`,
  };
}

/** Refuse to treat a difference across differing (or unreadable) windows as a growth figure. */
export function assertSharedWindow(state) {
  if (!state?.shared) {
    const detail = state?.from || state?.to ? `: ${state.from ?? "unknown"} → ${state.to ?? "unknown"}` : "";
    throw new Error(
      `refusing to derive a growth figure across differing checkedAt windows (${state?.status ?? WINDOW_UNKNOWN}${detail})`,
    );
  }
  return state;
}

/**
 * The growth percentage for one host, or null when a percentage has no denominator.
 * Throws when the two captures do not share a `checkedAt` window (`assertSharedWindow`).
 */
export function growthPct(baselineRow, currentRow) {
  const state = assertSharedWindow(windowState(baselineRow, currentRow));
  const before = finiteNumber(baselineRow?.transfers7d);
  const after = finiteNumber(currentRow?.transfers7d);
  if (before === null || after === null || before <= 0) return null;
  return { value: round1(((after - before) / before) * 100), state };
}

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function groupSummary(label, changes) {
  const medianValue = median(changes);
  return {
    label,
    n: changes.length,
    medianPopulation: changes.length,
    medianChangePct: round1(medianValue),
    ...(medianValue === null
      ? { medianReason: "no host in this group has a computable 7-day transfer count in both captures" }
      : {}),
  };
}

/**
 * Build the dated two-capture file from two row arrays.
 *
 * @param {object} input
 * @param {Array<object>} input.baselineRows
 * @param {Array<object>} input.currentRows
 * @param {string} input.from
 * @param {string} input.to
 * @param {{baseline?: string, current?: string}} [input.source]
 * @param {string} [input.generatedAt]
 */
export function buildArenaCapture({ baselineRows, currentRows, from, to, source = {}, generatedAt }) {
  if (!Array.isArray(baselineRows) || !Array.isArray(currentRows)) {
    throw new Error("both sides must carry a row array");
  }

  const previous = new Map();
  for (const row of baselineRows) {
    if (!row?.host) continue;
    const n = finiteNumber(row.transfers7d);
    if (n !== null) previous.set(row.host.toLowerCase(), { row, n });
  }
  const latest = new Map();
  for (const row of currentRows) {
    if (!row?.host) continue;
    const n = finiteNumber(row.transfers7d);
    if (n !== null) latest.set(row.host.toLowerCase(), { row, n });
  }

  const byHost = {};
  const unchangedChanges = [];
  const movedChanges = [];
  let unknownWindow = 0;

  for (const [host, beforeEntry] of previous) {
    const before = beforeEntry.n;
    if (before <= 0) continue; // a change from zero has no percentage; omit rather than print Infinity
    const afterEntry = latest.get(host);
    if (!afterEntry) continue; // no second capture: no delta, not a zero
    const after = afterEntry.n;
    const state = windowState(beforeEntry.row, afterEntry.row);

    let deltaPct = null;
    let change = null;
    if (state.shared) {
      const result = growthPct(beforeEntry.row, afterEntry.row);
      deltaPct = result?.value ?? null;
      change = deltaPct;
    } else if (state.status === WINDOW_MOVED) {
      // The moved group's median is a period change, reported as the group's median, never as a growth figure
      // on a card. Compute the raw difference only for that explicit group median.
      change = round1(((after - before) / before) * 100);
    }

    if (state.status === WINDOW_UNCHANGED) unchangedChanges.push(change);
    else if (state.status === WINDOW_MOVED) movedChanges.push(change);
    else unknownWindow += 1;

    byHost[host] = {
      transfers7d: after,
      previousTransfers7d: before,
      deltaPct,
      windowStatus: state.status,
      sharedWindow: state.shared,
      windowEndedFrom: state.from,
      windowEndedTo: state.to,
      windowReason: state.reason,
    };
  }

  const windowGroups = {
    [WINDOW_UNCHANGED]: groupSummary(WINDOW_UNCHANGED, unchangedChanges),
    [WINDOW_MOVED]: groupSummary(WINDOW_MOVED, movedChanges),
  };

  return {
    generatedAt: generatedAt ?? new Date().toISOString(),
    from,
    to,
    definition:
      "The observatory's 7-day USDC transfers to payout addresses per host, captured on two dates. deltaPct = (to − from) / from × 100, rounded to one decimal, and is emitted only when both captures carry the same checkedAt window end date. A host missing from either capture has no entry; a change from zero is omitted because it has no percentage; a host whose checkedAt window moved or is unreadable keeps its counts but deltaPct is null, never a growth figure.",
    source,
    hosts: Object.keys(byHost).length,
    windowGroups,
    windowComparison: {
      rule:
        "A host is compared only when both captures carry the same checkedAt window end date (UTC YYYY-MM-DD). Where the windows differ, no growth figure is quoted: the window groups are reported with their medians, and the window-moved difference is a period change, not growth.",
      groups: windowGroups,
      differs: movedChanges.length > 0,
      windowUnknown: {
        label: WINDOW_UNKNOWN,
        n: unknownWindow,
        note:
          "checkedAt is missing or unreadable on at least one side, so the windows cannot be shown shared; no change is quoted for these hosts.",
      },
      alsoTrue:
        "A capture can mix windows in both directions — some hosts moved, some did not — so any unfiltered statistic mixes two weeks. A host still carrying a stale window can never read zero transfers, so a zero-rate counted from an unfiltered capture is understated.",
    },
    byHost,
  };
}
