/**
 * #1949 / R807 (read 2026-12-24) — the shared seller row and the overlap of senders paying both
 * 0x480cd4 and 0x3574.
 *
 * The 6 senders paying both payees are all listed x402scan buyers and multi-seller buyers
 * (`unique_sellers` 24–352); only 27 of their 15,912 7-day Base USDC transfers go to the shared
 * address. The 46 listed buyers of the shared address made 18,262 transfers: 188 to the shared
 * address and 84% to 765 other x402scan seller rows.
 *
 * x402scan's seller rows are keyed by recipient address only — no host/name field — so the copy
 * must not imply that x402scan names moonbeam or bitrefill for these rows. The overlap is not the
 * shared payee's demand: the 6 are general multi-seller buyers, not either host's customers.
 *
 * Every figure and every label is read from the committed dated record
 * `shared-payee-overlap.generated.json`; `assertSharedSellerOverlapTraceable` refuses a record whose
 * parts disagree, and the labels are never typed into a component.
 */
import RECORD from "@/lib/shared-payee-overlap.generated.json";

export interface OverlapSellerRow {
  short: string;
  address: string;
  tx_count: number;
  unique_buyers: number;
  total_amount_usd: number;
}

export interface SharedSellerOverlapLabels {
  headline: string;
  six_buyers: string;
  seller_rows: string;
  listed_buyers: string;
  rule: string;
}

export interface SharedSellerOverlapRecord {
  schema: string;
  row: number;
  subject: string;
  measured_on: string;
  captured_at: string;
  window: string;
  source: {
    file: string;
    note: string;
    sha256: string;
    read_on: string;
    question: string;
    method: string;
    address_source: string;
  };
  addresses: {
    shared: { short: string; address: string; hosts: string[]; host_grouping_source: string };
    own: { short: string; address: string; hosts: string[]; host_grouping_source: string };
  };
  overlap_six: {
    senders: number;
    all_listed_x402scan_buyers: boolean;
    unique_sellers: number[];
    unique_sellers_min: number;
    unique_sellers_max: number;
    addresses: string[];
    transfers_7d: number;
    distinct_payees: number;
    to_shared: number;
    to_own: number;
    x402scan_seller_payees: number;
    transfers_to_sellers: number;
  };
  forty_six: {
    listed_buyers: number;
    unique_sellers_distribution: Record<string, number>;
    transfers_7d: number;
    distinct_payees: number;
    to_shared: number;
    to_own: number;
    x402scan_seller_payees: number;
    transfers_to_sellers: number;
  };
  x402scan_seller_rows: {
    address_only: boolean;
    host_name_field: boolean;
    rows: OverlapSellerRow[];
    note: string;
  };
  ratios: {
    six_to_seller_pct: number;
    six_to_seller_pct_exact: string;
    forty_six_to_seller_pct: number;
    overlap_to_shared_pct_of_six_transfers: string;
  };
  labels: SharedSellerOverlapLabels;
  limits: string[];
}

export const SHARED_SELLER_OVERLAP = RECORD as unknown as SharedSellerOverlapRecord;

/** The dated record's copy — the components print these strings, never typed numbers. */
export const SHARED_SELLER_OVERLAP_LABELS = SHARED_SELLER_OVERLAP.labels;

/** The rule first: the overlap is not the shared payee's demand. */
export const SHARED_SELLER_OVERLAP_RULE = SHARED_SELLER_OVERLAP_LABELS.rule;

export const SHARED_SELLER_OVERLAP_SOURCE_FILE = SHARED_SELLER_OVERLAP.source.file;
export const SHARED_SELLER_OVERLAP_CAPTURE_DATE = SHARED_SELLER_OVERLAP.measured_on;

/**
 * Refuse a record that cannot support the label. The components run this before rendering: a
 * missing source, date, address-only flag, or two parts that disagree throw rather than print a
 * sourced-looking sentence.
 */
