/**
 * #1627 — the `outage` class: a host whose paid routes answer 5xx while its root and discovery files
 * still serve.
 *
 * The six themonexus.com hosts were 402 on 2026-12-14 (2026-12-02 for two of them) and 502 from
 * 2026-12-16 to 2026-12-18 while their root answered 200/403 and all three discovery files
 * (`/llms.txt`, `/openapi.json`, `/.well-known/x402`) answered 200. A host in that shape is **not
 * dead**: it still resolves, still serves its discovery file, and still names one origin and one
 * payee. It is an outage — the paid backend is down behind a working edge.
 *
 * Two rules this module exists to keep:
 *
 *  - **the live flag is the latest probe, never the observatory's `lastCheck`.** On
 *    `terminal.themonexus.com` the observatory's 2026-12-07 `lastCheck` still says HTTP 402 while the
 *    dated paid-route probe answered 502. A frozen record date is not a liveness verdict; the flag is
 *    derived from the probe status and `liveFrom` says which probe.
 *  - **outage and dead are different classes.** Dead is "the root and the discovery file are gone";
 *    outage is "the discovery still serves and the paid route is 5xx". A host that re-probes 402 is
 *    `cleared` (live again), never `dead`, and a host that answers 404 at both root and discovery is
 *    `dead`, never an outage.
 *
 * Pure: no I/O, no network, no clock. The dated record is
 * data/host-liveness/outage-themonexus-2026-12-18.json; `scripts/probe-outage-class.mjs` owns the
 * sockets for a re-probe, and `scripts/check-outage-class.mjs` re-derives every count from these
 * functions.
 */

export const OUTAGE_CLASS_SCHEMA = "paystage-outage-class/v1";

export const OUTAGE_STATEMENT =
  "A host whose paid routes answer 5xx while its root and discovery files still serve is an outage, not a dead seller: " +
  "a down backend returns 5xx, not a stale 402, and the root or discovery file alone is not an up verdict.";

/** The measured class of a host. A re-probe does not rewrite it; it reports beside it. */
export const OUTAGE_CLASSES = Object.freeze({
  OUTAGE: "outage",
  DEAD: "dead",
  UNKNOWN: "unknown",
});

export const OUTAGE_CLASS_ORDER = Object.freeze([OUTAGE_CLASSES.OUTAGE, OUTAGE_CLASSES.DEAD, OUTAGE_CLASSES.UNKNOWN]);

export const OUTAGE_CLASS_DEFINITIONS = Object.freeze({
  outage:
    "A paid route answered 5xx while the root answered 200/2xx/402/403 and/or the discovery file answered 200. " +
    "Not live and not dead; the origin and payee are still named.",
  dead: "The root and the discovery file both answered 404 (or the host no longer resolves). No origin or payee is claimed.",
  unknown: "The probes did not answer, or answered something the class cannot decide. Neither live nor dead.",
});

/** What a later re-probe of a measured host says. `cleared` is live again, never dead. */
export const REPROBE_STATES = Object.freeze({
  CLEARED: "cleared",
  STILL_OUTAGE: "still-outage",
  DEAD: "dead",
  NOT_REPROBED: "not-reprobed",
  UNKNOWN: "unknown",
});

