/**
 * The advertised-price record behind `/price-index/advertised` (#773).
 *
 * R122 found that 17 of 22 probed quote routes charged for the quote, and that the price was
 * already public in the unpaid 402 challenge. This module reads the committed capture and turns
 * each probe into either one row per `accepts[]` entry or a single failure row — never dropping a
 * probe because it did not answer, did not answer 402, or answered 402 with no readable block.
 *
 * **The amount is atomic units, kept as a string.** It is what the seller wrote in the challenge,
 * not a settled price and not converted to dollars here: the asset's decimals are the asset's
 * business, and a conversion would publish a number the seller never quoted.
 */
import generated from "@/lib/advertised-prices.generated.json";

export interface AdvertisedAccept {
  scheme: string | null;
  network: string | null;
  asset: string | null;
  payTo: string | null;
  /** The advertised amount, in the asset's atomic units, as the challenge wrote it. */
  maxAmountRequired: string | null;
  /** `maxAmountRequired` on x402 v1, `amount` on v2 — kept so the field is not silently renamed. */
  amountField: string | null;
}

export interface AdvertisedProbe {
  host: string;
  path: string;
  method: string;
  url: string;
  source: string;
  readAt: string;
  readDate: string;
  status: number | null;
  /** #788/R131: recorded per request, so a failure can never read as "no advertised price". */
  bytes?: number;
  elapsedMs?: number;
  attempt?: number;
  attempts?: number;
  outcome?: "ok" | "fetch_failure" | "not_found" | "timeout";
  challengeSource: "header" | "body" | null;
  challengeSha256: string | null;
  accepts: AdvertisedAccept[];
  failure: string | null;
}

export interface AdvertisedCapture {
  startedAt: string;
  finishedAt: string;
  window: { from: string | null; to: string | null };
  targets: number;
  probes: number;
  recording?: string;
}

export interface AdvertisedPriceRecord {
  schema: string;
  note: string;
  targetSource: { name: string; capturedOn: string | null; readFrom: string };
  capture: AdvertisedCapture;
  probes: AdvertisedProbe[];
}

export interface AdvertisedPriceRow extends AdvertisedAccept {
  key: string;
  host: string;
  method: string;
  url: string;
  readAt: string;
  readDate: string;
  status: number | null;
  challengeSource: "header" | "body" | null;
  failure: string | null;
}

export const ADVERTISED_PRICES = generated as unknown as AdvertisedPriceRecord;

const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/**
 * One row per `accepts[]` entry, or one row for a probe with nothing readable.
 *
 * The row count is the page's row count by construction, and `tests/advertised-prices.test.ts`
 * re-derives the same number from the artefact, so a filter added here turns the test red rather
 * than quietly shrinking the table.
 */
export function advertisedPriceRows(record: AdvertisedPriceRecord = ADVERTISED_PRICES): AdvertisedPriceRow[] {
  const rows: AdvertisedPriceRow[] = [];
  for (const probe of record.probes) {
    const base = {
      host: probe.host,
      method: probe.method,
      url: probe.url,
      readAt: probe.readAt,
      readDate: probe.readDate,
      status: probe.status,
      challengeSource: probe.challengeSource,
      failure: probe.failure,
    };
    if (probe.accepts.length === 0) {
      rows.push({
        ...base,
        key: `${probe.url}#unparsed`,
        scheme: null,
        network: null,
        asset: null,
        payTo: null,
        maxAmountRequired: null,
        amountField: null,
      });
      continue;
    }
    probe.accepts.forEach((accept, index) => {
      rows.push({ ...base, ...accept, key: `${probe.url}#${index}` });
    });
  }
  return rows;
}

export interface AdvertisedSummary {
  sellers: number;
  probes: number;
  answered402: number;
  readableChallenges: number;
  entries: number;
  failedProbes: number;
  notChallenged: number;
  unreachable: number;
  windowFrom: string | null;
  windowTo: string | null;
}

/** Every figure on the page is derived here; none is typed into the copy. */
export function advertisedSummary(record: AdvertisedPriceRecord = ADVERTISED_PRICES): AdvertisedSummary {
  const probes = record.probes;
  const readable = probes.filter((probe) => probe.accepts.length > 0);
  return {
    sellers: new Set(probes.map((probe) => probe.host)).size,
    probes: probes.length,
    answered402: probes.filter((probe) => probe.status === 402).length,
    readableChallenges: readable.length,
    entries: probes.reduce((total, probe) => total + probe.accepts.length, 0),
    failedProbes: probes.length - readable.length,
    notChallenged: probes.filter((probe) => probe.status !== 402).length,
    unreachable: probes.filter((probe) => probe.status === null).length,
    windowFrom: record.capture.window.from,
    windowTo: record.capture.window.to,
  };
}

const number = new Intl.NumberFormat("en-US");

/**
 * How many sellers, how many challenges, and the capture window — with the unparsed probes named
 * as a count rather than left for the table to imply.
 */
export function coverageSentence(summary: AdvertisedSummary = advertisedSummary()): string {
  const sellers = number.format(summary.sellers);
  const probes = number.format(summary.probes);
  const answered = number.format(summary.answered402);
  const readable = number.format(summary.readableChallenges);
  const entries = number.format(summary.entries);
  const failed = number.format(summary.failedProbes);
  const notChallenged = number.format(summary.notChallenged);
  const unreachable = number.format(summary.unreachable);
  const from = summary.windowFrom ?? "an unrecorded date";
  const to = summary.windowTo ?? "an unrecorded date";
  return (
    `${sellers} sellers were probed ${probes === sellers ? "once each" : `once (${probes} probes)`}, between ${from} and ${to}. ` +
    `${answered} answered a 402; ${readable} of those carried a readable accepts[] block, yielding ${entries} advertised payment ` +
    `options. ${failed} probe${failed === "1" ? " is" : "s are"} counted as unparsed or not a challenge (${notChallenged} answered ` +
    `something other than 402, ${unreachable} did not answer at all) — a failed parse is a row, not a dropped seller.`
  );
}

/** The amount as the challenge wrote it, grouped for reading. Never converted to dollars. */
export function atomicLabel(value: string | null): string {
  if (value === null || value.trim() === "") return "—";
  return /^\d+$/.test(value) ? BigInt(value).toLocaleString("en-US") : value;
}

/** `readAt` carries the time; the page shows the date every row is required to have. */
export function readDateOf(row: AdvertisedPriceRow): string {
  return isDate(row.readDate) ? row.readDate : "undated";
}

export const ADVERTISED_LIMITS = [
  "This is what sellers advertise in their unpaid challenge, not what they charge. A settled payment is a different number, and this page does not observe settlements.",
  "An advertised maxAmountRequired may exceed the settled price. It is the ceiling the challenge asks for, not a receipt.",
  "A challenge that failed to parse is counted below as its own row, with the status it returned. It is not dropped, and it does not disappear from the seller count.",
] as const;
