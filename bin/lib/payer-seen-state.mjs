/**
 * The per-payee observation record behind the board's "first observed" label (#1125 / R331).
 *
 * **Why this is not a count.** `payers-seen.json` used to hold `{lastCheckedAt, knownPayers}` — a number and a
 * check time. A number cannot answer "when did we first see this payee", and the board's `firstSeen` map was
 * computed over the rows it happened to load, so its "ever recorded" comment was a claim the data could not
 * support. This module turns each settlement observation into a durable per-payee record:
 *
 *   - `firstObservedAt` — the earliest settlement timestamp *we* observed for the payee (left-censored: it is
 *     the start of our index, not the payee's first payment ever);
 *   - `lastObservedAt` — the latest we observed;
 *   - `windowStart` — the start of the observation window in which that first observation fell;
 *   - `source` — the table/file and query shape the observation came from.
 *
 * **Address changes.** The only address identity we hold is the host sweep's one `payTo` per host. A new payee
 * is marked `new-address` **only** when the sweep maps it to a host that an older payee also served. If the
 * sweep has no `payTo` for the payee, a first-ever customer and a rotated address are indistinguishable; the
 * record says `new (unmapped)` and the surface still prints the primary label "first observed …". That is an
 * uncertainty label, not a rotation claim.
 *
 * Pure functions only — the writer and the fixture both use this file, so the rule is tested once.
 */

export const PAYER_SEEN_SCHEMA = 2;
export const OBSERVATION_WINDOW_DAYS = 30;

/** Base mainnet payees only: the board ranks `eip155:8453` transfers. A Solana payee is not a board row. */
export const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** The three classifications a new payee can carry. `null` means the sweep proves no rotation on a mapped host. */
export const ADDRESS_CHANGE = Object.freeze({
  NEW_ADDRESS: "new-address",
  UNMAPPED: "new (unmapped)",
});

export function normalizeAddress(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return EVM_ADDRESS.test(trimmed) ? trimmed.toLowerCase() : null;
}

/**
 * The shared file has two writers with disjoint fields: this collector owns the per-payee record, and
 * `bin/payer-alert.mjs` owns the payer-check time and the known-payer count. The detector must read-modify-write,
 * not replace, or the next hourly alert erases every `firstObservedAt` the board reads.
 */
export function mergePayerAlertState(previous, { lastCheckedAt, knownPayers }) {
  return {
    ...(previous && typeof previous === "object" && !Array.isArray(previous) ? previous : {}),
    lastCheckedAt,
    lastPayerCheckAt: lastCheckedAt,
    knownPayers,
  };
}