const isStatus = (value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
const statusOf = (value) => (isStatus(value) ? Number(value) : null);
const is5xx = (status) => typeof status === "number" && status >= 500 && status < 600;
const isUpRoot = (status) => typeof status === "number" && ((status >= 200 && status < 300) || status === 402 || status === 403);

/** The three discovery files this project asks every host for. */
export const DISCOVERY_FILES = Object.freeze(["/llms.txt", "/openapi.json", "/.well-known/x402"]);

/**
 * The live flag for one host, derived from a probe status and explicitly not from the observatory's
 * frozen `lastCheck`. `from` is always "latest-probe"; the lastCheck is carried beside it so a reader
 * can see the stale 402 it did not use.
 */
export function deriveLiveFlag({ latestProbeStatus, latestProbeAt = null, observatoryLastCheck = null } = {}) {
  const status = statusOf(latestProbeStatus);
  return {
    value: status === 402,
    from: "latest-probe",
    status,
    at: latestProbeAt ?? null,
    observatoryLastCheck: observatoryLastCheck ?? null,
  };
}

/** Every discovery file answered 200 (a missing entry is not a 200). */
export function discoveryAllUp(discovery) {
  if (!discovery || typeof discovery !== "object") return false;
  return DISCOVERY_FILES.every((file) => statusOf(discovery[file]) === 200);
}

/** The re-probe state of one measured host: a 402 clears it, a 5xx keeps it, a 404 at root+discovery is dead. */
export function reprobeStateOf(reprobe) {
  if (!reprobe || typeof reprobe !== "object") return REPROBE_STATES.NOT_REPROBED;
  const paid = statusOf(reprobe.paidRouteStatus);
  const root = statusOf(reprobe.rootStatus);
  const discovery = statusOf(reprobe.discoveryStatus);
  if (paid === 402) return REPROBE_STATES.CLEARED;
  if (root === 404 && discovery === 404) return REPROBE_STATES.DEAD;
  if (is5xx(paid)) return REPROBE_STATES.STILL_OUTAGE;
  return REPROBE_STATES.UNKNOWN;
}

/**
 * Classify one host of the outage class from its measured paid route, root and discovery files, plus
 * any later re-probe. The measured `class` is never rewritten by the re-probe.
 */
export function classifyOutageHost(input = {}) {
  const host = String(input.host ?? "").trim().toLowerCase();
  if (host === "") throw new Error("outage-class: a host row needs a host");
  const rootStatus = statusOf(input.rootStatus);
  const discoveryStatus = statusOf(input.discoveryStatus);
  const discovery = input.discovery && typeof input.discovery === "object" ? input.discovery : null;
  const paid = input.paidRoute && typeof input.paidRoute === "object" ? input.paidRoute : {};
  const paidStatus = statusOf(paid.status ?? input.paidStatus ?? input.paidRouteStatus);
  const paidUrl =
    typeof paid.url === "string" && paid.url !== ""
      ? paid.url
      : typeof paid.path === "string" && paid.path !== ""
        ? `https://${host}${paid.path.startsWith("/") ? "" : "/"}${paid.path}`
        : null;
  const reprobe = input.reprobe && typeof input.reprobe === "object" ? input.reprobe : null;
  const reprobeState = reprobeStateOf(reprobe);
  const observatoryLastCheck = input.observatoryLastCheck ?? null;
  const live = deriveLiveFlag({
    latestProbeStatus: paidStatus,
    latestProbeAt: paid.at ?? input.probedAt ?? null,
    observatoryLastCheck,
  });

  const discoveryUp = discoveryAllUp(discovery) || discoveryStatus === 200;
  const rootGone = rootStatus === 404;
  const discoveryGone = discoveryStatus === 404 || (discovery !== null && statusOf(discovery[DISCOVERY_FILES[2]]) === 404);
  const measuredOutage = is5xx(paidStatus) && (isUpRoot(rootStatus) || discoveryUp) && !(rootGone && discoveryGone);

  let klass;
  if (rootGone && discoveryGone && !measuredOutage) klass = OUTAGE_CLASSES.DEAD;
  else if (measuredOutage) klass = OUTAGE_CLASSES.OUTAGE;
  else if (paidStatus === null && rootStatus === null) klass = OUTAGE_CLASSES.UNKNOWN;
  else klass = OUTAGE_CLASSES.UNKNOWN;

  const dead = klass === OUTAGE_CLASSES.DEAD || reprobeState === REPROBE_STATES.DEAD;
  return {
    host,
    class: klass,
    measuredOutage,
    reprobeState,
    dead,
    notDead: !dead,
    live: live.value,
    liveFrom: live.from,
    liveProbeStatus: live.status,
    liveProbeAt: live.at,
    observatoryLastCheck: live.observatoryLastCheck,
    rootStatus,
    discoveryStatus,
    discovery: discovery ?? null,
    discoveryAllUp: discoveryAllUp(discovery),
    paidRouteUrl: paidUrl,
    paidRouteStatus: paidStatus,
    first5xxDate: input.first5xxDate ?? null,
    last402Date: input.last402Date ?? null,
    origin: typeof input.origin === "string" && input.origin.trim() !== "" ? input.origin.trim() : null,
    payee: typeof input.payee === "string" && input.payee.trim() !== "" ? input.payee.trim() : null,
    reprobe:
      reprobe === null
        ? null
        : {
            at: reprobe.at ?? null,
            paidRouteStatus: statusOf(reprobe.paidRouteStatus),
            rootStatus: statusOf(reprobe.rootStatus),
            discoveryStatus: statusOf(reprobe.discoveryStatus),
          },
  };
}

/** Every count the class publishes, derived from its rows and never retyped. */
export function summarizeOutageClass(rows) {
  const classified = (Array.isArray(rows) ? rows : []).map(classifyOutageHost);
  const counts = Object.fromEntries(OUTAGE_CLASS_ORDER.map((key) => [key, 0]));
  const reprobeCounts = Object.fromEntries(Object.values(REPROBE_STATES).map((key) => [key, 0]));
  const origins = new Set();
  const payees = new Set();
  const first5xxDates = [];
  const last402Dates = [];
  for (const row of classified) {
    counts[row.class] += 1;
    reprobeCounts[row.reprobeState] += 1;
    if (row.origin) origins.add(row.origin);
    if (row.payee) payees.add(row.payee);
    if (row.first5xxDate) first5xxDates.push(row.first5xxDate);
    if (row.last402Date) last402Dates.push(row.last402Date);
  }
  const max = (list) => (list.length === 0 ? null : [...list].sort().at(-1));
  return {
    hosts: classified.length,
    counts,
    outage: counts[OUTAGE_CLASSES.OUTAGE],
    dead: counts[OUTAGE_CLASSES.DEAD],
    unknown: counts[OUTAGE_CLASSES.UNKNOWN],
    reprobeCounts,
    cleared: reprobeCounts[REPROBE_STATES.CLEARED],
    stillOutage: reprobeCounts[REPROBE_STATES.STILL_OUTAGE],
    origins: [...origins].sort(),
    originCount: origins.size,
    payees: [...payees].sort(),
    payeeCount: payees.size,
    first5xxDate: max(first5xxDates),
    last402Date: max(last402Dates),
  };
}

/**
 * Validate a committed outage-class record against the rules above: its schema, its statement, the
 * one origin and one payee, the outage/dead split, and that every live flag is the latest probe's and
 * never the observatory's lastCheck. Throws on the first violation; returns the re-derived summary.
 */
export function assertOutageClassRecord(record) {
  if (!record || typeof record !== "object") throw new Error("outage-class: the record is not an object");
  if (record.schema !== OUTAGE_CLASS_SCHEMA) {
    throw new Error(`outage-class: schema is ${JSON.stringify(record.schema)}, expected ${OUTAGE_CLASS_SCHEMA}`);
  }
  if (typeof record.statement !== "string" || !record.statement.includes("5xx") || !record.statement.includes("not a dead seller")) {
    throw new Error("outage-class: the record does not state that a 5xx host with a serving root/discovery is an outage, not dead");
  }
  if (!Array.isArray(record.hosts) || record.hosts.length === 0) throw new Error("outage-class: the record has no hosts[]");
  const summary = summarizeOutageClass(record.hosts);
  if (summary.originCount !== 1) throw new Error(`outage-class: the class names ${summary.originCount} origins, expected 1`);
  if (summary.payeeCount !== 1) throw new Error(`outage-class: the class names ${summary.payeeCount} payees, expected 1`);
  if (record.origin !== summary.origins[0]) throw new Error("outage-class: the record's origin is not the rows' origin");
  if (record.payee !== summary.payees[0]) throw new Error("outage-class: the record's payee is not the rows' payee");
  for (const row of record.hosts.map(classifyOutageHost)) {
    const expectedLive = row.liveProbeStatus === 402;
    if (row.live !== expectedLive) {
      throw new Error(`${row.host}: live=${row.live} but the latest probe status is ${row.liveProbeStatus}`);
    }
    if (row.liveFrom !== "latest-probe") throw new Error(`${row.host}: the live flag is not from the latest probe`);
    const lastCheck = row.observatoryLastCheck;
    if (lastCheck && statusOf(lastCheck.httpStatus) === 402 && row.live === true && row.liveProbeStatus !== 402) {
      throw new Error(`${row.host}: live came from the observatory lastCheck, not the probe`);
    }
    if (row.class === OUTAGE_CLASSES.DEAD && row.paidRouteStatus !== null && is5xx(row.paidRouteStatus)) {
      throw new Error(`${row.host}: a 5xx paid route is not dead`);
    }
    if (row.reprobeState === REPROBE_STATES.CLEARED && row.dead) throw new Error(`${row.host}: a cleared host is dead`);
    if (row.class === OUTAGE_CLASSES.OUTAGE && (row.origin === null || row.payee === null)) {
      throw new Error(`${row.host}: an outage row must still name its origin and payee`);
    }
    if (row.measuredOutage && !(row.first5xxDate && row.last402Date)) {
      throw new Error(`${row.host}: an outage row must carry its first-seen 5xx date and its last 402 date`);
    }
  }
  return summary;
}

/** The newest re-probe in a record (by its date), or null. */
export function latestReprobe(record) {
  const reprobes = Array.isArray(record?.reprobes) ? record.reprobes.filter((entry) => entry && typeof entry === "object") : [];
  if (reprobes.length === 0) return null;
  return [...reprobes].sort((a, b) => String(a.at ?? "").localeCompare(String(b.at ?? ""))).at(-1);
}

/**
 * The record's hosts with the newest re-probe folded in per host. The measured fields are untouched;
 * only `reprobe` is added, so a cleared host keeps its measured 502 and its dates.
 */
export function foldOutageReprobe(record) {
  const reprobe = latestReprobe(record);
  const results = reprobe && reprobe.results && typeof reprobe.results === "object" ? reprobe.results : {};
  const hosts = Array.isArray(record?.hosts) ? record.hosts : [];
  return hosts.map((row) => {
    const result = results[row.host];
    if (!result) return row;
    return { ...row, reprobe: { at: reprobe.at ?? null, ...result } };
  });
}

/** The class as rows with the newest re-probe folded in. */
export function classifyOutageRecord(record) {
  return foldOutageReprobe(record).map(classifyOutageHost);
}

/** The one sentence a page prints: six hosts, one origin, one payee, outage not dead, and the dates. */
export function outageSentence(record, rows = classifyOutageRecord(record)) {
  const summary = summarizeOutageClass(rows);
  const n = (value) => Number(value).toLocaleString("en-US");
  const hostWord = summary.hosts === 1 ? "host" : "hosts";
  const origin = summary.origins.length === 1 ? `one origin (${summary.origins[0]})` : `${n(summary.originCount)} origins`;
  const payee = summary.payees.length === 1 ? `one payee (${summary.payees[0]})` : `${n(summary.payeeCount)} payees`;
  return (
    `${n(summary.hosts)} themonexus.com ${hostWord} on ${origin} and ${payee} were 402 by ${summary.last402Date} and 5xx from ` +
    `${summary.first5xxDate}: ${n(summary.outage)} are an outage (root and all three discovery files still serve), ` +
    `${n(summary.dead)} are dead and ${n(summary.unknown)} unknown. ` +
    `A re-probe on ${latestReprobe(record)?.measuredOn ?? "no date"} cleared ${n(summary.cleared)} and kept ${n(summary.stillOutage)} an outage. ` +
    `An outage is not a dead seller.`
  );
}

/**
 * The live-flag sentence for the host whose observatory lastCheck disagrees with the probe
 * (terminal.themonexus.com, 12-07 402 vs the 12-18 502). Derived, not typed: the first row whose
 * lastCheck is 402 while its latest probe is not.
 */
export function liveFlagSentence(rows = []) {
  const row = rows.find(
    (entry) => entry?.observatoryLastCheck && statusOf(entry.observatoryLastCheck.httpStatus) === 402 && entry.liveProbeStatus !== 402,
  );
  if (!row) return "";
  return (
    `${row.host}'s live flag comes from its paid-route probe (${row.liveProbeStatus} on ` +
    `${String(row.liveProbeAt ?? "an unrecorded date").slice(0, 10)}), not the ` +
    `${String(row.observatoryLastCheck.at ?? "undated").slice(0, 10)} lastCheck that still says ` +
    `${row.observatoryLastCheck.httpStatus}: a frozen record date is not a liveness verdict.`
  );
}
