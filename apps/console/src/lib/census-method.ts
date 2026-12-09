/**
 * The one sentence the supply census can honestly say about request method (#466).
 *
 * The 2026-11-24 supply fixture carries `resource, network, asset, amount, price_note, payee, screened` — no verb. So a
 * page that printed "N POST-only resources" for this population would be inventing a number, and a page that printed
 * "0" would be claiming a measurement it never made. This module writes the truthful version from the derived record:
 * the field names are read from the rows, the coverage flag is derived, and the only POST-only figure it quotes is the
 * checked-seller liveness and price monitor's own sample, with that sample's denominator and its status split.
 *
 * If a future snapshot starts recording a method, `supply.methods.recorded` flips and this function publishes the
 * derived per-population count instead. Nothing here needs editing for that to happen — which is the point.
 */

export type SupplyMethodCoverage = {
  recorded: boolean;
  measured: number;
  get: number | null;
  post: number | null;
  postOnly: number | null;
  denominator: number;
};

export type SupplyRowSchema = {
  resources: number;
  accepts: number;
  rowFields: string[];
  methods: SupplyMethodCoverage;
};

export type ProbeMethodSplit = {
  get: number;
  post: number;
  answered: number;
  postOnlyFirstStatus: Record<string, number>;
} | null;

const count = (value: number) => value.toLocaleString("en-US");

/** "6 returned 405 and 16 returned 404" — the concrete cost of a GET-only crawler, from the probe's own counts. */
function statusSentence(split: ProbeMethodSplit): string {
  if (split === null) return "";
  const entries = Object.entries(split.postOnlyFirstStatus)
    .map(([status, n]) => [Number(status), n] as const)
    .filter(([status]) => Number.isFinite(status))
    .sort((a, b) => a[0] - b[0]);
  if (entries.length === 0) return "";
  return ` A GET got ${entries.map(([status, n]) => `${status} for ${n}`).join(" and ")}.`;
}

/**
 * The published sentence. It names what was counted, over which population, and what it does not cover.
 */
export function supplyMethodSentence(supply: SupplyRowSchema, probe: ProbeMethodSplit): string {
  const population = `${count(supply.resources)} distinct advertised resources (${count(supply.accepts)} accepts)`;
  const fieldList = supply.rowFields.join(", ");

  const probePopulation =
    probe === null
      ? "No method sample is on record, so no POST-only count is published here."
      : `The only method measurement in this census is the checked-seller liveness and price monitor (2026-11-27): of 100 sampled resources, ${count(probe.answered)} answered a challenge — ${count(probe.get)} on GET and ${count(probe.post)} on POST only — and ${count(100 - probe.answered)} answered none.${statusSentence(probe)} That is the top of the catalogue by 30-day calls, not the ${count(supply.accepts)} accepts counted here.`;

  if (!supply.methods.recorded) {
    return `These are advertised accepts, not GET-reachable endpoints: every one of the ${count(supply.accepts)} rows records only ${fieldList} — no request method — so this census cannot say how many of the ${population} are POST-only, and it does not infer a proxy. ${probePopulation}`;
  }

  const postOnly = supply.methods.postOnly ?? 0;
  return `Of the ${population}, ${count(postOnly)} are POST-only: the row's own method field says a plain GET does not reach them, so a "reachable endpoints" count that assumes GET would overstate by that many. ${probePopulation}`;
}
