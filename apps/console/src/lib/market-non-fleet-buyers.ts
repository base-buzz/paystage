/**
 * The non-fleet buyer class (#1851, R810 measured 2026-12-21).
 *
 * This is a **payer-side** class, not the payee-side fleet and not the #1629 buyer-class
 * (monitor/test/integration-test wallets — a different axis). The question is the sender's payee
 * diversity: a sender that pays many distinct payees is a **multi-seller buyer**.
 *
 * The 68 neither-payee senders in the R756 capture (senders that pay neither fleet payee,
 * ax1.vc / clashofcoins.com) are that class: they pay 328 distinct payees over 615 sender→payee
 * links, a median of 7 payees each (none pays one), and 278 of the 328 payees map to 1,129 hosts
 * in the 2026-12-20 host sweep. The remaining 50 payees are **unmapped** — not in the sweep's
 * payee → host map (unlabelled sellers or non-x402 addresses), a gap in the host join, not a
 * separate market.
 *
 * Every figure is read from the committed `market-non-fleet-buyers.generated.json` capture; the
 * component prints the capture date and source beside them, and `assertNonFleetBuyerTraceable`
 * refuses to render a record that has lost its provenance or whose parts disagree.
 *
 * Provenance detail: R810's `transfers` field is distinct sender→payee links (615), not transfer
 * log rows (the same 68 senders have 895 rows in the R756 logs); the capture records the unit so
 * a reader does not add it to a raw transfer count. R810's capture recorded the count of unmapped
 * payees (50) but not the addresses; the addresses were re-derived by the R810 predicate from the
 * same R756 logs and 2026-12-20 sweep (see `bin/market-non-fleet-buyers.mjs`), matching every
 * count in the capture.
 */
import CAPTURE from "@/lib/market-non-fleet-buyers.generated.json";

export interface NonFleetTopPayee {
  payee: string;
  /** Distinct senders from the 68 paying this payee — R810 calls this `transfers`. */
  transfers: number;
  hosts: string[];
}

export interface NonFleetBuyerRecord {
  schema: string;
  row: number;
  subject: string;
  measured_on: string;
  captured_at: string;
  source: {
    subject: string;
    file: string;
    sha256: string;
    note: string;
    question: string;
    method: string;
    inputs: { file: string; at: string; block_range?: [number, number]; sha256: string }[];
  };
  class: {
    id: string;
    label: string;
    definition: string;
    not_fleet: string;
    not_one_off: string;
  };
  figures: {
    senders: number;
    distinct_payees: number;
    transfers: number;
    median_payees_per_sender: number;
    senders_with_one_payee: number;
    payees_in_sweep_map: number;
    unmapped_payees: number;
    hosts: number;
  };
  units: { transfers: string; hosts: string };
  top_payees: NonFleetTopPayee[];
  unmapped: {
    count: number;
    definition: string;
    payees: string[];
    list_derived_on: string;
    list_derivation: string;
  };
  fleet_context: {
    subject: string;
    file: string;
    sha256: string;
    captured_at: string;
    senders: number;
    both_fleet_payees: number;
    fleet_hourly: number;
    irregular_pair_payers: number;
    rest: number;
    rest_breakdown: Record<string, number>;
    note: string;
  };
  derivation: {
    r756_sender_count: number;
    r756_transfer_log_rows: number;
    block_range: [number, number];
    fleet_payees: Record<string, string>;
    neither_transfer_log_rows: number;
    sender_payee_links: number;
    mapped_payees: number;
    unmapped_payees: number;
    hosts: number;
  };
}

export const NON_FLEET_BUYERS = CAPTURE as unknown as NonFleetBuyerRecord;

/** The class definition, for the page and the test to share. */
export const NON_FLEET_BUYER_CLASS_ID = NON_FLEET_BUYERS.class.id;
export const NON_FLEET_BUYER_CLASS_LABEL = NON_FLEET_BUYERS.class.label;

export const NOT_FLEET_SENTENCE = NON_FLEET_BUYERS.class.not_fleet;
export const NOT_ONE_OFF_SENTENCE = NON_FLEET_BUYERS.class.not_one_off;
export const MULTI_SELLER_DEFINITION = NON_FLEET_BUYERS.class.definition;
export const UNMAPPED_PAYEE_DEFINITION = NON_FLEET_BUYERS.unmapped.definition;

export const NON_FLEET_BUYERS_SOURCE_FILE = NON_FLEET_BUYERS.source.file;
export const NON_FLEET_BUYERS_CAPTURE_DATE = NON_FLEET_BUYERS.measured_on;
export const NON_FLEET_BUYERS_CAPTURED_AT = NON_FLEET_BUYERS.captured_at;
export const NON_FLEET_BUYERS_SHA256 = NON_FLEET_BUYERS.source.sha256;

/** The count labels every sentence uses; no sentence types a number. */
export function formatNonFleetCount(value: number): string {
  return value.toLocaleString("en-US");
}

