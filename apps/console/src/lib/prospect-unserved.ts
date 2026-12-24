/**
 * Unserved demand for the Prospects table (#1011).
 *
 * `public.events` records a refused intel402 lookup as `decision='unserved'` with the asked-for
 * `demand_host`. That is the only demand signal attached to a host: a caller who asked what a
 * seller is, and got no answer. It is a **request, not a caller** — the same agent can ask several
 * times, so the prospects list labels the count instead of calling it people.
 *
 * The list join is two PostgREST reads aggregated in memory, the same shape the mint-conversion
 * read uses: `prospects` has no foreign key to `events`, so there is no embedded resource to
 * select. The read excludes our own labelled traffic (`our-probe`, `dev-loadgen`,
 * `operator-agent`) so the figure is demand from outside the project, and binds the window to the
 * last 14 days both in the query and in the chase rule below.
 */

export const UNSERVED_WINDOW_DAYS = 14;
export const UNSERVED_SOURCE_EXCLUSIONS = ["our-probe", "dev-loadgen", "operator-agent"] as const;
export const CHASE_MIN_REQUESTS = 2;
export const CHASE_MIN_DISTINCT_DAYS = 2;
export const CHASE_RULE_TEXT = `≥${CHASE_MIN_REQUESTS} requests on ≥${CHASE_MIN_DISTINCT_DAYS} distinct UTC days in ${UNSERVED_WINDOW_DAYS}`;

export const UNSERVED_EVENT_PAGE_SIZE = 1_000;
export const UNSERVED_EVENT_MAX_ROWS = 20_000;

export interface UnservedEventRow {
  demand_host: string | null;
  ts: string | null;
}

export interface UnservedDemand {
  requests: number;
  distinct_utc_days: number;
  last_seen: string | null;
}

export function normaliseDemandHost(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** The PostgREST read behind the join: unserved, in the window, with our own sources excluded. */
export function unservedEventsQuery(
  hosts: readonly string[],
  sinceIso: string,
  untilIso: string,
  offset: number,
): string {
  const quoted = hosts.map((host) => `"${normaliseDemandHost(host).replace(/"/g, "")}"`).join(",");
  return [
    "select=demand_host,ts",
    "decision=eq.unserved",
    `source=not.in.(${UNSERVED_SOURCE_EXCLUSIONS.join(",")})`,
    `ts=gte.${encodeURIComponent(sinceIso)}`,
    `ts=lte.${encodeURIComponent(untilIso)}`,
    `demand_host=in.(${quoted})`,
    "order=ts.desc,id.desc",
    `limit=${UNSERVED_EVENT_PAGE_SIZE}`,
    `offset=${offset}`,
  ].join("&");
}

export function summariseUnservedEvents(rows: readonly UnservedEventRow[]): Map<string, UnservedDemand> {
  const byHost = new Map<string, { requests: number; days: Set<string>; lastMs: number; lastSeen: string | null }>();
  for (const row of rows) {
    const host = normaliseDemandHost(row.demand_host);
    const ms = row.ts ? Date.parse(row.ts) : Number.NaN;
    if (!host || !Number.isFinite(ms)) continue;
    const entry = byHost.get(host) ?? { requests: 0, days: new Set<string>(), lastMs: Number.NEGATIVE_INFINITY, lastSeen: null };
    entry.requests += 1;
    entry.days.add(new Date(ms).toISOString().slice(0, 10));
    if (ms > entry.lastMs) {
      entry.lastMs = ms;
      entry.lastSeen = new Date(ms).toISOString();
    }
    byHost.set(host, entry);
  }
  return new Map(
    [...byHost.entries()].map(([host, entry]) => [
      host,
      { requests: entry.requests, distinct_utc_days: entry.days.size, last_seen: entry.lastSeen },
    ]),
  );
}

export function meetsChaseRule(demand: Pick<UnservedDemand, "requests" | "distinct_utc_days">): boolean {
  return demand.requests >= CHASE_MIN_REQUESTS && demand.distinct_utc_days >= CHASE_MIN_DISTINCT_DAYS;
}

/**
 * The sentence the list and the detail card use. One request never reads as `0`: the count is every
 * qualifying unserved request in the window, not only the ones that already meet the chase rule.
 */
export function unservedSentence(demand: UnservedDemand | null): string {
  if (demand === null) return "unserved requests not read";
  if (demand.requests === 0) return "no unserved requests · below the chase threshold";
  if (demand.requests === 1) return "1 request · below the chase threshold";
  const days = demand.distinct_utc_days === 1 ? "1 UTC day" : `${demand.distinct_utc_days} UTC days`;
  const verdict = meetsChaseRule(demand) ? "meets the chase rule" : "below the chase threshold";
  return `${demand.requests} requests on ${days} · ${verdict}`;
}

export interface ChaseCondition {
  key: "requests" | "days";
  label: string;
  have: number;
  need: number;
  met: boolean;
}

/** The two conditions of the chase rule, so the detail card says which one a host meets. */
export function chaseConditions(demand: Pick<UnservedDemand, "requests" | "distinct_utc_days">): ChaseCondition[] {
  return [
    {
      key: "requests",
      label: "requests",
      have: demand.requests,
      need: CHASE_MIN_REQUESTS,
      met: demand.requests >= CHASE_MIN_REQUESTS,
    },
    {
      key: "days",
      label: "distinct UTC days",
      have: demand.distinct_utc_days,
      need: CHASE_MIN_DISTINCT_DAYS,
      met: demand.distinct_utc_days >= CHASE_MIN_DISTINCT_DAYS,
    },
  ];
}