/** An ISO timestamp, or null. Settlement rows carry Postgres text; a bad row must not become a 1970 date. */
export function isoAt(value) {
  if (value === null || value === undefined || value === "") return null;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function readPayerSeen(path, readFile) {
  try {
    return JSON.parse(readFile(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The sweep's address link, in both directions.
 *
 * `byHost` is what decides a rotation: a host that served one payee and now lists another is the only
 * evidence of an address change we hold. A row whose `payTo` is null or malformed is a gap, never an identity.
 */
export function hostMapFromSweep(sweepRows) {
  const byPayee = new Map();
  const byHost = new Map();
  for (const row of Array.isArray(sweepRows) ? sweepRows : []) {
    const payee = normalizeAddress(row?.payTo);
    const host = typeof row?.host === "string" && row.host.trim() ? row.host.trim() : null;
    if (!payee || !host) continue;
    if (!byPayee.has(payee)) byPayee.set(payee, new Set());
    byPayee.get(payee).add(host);
    if (!byHost.has(host)) byHost.set(host, new Set());
    byHost.get(host).add(payee);
  }
  return { byPayee, byHost };
}

/**
 * Classify a payee the first time we record it.
 *
 * - mapped to a host that an **older** payee also served → `new-address`, naming the previous payee and host;
 * - mapped to hosts, none with an older payee → `null` (first observed at a host we have not attributed);
 * - not mapped at all → `new (unmapped)`, because a first-ever payee and a rotation look the same here.
 *
 * `previousPayees` is the store as it was before this observation. A payee is "older" when its
 * `firstObservedAt` is earlier; the most recently observed older payee is the one named, because that is the
 * address the host was serving when it changed.
 */
export function classifyNewPayee({ payee, hosts, previousPayees, sweepFile = null }) {
  const mappedHosts = [...(hosts ?? [])].filter(Boolean).sort();
  const prior = Object.entries(previousPayees ?? {})
    .map(([address, record]) => ({ address, record }))
    .filter(({ address, record }) => address !== payee && record && Array.isArray(record.hosts));
  if (mappedHosts.length === 0) {
    return {
      kind: ADDRESS_CHANGE.UNMAPPED,
      evidence: "no-sweep-payTo",
      host: null,
      previousPayee: null,
      previousLastObservedAt: null,
      sweep: sweepFile,
    };
  }
  for (const host of mappedHosts) {
    const candidates = prior
      .filter(({ record }) => record.hosts.includes(host))
      .sort((a, b) => {
        const at = (x) => Date.parse(x.record?.lastObservedAt ?? x.record?.firstObservedAt ?? 0) || 0;
        return at(b) - at(a) || a.address.localeCompare(b.address);
      });
    if (candidates.length > 0) {
      const previous = candidates[0];
      return {
        kind: ADDRESS_CHANGE.NEW_ADDRESS,
        evidence: "same-host-sweep",
        host,
        previousPayee: previous.address,
        previousLastObservedAt: previous.record.lastObservedAt ?? null,
        sweep: sweepFile,
      };
    }
  }
  return null;
}

/**
 * The record for one payee: preserve the first observation, move the last, union the hosts.
 *
 * `firstObservedAt` and `windowStart` are **never** rewritten by a later run. If they were, every hourly run
 * would reset the clock and the board would call every payee new forever — the exact failure this row exists
 * to stop.
 */
export function mergePayeeRecord({
  payee,
  observation,
  previous,
  hosts,
  addressChange,
  windowStart,
  source,
}) {
  const prior = previous?.payees?.[payee] ?? null;
  const firstObservedAt = prior?.firstObservedAt ?? observation.firstObservedAt;
  const firstWindowStart = prior?.windowStart ?? windowStart;
  const mergedHosts = [...new Set([...(prior?.hosts ?? []), ...(hosts ?? [])])].sort();
  return {
    firstObservedAt,
    lastObservedAt: laterIso(prior?.lastObservedAt, observation.lastObservedAt),
    windowStart: firstWindowStart,
    source: prior?.source ?? source,
    observations: Number(prior?.observations ?? 0) + observation.observations,
    hosts: mergedHosts,
    addressChange: prior?.addressChange ?? addressChange ?? null,
  };
}

function laterIso(a, b) {
  const am = a ? Date.parse(a) : NaN;
  const bm = b ? Date.parse(b) : NaN;
  if (!Number.isFinite(am)) return b ?? null;
  if (!Number.isFinite(bm)) return a ?? null;
  return bm >= am ? b : a;
}

/** Group settlement rows by payee and normalise the timestamps; invalid rows are counted, not guessed. */
export function observationsFromSettlements(settlements) {
  const byPayee = new Map();
  let dropped = 0;
  for (const row of Array.isArray(settlements) ? settlements : []) {
    const payee = normalizeAddress(row?.pay_to ?? row?.payTo ?? row?.payee);
    const at = isoAt(row?.ts ?? row?.at ?? row?.timestamp);
    if (!payee || !at) {
      dropped += 1;
      continue;
    }
    const entry = byPayee.get(payee) ?? { payee, firstObservedAt: at, lastObservedAt: at, observations: 0 };
    if (at < entry.firstObservedAt) entry.firstObservedAt = at;
    if (at > entry.lastObservedAt) entry.lastObservedAt = at;
    entry.observations += 1;
    byPayee.set(payee, entry);
  }
  return { byPayee, dropped };
}

/** Group payer rows the same way. The file's name is honest: payers are recorded too, without an address link. */
export function observationsFromPayers(settlements) {
  const byPayer = new Map();
  for (const row of Array.isArray(settlements) ? settlements : []) {
    const payer = normalizeAddress(row?.payer);
    const at = isoAt(row?.ts ?? row?.at ?? row?.timestamp);
    if (!payer || !at) continue;
    const entry = byPayer.get(payer) ?? { payer, firstObservedAt: at, lastObservedAt: at, observations: 0 };
    if (at < entry.firstObservedAt) entry.firstObservedAt = at;
    if (at > entry.lastObservedAt) entry.lastObservedAt = at;
    entry.observations += 1;
    byPayer.set(payer, entry);
  }
  return byPayer;
}

/**
 * Build the whole store. The caller supplies the previous file so `firstObservedAt` survives across runs, and
 * the sweep rows so a rotation can be proven rather than inferred from a coincident date.
 */
export function buildPayerSeen({
  previous = null,
  settlements = [],
  sweepRows = [],
  sweepFile = null,
  sweepAt = null,
  now,
  windowStart,
  source,
  knownPayers = null,
  windowDays = OBSERVATION_WINDOW_DAYS,
}) {
  const nowIso = isoAt(now);
  const windowStartIso = isoAt(windowStart) ?? (nowIso ? new Date(Date.parse(nowIso) - windowDays * 86_400_000).toISOString() : null);
  if (!nowIso || !windowStartIso) throw new TypeError("buildPayerSeen: now and windowStart must be dates");
  const { byPayee, dropped } = observationsFromSettlements(settlements);
  const byPayer = observationsFromPayers(settlements);
  const { byPayee: hostsByPayee } = hostMapFromSweep(sweepRows);

  const previousPayees = previous?.payees && typeof previous.payees === "object" ? previous.payees : {};
  /**
   * **A payee that falls out of the observation window has not left the record.** The store is the durable
   * history; the query is only the newest window. Carry every previous record forward and update the ones this
   * run observed, otherwise a quiet payee would disappear on the next hourly run and the board would call it
   * first observed again when it came back.
   */
  const payees = {};
  for (const [payee, record] of Object.entries(previousPayees)) {
    if (record && typeof record === "object") payees[payee] = { ...record, hosts: [...(record.hosts ?? [])].sort() };
  }
  for (const [payee, observation] of [...byPayee.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const hosts = [...(hostsByPayee.get(payee) ?? [])].sort();
    const isNew = !previousPayees[payee];
    const addressChange = isNew
      ? classifyNewPayee({ payee, hosts, previousPayees, sweepFile })
      : null;
    payees[payee] = mergePayeeRecord({
      payee,
      observation,
      previous,
      hosts,
      addressChange,
      windowStart: windowStartIso,
      source,
    });
  }

  const previousPayers = previous?.payers && typeof previous.payers === "object" ? previous.payers : {};
  const payers = {};
  for (const [payer, record] of Object.entries(previousPayers)) {
    if (record && typeof record === "object") payers[payer] = { ...record, hosts: [] };
  }
  for (const [payer, observation] of [...byPayer.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    payers[payer] = mergePayeeRecord({
      payee: payer,
      observation,
      previous: { payees: previousPayers },
      hosts: [],
      addressChange: null,
      windowStart: windowStartIso,
      source,
    });
  }

  return {
    schema: PAYER_SEEN_SCHEMA,
    /**
     * **`lastCheckedAt` is the payer-alert clock, not this writer's.** The two writers share the file, and the
     * detector's "since the last check" window silently skipped any payer that settled between its last run and a
     * payee observation. The payee clock is `lastPayeeObservationAt` (and `window.end`); `lastCheckedAt` stays
     * whatever the detector last wrote, so the two windows cannot advance each other.
     */
    lastCheckedAt: previous?.lastCheckedAt ?? null,
    lastPayerCheckAt: previous?.lastPayerCheckAt ?? previous?.lastCheckedAt ?? null,
    lastPayeeObservationAt: nowIso,
    knownPayers: Number.isInteger(knownPayers) ? knownPayers : (previous?.knownPayers ?? null),
    window: { start: windowStartIso, end: nowIso, days: windowDays, source },
    source,
    sweep: sweepFile ? { file: sweepFile, at: sweepAt ?? null } : null,
    payees,
    payers,
    observation: {
      settlements: Array.isArray(settlements) ? settlements.length : 0,
      dropped,
      payees: Object.keys(payees).length,
      payers: Object.keys(payers).length,
    },
  };
}

/**
 * The surface sentence. The primary label is always "first observed …"; `new-address` / `new (unmapped)` are a
 * qualifier, never a replacement, because "new" alone is the word this row retires.
 */
export function firstObservedSentence(record, { windowStart = null, shortAddress = (a) => a } = {}) {
  if (!record?.firstObservedAt) {
    return "First observed in this window";
  }
  const first = Date.parse(record.firstObservedAt);
  const start = windowStart ? Date.parse(windowStart) : NaN;
  const primary = Number.isFinite(start) && first >= start
    ? "First observed in this window"
    : `First observed ${record.firstObservedAt.slice(0, 10)}`;
  const change = record.addressChange;
  if (change?.kind === ADDRESS_CHANGE.NEW_ADDRESS) {
    const suffix = change.host
      ? ` · new-address — ${change.host} also served ${shortAddress(change.previousPayee)}`
      : " · new-address";
    return `${primary}${suffix}`;
  }
  if (change?.kind === ADDRESS_CHANGE.UNMAPPED) {
    return `${primary} · new (unmapped) — the host sweep has no payTo for this address`;
  }
  return primary;
}