/** The dated host sweep the payee → host join reads; never typed into copy. */
export function nonFleetSweepDate(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): string {
  return record.source.inputs.find((input) => input.file.includes("host-sweep"))?.at.slice(0, 10) ?? "not measured";
}

/**
 * Refuse a record that cannot support the class claim. This is the guard the component runs before
 * rendering: a missing source, date, or part that disagrees with another part throws rather than
 * printing a sourced-looking figure.
 */
export function assertNonFleetBuyerTraceable(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): void {
  const problems: string[] = [];
  const fail = (problem: string) => problems.push(problem);
  const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;

  if (record.schema !== "paystage-non-fleet-buyers/v1") fail(`schema is ${JSON.stringify(record.schema)}`);
  if (record.row !== 1851) fail(`row is ${JSON.stringify(record.row)}, expected 1851`);
  if (record.subject !== "R810") fail(`subject is ${JSON.stringify(record.subject)}, expected R810`);
  if (!record.measured_on) fail("measured_on is empty");
  if (!record.captured_at) fail("captured_at is empty");
  if (!record.source?.file) fail("source.file is empty");
  if (!/^[0-9a-f]{64}$/.test(record.source?.sha256 ?? "")) fail("source.sha256 is not a 64-hex digest");
  if (!record.source?.method) fail("source.method is empty");
  if (!(record.source?.inputs?.length > 0)) fail("source.inputs is empty");
  for (const input of record.source?.inputs ?? []) {
    if (!input.file || !input.at || !/^[0-9a-f]{64}$/.test(input.sha256 ?? "")) {
      fail(`source.input ${JSON.stringify(input.file)} is missing file, at or sha256`);
    }
  }

  const classId = record.class?.id;
  if (classId !== "multi-seller-buyer") fail(`class.id is ${JSON.stringify(classId)}, expected multi-seller-buyer`);
  if (record.class?.label !== "multi-seller buyers") fail(`class.label is ${JSON.stringify(record.class?.label)}`);
  if (!/not a fleet/i.test(record.class?.not_fleet ?? "")) fail("class.not_fleet does not say 'not a fleet'");
  if (!/not one-off/i.test(record.class?.not_one_off ?? "")) fail("class.not_one_off does not say 'not one-off'");

  for (const field of [
    "senders",
    "distinct_payees",
    "transfers",
    "median_payees_per_sender",
    "senders_with_one_payee",
    "payees_in_sweep_map",
    "unmapped_payees",
    "hosts",
  ] as const) {
    if (!finite(record.figures?.[field])) fail(`figures.${field} is not a finite count`);
  }
  if (finite(record.figures?.payees_in_sweep_map) && finite(record.figures?.unmapped_payees) && finite(record.figures?.distinct_payees)) {
    if (record.figures.payees_in_sweep_map + record.figures.unmapped_payees !== record.figures.distinct_payees) {
      fail(
        `mapped ${record.figures.payees_in_sweep_map} + unmapped ${record.figures.unmapped_payees} does not equal the ${record.figures.distinct_payees} distinct payees`,
      );
    }
  }
  if (record.figures?.senders_with_one_payee !== 0) {
    fail(`senders_with_one_payee is ${record.figures?.senders_with_one_payee}; the class says none pays one payee`);
  }
  if (!(record.figures?.median_payees_per_sender > 1)) fail("median_payees_per_sender is not above one; the not-one-off claim needs more than one payee");

  const unmapped = record.unmapped;
  if (!unmapped) fail("unmapped block is missing");
  else {
    if (!finite(unmapped.count)) fail("unmapped.count is not a finite count");
    if (unmapped.count !== record.figures?.unmapped_payees) {
      fail(`unmapped.count ${unmapped.count} disagrees with figures.unmapped_payees ${record.figures?.unmapped_payees}`);
    }
    if (!Array.isArray(unmapped.payees)) fail("unmapped.payees is not an array");
    else {
      if (unmapped.payees.length !== unmapped.count) {
        fail(`unmapped.payees holds ${unmapped.payees.length} addresses, count says ${unmapped.count}`);
      }
      if (new Set(unmapped.payees.map((address) => address.toLowerCase())).size !== unmapped.payees.length) {
        fail("unmapped.payees contains a duplicate address");
      }
      for (const address of unmapped.payees) {
        if (!/^0x[0-9a-f]{40}$/.test(address)) fail(`unmapped.payees has a non-address ${JSON.stringify(address)}`);
      }
    }
    if (!unmapped.definition) fail("unmapped.definition is empty");
    if (!unmapped.list_derivation) fail("unmapped.list_derivation is empty");
  }

  if (!Array.isArray(record.top_payees) || record.top_payees.length === 0) fail("top_payees is empty");
  else {
    for (let index = 0; index < record.top_payees.length; index += 1) {
      const entry = record.top_payees[index];
      if (!/^0x[0-9a-f]{40}$/.test(entry.payee)) fail(`top_payees[${index}].payee is not an address`);
      if (!finite(entry.transfers)) fail(`top_payees[${index}].transfers is not a finite count`);
      if (!Array.isArray(entry.hosts) || entry.hosts.length === 0) fail(`top_payees[${index}].hosts is empty`);
      if (index > 0 && entry.transfers > record.top_payees[index - 1].transfers) {
        fail(`top_payees is not sorted by descending transfers at index ${index}`);
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(`non-fleet buyer capture is not traceable: ${problems.join("; ")}`);
  }
}

/** The one-sentence answer the page prints: the class, the figures and the two negatives. */
export function nonFleetBuyerHeadline(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): string {
  const f = record.figures;
  return (
    `The ${formatNonFleetCount(f.senders)} neither-payee senders are multi-seller buyers: ` +
    `${formatNonFleetCount(f.distinct_payees)} distinct payees over ${formatNonFleetCount(f.transfers)} sender→payee links, ` +
    `a median of ${formatNonFleetCount(f.median_payees_per_sender)} payees each (${formatNonFleetCount(f.senders_with_one_payee)} pay just one), ` +
    `and ${formatNonFleetCount(f.payees_in_sweep_map)} of the ${formatNonFleetCount(f.distinct_payees)} payees map to ` +
    `${formatNonFleetCount(f.hosts)} hosts.`
  );
}

/** Fleet and one-off are named as different classes, not as this one. */
export function nonFleetBuyerClassContext(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): string {
  const c = record.fleet_context;
  const clashOnly = c.rest_breakdown.pay_clashofcoins_only ?? 0;
  return (
    `${record.class.not_fleet} The same R756 capture holds ${formatNonFleetCount(c.senders)} senders: ` +
    `${formatNonFleetCount(c.both_fleet_payees)} pay both fleet payees ` +
    `(${formatNonFleetCount(c.fleet_hourly)} hourly pair-payers — the fleet — and ${formatNonFleetCount(c.irregular_pair_payers)} ` +
    `irregular pair-payers), and ${formatNonFleetCount(c.rest)} do not pay both. Of those ${formatNonFleetCount(c.rest)}, ` +
    `${formatNonFleetCount(record.figures.senders)} pay neither fleet payee (this class) and ${formatNonFleetCount(clashOnly)} ` +
    `pay clashofcoins only. ${record.class.not_one_off}`
  );
}

/** The 50 unmapped payees: the count, what unmapped means, and that they are not the market. */
export function unmappedPayeesSentence(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): string {
  const u = record.unmapped;
  const sweep = record.source.inputs.find((input) => input.file.includes("host-sweep"));
  return (
    `${formatNonFleetCount(u.count)} of the ${formatNonFleetCount(record.figures.distinct_payees)} payees are unmapped: ` +
    "present in the payee set of the neither-payee senders, but absent from the " +
    `${sweep?.at.slice(0, 10) ?? "2026-12-20"} host sweep's payee → host map ` +
    "(its payTo and accepts[].payTo) — unlabelled sellers or non-x402 addresses. They are a gap in the host join, not a separate market."
  );
}

/** The dated provenance line, including the re-derivation date for the 50 addresses. */
export function nonFleetBuyerSourceSentence(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): string {
  const sweep = record.source.inputs.find((input) => input.file.includes("host-sweep"));
  return (
    `Source: R810, measured ${record.measured_on} (captured ${record.captured_at.slice(11, 16)} UTC), ` +
    `${record.source.file} (sha256 ${record.source.sha256.slice(0, 12)}…). Inputs: the R756 logs ` +
    `(blocks ${record.derivation.block_range[0]}–${record.derivation.block_range[1]}, ${record.derivation.r756_transfer_log_rows.toLocaleString("en-US")} rows) ` +
    `and the ${sweep?.at.slice(0, 10) ?? "2026-12-20"} host sweep. ${record.units.transfers} ` +
    `The unmapped addresses were re-derived on ${record.unmapped.list_derived_on} using the R810 predicate; ` +
    `the R810 capture recorded the count, not the list.`
  );
}

/** The figure cells: label + value, both read from the record. */
export function nonFleetBuyerFigures(record: NonFleetBuyerRecord = NON_FLEET_BUYERS): { label: string; value: string }[] {
  const f = record.figures;
  return [
    { label: "neither-payee senders", value: formatNonFleetCount(f.senders) },
    { label: "distinct payees", value: formatNonFleetCount(f.distinct_payees) },
    { label: "sender→payee links", value: formatNonFleetCount(f.transfers) },
    { label: "median payees per sender", value: formatNonFleetCount(f.median_payees_per_sender) },
    { label: "senders paying one payee", value: formatNonFleetCount(f.senders_with_one_payee) },
    { label: "payees mapped to hosts", value: formatNonFleetCount(f.payees_in_sweep_map) },
    { label: "hosts behind those payees", value: formatNonFleetCount(f.hosts) },
    { label: "unmapped payees", value: formatNonFleetCount(f.unmapped_payees) },
  ];
}
