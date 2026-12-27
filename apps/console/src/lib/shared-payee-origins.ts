/**
 * #2012 / R894 (read 2026-12-25) — the shared seller row `0x480cd4` is four origins, not one host,
 * and its 24h buyers are the listed buyers at a shorter window.
 *
 * x402scan's seller row for `0x480cd4` is 17 tx / 9 buyers / $3.477 (24h), 279 tx / 61 buyers (7d)
 * and 1,046 tx / 115 buyers (30d); its recipient page lists four origins — `api.bitrefill.com`,
 * `next.moonbeam.network`, `data.taifoon.dev`, `search.taifoon.dev`. All 9 of the 24h buyers are in
 * the 7d buyer set (9 of 9), so the "10 buyers" of the 24h row is the listed buyer population at a
 * shorter window, not a new cohort. One recipient address, four origins.
 *
 * Every figure and every label is read from the committed dated record
 * `shared-payee-origins.generated.json`; the labels are never typed into a component. The
 * host grouping is x402scan's recipient page, not our sweep: PayStage's payee-cohort record
 * (basePayers 976, reportedPayers7d 1,276, 2026-12-09T09:32:47Z → 2026-12-16T09:32:47Z) is a
 * different Base-7d definition and is never mixed into the 9/61 counts.
 */
import RECORD from "@/lib/shared-payee-origins.generated.json";

export type BuyerWindow = "24h" | "7d" | "30d";

export interface SharedPayeeOrigin {
  host: string;
  title: string;
}

export interface BuyerWindowCounts {
  tx: number;
  buyers: number;
  usd: number;
}

export interface SharedPayeeOriginLabels {
  headline: string;
  origins: string;
  buyers: string;
  windows: string;
  overlap: string;
  source: string;
  different_definition: string;
}

export interface SharedPayeeOriginsRecord {
  schema: string;
  row: number;
  subject: string;
  measured_on: string;
  captured_at: string;
  window: string;
  source: {
    file: string;
    note: string;
    read_on: string;
    statement: string;
    question: string;
    method: string;
  };
  payee: string;
  short: string;
  origins: SharedPayeeOrigin[];
  buyer_windows: Record<BuyerWindow, BuyerWindowCounts>;
  overlap: { "24hBuyersIn7d": number; of: number; buyerPages200: number };
  facilitator: string;
  labels: SharedPayeeOriginLabels;
  limits: string[];
}

export const SHARED_PAYEE_ORIGINS = RECORD as unknown as SharedPayeeOriginsRecord;

/** The dated record's copy — the panels print these strings, never typed numbers. */
export const SHARED_PAYEE_ORIGIN_LABELS = SHARED_PAYEE_ORIGINS.labels;

export const SHARED_PAYEE_ORIGIN_HOSTS = SHARED_PAYEE_ORIGINS.origins.map((origin) => origin.host);

export const SHARED_PAYEE_ORIGIN_PAYEE = SHARED_PAYEE_ORIGINS.payee;

/** The four origins, named in the record's order. */
export function sharedOriginHosts(record: SharedPayeeOriginsRecord = SHARED_PAYEE_ORIGINS): string[] {
  return record.origins.map((origin) => origin.host);
}

/**
 * The payee-cluster display label for the row that contains the shared payee. The 2026-12-20
 * cluster sweep labels the cluster `api.bitrefill.com` with one host; R894's recipient page names
 * four origins for the same address, so the page label uses the four origins instead of one host.
 */
export function sharedRowClusterLabel(record: SharedPayeeOriginsRecord = SHARED_PAYEE_ORIGINS): string {
  return `the shared ${record.short} row (four origins: ${record.origins.map((origin) => origin.host).join(", ")})`;
}

/** True when the cluster row contains the shared payee the origin record describes. */
export function clusterHasSharedRow(payees: string[], record: SharedPayeeOriginsRecord = SHARED_PAYEE_ORIGINS): boolean {
  const shared = record.payee.toLowerCase();
  return payees.some((payee) => String(payee).toLowerCase() === shared);
}

/** "9 buyers (24h)" — a count always carries its window. */
export function buyerCountWithWindow(window: BuyerWindow, record: SharedPayeeOriginsRecord = SHARED_PAYEE_ORIGINS): string {
  return `${record.buyer_windows[window].buyers} buyers (${window})`;
}

/**
 * Refuse a record that cannot support the label. The panels run this before rendering: a missing
 * source or date, fewer than four origins, a count that disagrees with the overlap, or a label that
 * names one host only throws rather than printing a sourced-looking sentence.
 */