export function assertSharedSellerOverlapTraceable(record: SharedSellerOverlapRecord = SHARED_SELLER_OVERLAP): void {
  const problems: string[] = [];
  const fail = (problem: string) => problems.push(problem);
  const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;

  if (record.schema !== "paystage-shared-payee-overlap/v1") fail(`schema is ${JSON.stringify(record.schema)}`);
  if (record.row !== 1949) fail(`row is ${JSON.stringify(record.row)}, expected 1949`);
  if (record.subject !== "R807") fail(`subject is ${JSON.stringify(record.subject)}, expected R807`);
  if (record.measured_on !== "2026-12-24") fail(`measured_on is ${JSON.stringify(record.measured_on)}, expected 2026-12-24`);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(record.captured_at ?? "")) fail("captured_at is not an ISO timestamp");
  if (record.source?.read_on !== record.measured_on) fail("source.read_on disagrees with measured_on");
  if (!/r807-overlap-senders-2026-12-24\.json/.test(record.source?.file ?? "")) fail("source.file is not the R807 capture");
  if (!/^[0-9a-f]{64}$/.test(record.source?.sha256 ?? "")) fail("source.sha256 is not a 64-hex digest");
  if (!record.source?.question) fail("source.question is empty");

  const shared = record.addresses?.shared;
  const own = record.addresses?.own;
  if (!/^0x480cd4/i.test(shared?.address ?? "")) fail(`addresses.shared is ${JSON.stringify(shared?.address)}`);
  if (!/^0x3574/i.test(own?.address ?? "")) fail(`addresses.own is ${JSON.stringify(own?.address)}`);
  if (!(shared?.hosts?.length >= 2)) fail("addresses.shared.hosts does not carry the shared row's host grouping");
  if (!(own?.hosts?.length >= 1)) fail("addresses.own.hosts is empty");

  const six = record.overlap_six;
  if (!finite(six?.senders)) fail("overlap_six.senders is not a count");
  if (six?.senders !== 6) fail(`overlap_six.senders is ${JSON.stringify(six?.senders)}, expected 6`);
  if (six?.all_listed_x402scan_buyers !== true) fail("overlap_six.all_listed_x402scan_buyers is not true");
  if (!Array.isArray(six?.unique_sellers) || six.unique_sellers.length !== 6) fail("overlap_six.unique_sellers is not six values");
  else {
    if (six.unique_sellers.some((value) => !finite(value))) fail("overlap_six.unique_sellers has a non-numeric value");
    if (Math.min(...six.unique_sellers) !== six.unique_sellers_min) fail("unique_sellers_min disagrees with unique_sellers");
    if (Math.max(...six.unique_sellers) !== six.unique_sellers_max) fail("unique_sellers_max disagrees with unique_sellers");
  }
  if (six?.unique_sellers_min !== 24) fail(`unique_sellers_min is ${JSON.stringify(six?.unique_sellers_min)}, expected 24`);
  if (six?.unique_sellers_max !== 352) fail(`unique_sellers_max is ${JSON.stringify(six?.unique_sellers_max)}, expected 352`);
  if (!Array.isArray(six?.addresses) || six.addresses.length !== six?.senders) {
    fail("overlap_six.addresses does not name one address per overlapping sender");
  }
  if (six?.transfers_7d !== 15912) fail(`overlap_six.transfers_7d is ${JSON.stringify(six?.transfers_7d)}, expected 15912`);
  if (six?.distinct_payees !== 1374) fail(`overlap_six.distinct_payees is ${JSON.stringify(six?.distinct_payees)}, expected 1374`);
  if (six?.to_shared !== 27) fail(`overlap_six.to_shared is ${JSON.stringify(six?.to_shared)}, expected 27`);
  if (six?.to_own !== 11) fail(`overlap_six.to_own is ${JSON.stringify(six?.to_own)}, expected 11`);
  if (six?.x402scan_seller_payees !== 744) fail(`overlap_six.x402scan_seller_payees is ${JSON.stringify(six?.x402scan_seller_payees)}, expected 744`);
  if (six?.transfers_to_sellers !== 13423) fail(`overlap_six.transfers_to_sellers is ${JSON.stringify(six?.transfers_to_sellers)}, expected 13423`);
  if (finite(six?.transfers_to_sellers) && finite(six?.transfers_7d) && finite(six?.to_shared) && finite(six?.to_own)) {
    if (six.to_shared + six.to_own + six.transfers_to_sellers > six.transfers_7d) {
      fail("overlap_six transfers to shared + own + seller exceed the 7-day transfers");
    }
  }

  const fortySix = record.forty_six;
  if (fortySix?.listed_buyers !== 46) fail(`forty_six.listed_buyers is ${JSON.stringify(fortySix?.listed_buyers)}, expected 46`);
  if (fortySix?.transfers_7d !== 18262) fail(`forty_six.transfers_7d is ${JSON.stringify(fortySix?.transfers_7d)}, expected 18262`);
  if (fortySix?.distinct_payees !== 1436) fail(`forty_six.distinct_payees is ${JSON.stringify(fortySix?.distinct_payees)}, expected 1436`);
  if (fortySix?.to_shared !== 188) fail(`forty_six.to_shared is ${JSON.stringify(fortySix?.to_shared)}, expected 188`);
  if (fortySix?.to_own !== 11) fail(`forty_six.to_own is ${JSON.stringify(fortySix?.to_own)}, expected 11`);
  if (fortySix?.x402scan_seller_payees !== 765) fail(`forty_six.x402scan_seller_payees is ${JSON.stringify(fortySix?.x402scan_seller_payees)}, expected 765`);
  if (fortySix?.transfers_to_sellers !== 15357) fail(`forty_six.transfers_to_sellers is ${JSON.stringify(fortySix?.transfers_to_sellers)}, expected 15357`);
  if (finite(fortySix?.transfers_to_sellers) && finite(fortySix?.transfers_7d)) {
    if (Math.round((fortySix.transfers_to_sellers / fortySix.transfers_7d) * 100) !== record.ratios?.forty_six_to_seller_pct) {
      fail("forty_six_to_seller_pct does not re-derive from transfers_to_sellers / transfers_7d");
    }
  }
  if (finite(six?.transfers_to_sellers) && finite(six?.transfers_7d)) {
    if (Math.round((six.transfers_to_sellers / six.transfers_7d) * 100) !== record.ratios?.six_to_seller_pct) {
      fail("six_to_seller_pct does not re-derive from transfers_to_sellers / transfers_7d");
    }
  }

  const sellerRows = record.x402scan_seller_rows;
  if (sellerRows?.address_only !== true) fail("x402scan_seller_rows.address_only is not true");
  if (sellerRows?.host_name_field !== false) fail("x402scan_seller_rows.host_name_field is not false");
  if (!Array.isArray(sellerRows?.rows) || sellerRows.rows.length !== 2) fail("x402scan_seller_rows.rows is not the shared and own rows");
  else {
    const sharedRow = sellerRows.rows.find((row) => row.short === "0x480cd4");
    const ownRow = sellerRows.rows.find((row) => row.short === "0x3574");
    if (!sharedRow) fail("x402scan_seller_rows has no 0x480cd4 row");
    else {
      if (sharedRow.tx_count !== 24) fail(`0x480cd4 tx_count is ${sharedRow.tx_count}, expected 24`);
      if (sharedRow.unique_buyers !== 10) fail(`0x480cd4 unique_buyers is ${sharedRow.unique_buyers}, expected 10`);
      if (sharedRow.total_amount_usd !== 23.662) fail(`0x480cd4 total_amount_usd is ${sharedRow.total_amount_usd}, expected 23.662`);
    }
    if (!ownRow) fail("x402scan_seller_rows has no 0x3574 row");
    else {
      if (ownRow.tx_count !== 5) fail(`0x3574 tx_count is ${ownRow.tx_count}, expected 5`);
      if (ownRow.unique_buyers !== 4) fail(`0x3574 unique_buyers is ${ownRow.unique_buyers}, expected 4`);
      if (ownRow.total_amount_usd !== 0.007028) fail(`0x3574 total_amount_usd is ${ownRow.total_amount_usd}, expected 0.007028`);
    }
  }

  const labels = record.labels ?? ({} as SharedSellerOverlapLabels);
  const required: [keyof SharedSellerOverlapLabels, RegExp, string][] = [
    ["headline", /not the shared payee's demand/i, "says the overlap is not the shared payee's demand"],
    ["headline", /multi-seller/i, "calls the senders multi-seller buyers"],
    ["headline", /unique_sellers 24–352/i, "cites unique_sellers 24–352"],
    ["headline", /27 of their 15,912 transfers/i, "cites 27 of 15,912"],
    ["six_buyers", /6 overlapping senders/i, "names the 6 overlapping senders"],
    ["six_buyers", /listed x402scan buyers/i, "says they are listed x402scan buyers"],
    ["six_buyers", /15,912 Base USDC transfers/i, "cites the 15,912 transfers"],
    ["listed_buyers", /46 listed buyers/i, "cites the 46 listed buyers"],
    ["listed_buyers", /18,262 transfers/i, "cites the 18,262 transfers"],
    ["listed_buyers", /188 to the shared address/i, "cites the 188 transfers to the shared address"],
    ["listed_buyers", /84%/i, "cites the 84%"],
    ["listed_buyers", /765 other x402scan seller rows/i, "cites the 765 other seller rows"],
    ["seller_rows", /address-only/i, "says the seller rows are address-only"],
    ["seller_rows", /no host\/name field/i, "says there is no host/name field"],
    ["seller_rows", /0x480cd4 = 24 tx · 10 buyers/i, "cites the 0x480cd4 row"],
    ["seller_rows", /0x3574 = 5 tx · 4 buyers/i, "cites the 0x3574 row"],
    ["seller_rows", /names neither moonbeam nor bitrefill/i, "says x402scan names neither host"],
    ["rule", /not the shared payee's demand/i, "keeps the demand non-claim"],
    ["rule", /not moonbeam or bitrefill customers/i, "says the senders are not either host's customers"],
  ];
  for (const [key, pattern, description] of required) {
    if (!pattern.test(labels[key] ?? "")) fail(`labels.${key} ${description}`);
  }

  if (problems.length > 0) {
    throw new Error(`shared-seller-overlap: ${problems.join("; ")}`);
  }
}
