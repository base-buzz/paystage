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
  /** #790/R132: which protocol version the challenge was written in. Recorded, never inferred on the page. */
  x402Version?: 1 | 2 | null;
  /** #790: one of readable, stale_path, parse_failure, unreachable, wrong_state — there is no `failed` bucket. */
  challengeClass?: string | null;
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
  x402Version: 1 | 2 | null;
  challengeClass: string | null;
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
      x402Version: probe.x402Version ?? versionOfProbe(probe),
      challengeClass: probe.challengeClass ?? classOfProbe(probe),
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
  /** Hosts probed — a diagnostic, never the seller count (#803). The payee count lives in `payee-sweep.ts`. */
  hostsProbed: number;
  probes: number;
  answered402: number;
  readableChallenges: number;
  entries: number;
  /** #790/R132: the readable challenges split by the version the reader actually read. */
  v1: number;
  v2: number;
  unreadable: number;
  stalePath: number;
  parseFailure: number;
  unreachable: number;
  wrongState: number;
  windowFrom: string | null;
  windowTo: string | null;
}

/** Every figure on the page is derived here; none is typed into the copy. */
export function advertisedSummary(record: AdvertisedPriceRecord = ADVERTISED_PRICES): AdvertisedSummary {
  const probes = record.probes;
  const readable = probes.filter((probe) => probe.accepts.some((accept) => accept.amountField !== null));
  const classOf = (probe: AdvertisedProbe) => probe.challengeClass ?? classOfProbe(probe);
  return {
    hostsProbed: new Set(probes.map((probe) => probe.host)).size,
    probes: probes.length,
    answered402: probes.filter((probe) => probe.status === 402).length,
    readableChallenges: readable.length,
    entries: probes.reduce((total, probe) => total + probe.accepts.length, 0),
    v1: readable.filter((probe) => (probe.x402Version ?? versionOfProbe(probe)) === 1).length,
    v2: readable.filter((probe) => (probe.x402Version ?? versionOfProbe(probe)) === 2).length,
    unreadable: probes.length - readable.length,
    stalePath: probes.filter((probe) => classOf(probe) === "stale_path").length,
    parseFailure: probes.filter((probe) => classOf(probe) === "parse_failure").length,
    unreachable: probes.filter((probe) => classOf(probe) === "unreachable").length,
    wrongState: probes.filter((probe) => classOf(probe) === "wrong_state").length,
    windowFrom: record.capture.window.from,
    windowTo: record.capture.window.to,
  };
}

const number = new Intl.NumberFormat("en-US");

/**
 * How many hosts, how many challenges, and the capture window — with the unparsed probes named as a
 * count rather than left for the table to imply.
 *
 * #803/R144: this sentence used to call the host count "sellers". It no longer does. The published
 * seller count is distinct payees (see `payee-sweep.ts`); the number here is **hosts probed**, a
 * diagnostic, and the copy says so in the same sentence.
 */
export function coverageSentence(summary: AdvertisedSummary = advertisedSummary()): string {
  const hosts = number.format(summary.hostsProbed);
  const probes = number.format(summary.probes);
  const answered = number.format(summary.answered402);
  const readable = number.format(summary.readableChallenges);
  const entries = number.format(summary.entries);
  const unreadable = number.format(summary.unreadable);
  const from = summary.windowFrom ?? "an unrecorded date";
  const to = summary.windowTo ?? "an unrecorded date";
  return (
    `${hosts} hosts were probed ${probes === hosts ? "once each" : `once (${probes} probes)`}, between ${from} and ${to}. ` +
    `That is a host count, not a seller count: the seller figure on this page is distinct payees, measured on the payee sweep above. ` +
    `${answered} answered a 402; ${readable} of those carried a readable accepts[] block, yielding ${entries} advertised payment ` +
    `options. ${unreadable} probe${unreadable === "1" ? " is" : "s are"} unreadable, and each one keeps its cause ` +
    `(${summary.stalePath} stale path, ${summary.parseFailure} parse failure, ${summary.unreachable} unreachable, ${summary.wrongState} wrong state) ` +
    `— a missing price is not one bucket, and no probe is dropped because it did not parse.`
  );
}

/**
 * #790/R132: the coverage sentence a reader needs to know what the parser can read. The version split
 * is printed, not assumed: a page that says only "readable" lets a reader believe every seller speaks
 * the same protocol, which is exactly how the one v1 challenge was lost.
 */
export function versionSplitSentence(summary: AdvertisedSummary = advertisedSummary()): string {
  const v2 = number.format(summary.v2);
  const v1 = number.format(summary.v1);
  const unreadable = number.format(summary.unreadable);
  return (
    `Of ${number.format(summary.probes)} captured challenges: ${v2} readable x402 v2, ${v1} readable x402 v1, ` +
    `${unreadable} unreadable. The split is counted from the version recorded on each parsed challenge, so the ` +
    `reader\'s coverage is stated rather than assumed.`
  );
}

/** The version the stored challenge used, for a record captured before #790 recorded it explicitly. */
function versionOfProbe(probe: AdvertisedProbe): 1 | 2 | null {
  const fields = new Set(probe.accepts.map((accept) => accept.amountField));
  if (fields.has("maxAmountRequired")) return 1;
  if (fields.has("amount")) return 2;
  return null;
}

/** The stored class, for a record captured before #790 recorded it explicitly. Never `failed`. */
function classOfProbe(probe: AdvertisedProbe): string {
  if (probe.accepts.some((accept) => accept.amountField !== null) && versionOfProbe(probe) !== null) return "readable";
  if (probe.status === 404) return "stale_path";
  if (probe.status === null || probe.status === undefined || probe.outcome === "timeout") return "unreachable";
  if (probe.status === 402) return "parse_failure";
  return "wrong_state";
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
  "A challenge that does not parse is counted in its own row and class, with the status it returned. It is not dropped, it does not disappear from the row count, and it is never folded into a bucket called failed. A host with no readable payTo is counted in the no address line, never as a seller.",
] as const;