export function assertSharedPayeeOriginsTraceable(record: SharedPayeeOriginsRecord = SHARED_PAYEE_ORIGINS): void {
  const problems: string[] = [];
  const fail = (problem: string) => problems.push(problem);
  const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;

  if (record.schema !== "paystage-shared-payee-origins/v1") fail(`schema is ${JSON.stringify(record.schema)}`);
  if (record.row !== 2012) fail(`row is ${JSON.stringify(record.row)}, expected 2012`);
  if (record.subject !== "R894") fail(`subject is ${JSON.stringify(record.subject)}, expected R894`);
  if (record.measured_on !== "2026-12-25") fail(`measured_on is ${JSON.stringify(record.measured_on)}, expected 2026-12-25`);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(record.captured_at ?? "")) fail("captured_at is not an ISO timestamp");
  if (record.source?.read_on !== record.measured_on) fail("source.read_on disagrees with measured_on");
  if (!/r894-shared-row-four-origins-2026-12-25\.json/.test(record.source?.file ?? "")) fail("source.file is not the R894 capture");
  if (!/x402scan seller row, read 2026-12-25 \(R894\)/.test(record.source?.statement ?? "")) fail("source.statement is not the dated x402scan source");
  if (!record.source?.question) fail("source.question is empty");

  if (record.payee !== "0x480cd46e6fade651a0437deadda53d5c8e7d846a") fail(`payee is ${JSON.stringify(record.payee)}`);
  if (record.short !== "0x480cd4") fail(`short is ${JSON.stringify(record.short)}`);

  const hosts = (record.origins ?? []).map((origin) => origin.host);
  if (hosts.length !== 4) fail(`origins has ${hosts.length} hosts, expected 4`);
  const wantedHosts = ["api.bitrefill.com", "next.moonbeam.network", "data.taifoon.dev", "search.taifoon.dev"];
  for (const host of wantedHosts) {
    if (!hosts.includes(host)) fail(`origins does not name ${host}`);
  }
  for (const origin of record.origins ?? []) {
    if (!origin.title) fail(`origin ${origin.host} has no title`);
  }

  const windows = record.buyer_windows ?? ({} as Record<BuyerWindow, BuyerWindowCounts>);
  const expected: [BuyerWindow, { tx: number; buyers: number; usd: number }][] = [
    ["24h", { tx: 17, buyers: 9, usd: 3.477 }],
    ["7d", { tx: 279, buyers: 61, usd: 599.188 }],
    ["30d", { tx: 1046, buyers: 115, usd: 1744.079 }],
  ];
  for (const [window, counts] of expected) {
    const actual = windows[window];
    if (!actual) {
      fail(`buyer_windows.${window} is missing`);
      continue;
    }
    if (actual.tx !== counts.tx) fail(`buyer_windows.${window}.tx is ${JSON.stringify(actual.tx)}, expected ${counts.tx}`);
    if (actual.buyers !== counts.buyers) fail(`buyer_windows.${window}.buyers is ${JSON.stringify(actual.buyers)}, expected ${counts.buyers}`);
    if (actual.usd !== counts.usd) fail(`buyer_windows.${window}.usd is ${JSON.stringify(actual.usd)}, expected ${counts.usd}`);
  }

  const overlap = record.overlap;
  if (!finite(overlap?.["24hBuyersIn7d"])) fail("overlap.24hBuyersIn7d is not a count");
  if (!finite(overlap?.of)) fail("overlap.of is not a count");
  if (overlap?.["24hBuyersIn7d"] !== 9) fail(`overlap.24hBuyersIn7d is ${JSON.stringify(overlap?.["24hBuyersIn7d"])}, expected 9`);
  if (overlap?.of !== 9) fail(`overlap.of is ${JSON.stringify(overlap?.of)}, expected 9`);
  if (finite(overlap?.["24hBuyersIn7d"]) && finite(windows["24h"]?.buyers) && overlap["24hBuyersIn7d"] > windows["24h"].buyers) {
    fail("overlap.24hBuyersIn7d exceeds the 24h buyer count");
  }
  if (finite(overlap?.of) && finite(windows["7d"]?.buyers) && overlap.of > windows["7d"].buyers) {
    fail("overlap.of exceeds the 7d buyer count");
  }
  if (record.facilitator !== "coinbase") fail(`facilitator is ${JSON.stringify(record.facilitator)}, expected coinbase`);

  const labels = record.labels ?? ({} as SharedPayeeOriginLabels);
  const originCopy = `${labels.headline ?? ""} ${labels.origins ?? ""}`;
  for (const host of wantedHosts) {
    if (!originCopy.includes(host)) fail(`labels.headline and labels.origins do not name ${host}`);
  }
  for (const [key, pattern, description] of [
    ["buyers", /listed buyers/i, "calls the 24h buyers the listed buyers"],
    ["buyers", /9\/9/, "states the 9/9 overlap"],
    ["buyers", /no new buyer/i, "says the row adds no new buyer"],
    ["windows", /9 buyers \(24h\)/, "puts the 24h window on the 9-buyer count"],
    ["windows", /61 buyers \(7d\)/, "puts the 7d window on the 61-buyer count"],
    ["windows", /115 buyers \(30d\)/, "puts the 30d window on the 115-buyer count"],
    ["overlap", /9 of 9/, "states 9 of 9 in the overlap label"],
    ["source", /2026-12-25/, "dates the source"],
    ["source", /R894/, "names R894"],
    ["source", /not a live walk today/i, "says the read is not a live walk today"],
    ["different_definition", /basePayers 976/, "keeps the paystage 976 definition named separately"],
    ["different_definition", /reportedPayers7d 1,276/, "keeps the paystage 1,276 definition named separately"],
  ] as [keyof SharedPayeeOriginLabels, RegExp, string][]) {
    if (!pattern.test(labels[key] ?? "")) fail(`labels.${key} does not ${description}`);
  }

  if (problems.length > 0) {
    throw new Error(`shared-payee-origins: ${problems.join("; ")}`);
  }
}
