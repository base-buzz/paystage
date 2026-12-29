/**
 * Which x402 envelope a seller's 402 carries (#1616 / R589).
 *
 * x402 v2 puts the payment terms in a base64 `PAYMENT-REQUIRED` header; some older servers put the
 * same JSON (with `x402Version: 1`) in the response body and send no header at all. A client that
 * reads only the v2 header sees a v1-body-only seller as "no challenge" and cannot pay it. That is a
 * compatibility fact about the market, not a verdict on either seller or client.
 *
 * The committed capture `envelope-sample.capture.json` is R589's dated sample: 300 census hosts
 * with `lastCheck.httpStatus === 402`, deterministic `sha256(host)` sort, one probe each at the
 * sweep's method/path. 275 still answered 402: 269 v2 header, 5 v1 body only, 1 402 with no
 * challenge. The estimate this module publishes is for those 4,550 census 402 hosts, from that
 * sample - never for the whole market, and never as a bare percentage.
 *
 * Two rules the copy may not break, and the test checks:
 *
 *   - **the sample size and the date are printed** with the share;
 *   - **"v2-only" is never a description of the market** without the v1 exception beside it.
 */
import SAMPLE from "@/lib/envelope-sample.capture.json";
import { PAYEE_SWEEP, type PayeeSweepRow } from "@/lib/payee-sweep";

export type EnvelopeClass =
  | "v2-header"
  | "v1-body-only"
  | "v1-header"
  | "v2-body-only"
  | "402-no-challenge"
  | "not-402-today";

/** The envelope classes that make up a 402 answer - `not-402-today` is the absence of one. */
export const ENVELOPE_CLASSES_402: readonly EnvelopeClass[] = [
  "v2-header",
  "v1-body-only",
  "v1-header",
  "v2-body-only",
  "402-no-challenge",
];

export interface EnvelopeSampleRow {
  host: string;
  method: string;
  path: string;
  status: number | null;
  /** The class as the capture recorded it, mapped onto this module's vocabulary. */
  envelope: EnvelopeClass;
  /** The capture's own class string, kept so the mapping stays auditable. */
  recordedClass: string;
  payee: string | null;
}

export interface EnvelopeSample {
  schema: "402board-envelope-sample/v1";
  /** ISO instant the sample was probed, from the capture. */
  at: string;
  /** The date part, the unit every sentence carries. */
  date: string;
  population: number;
  sample: number;
  method: string;
  rows: EnvelopeSampleRow[];
  tally: Record<string, number>;
}

const CAPTURE = {
  at: "2026-12-18T06:27:32.357Z",
  population: 4550,
  sample: 300,
  method:
    "sha256(host) sort, first 300 of the 4,550 census hosts with lastCheck.httpStatus=402 and a sweep path; one probe each with the sweep method/path",
} as const;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The capture's class string → this module's vocabulary. A status class is simply no longer 402. */
export function mapRecordedClass(recorded: string): EnvelopeClass {
  switch (recorded) {
    case "v2-header":
      return "v2-header";
    case "v1-body":
      return "v1-body-only";
    case "v1-header":
      return "v1-header";
    case "v2-body":
      return "v2-body-only";
    case "402-no-challenge":
      return "402-no-challenge";
    default:
      // status-404 / status-400 / status-502 / status-503 / status-200 / no-response
      return "not-402-today";
  }
}

/** Validate one capture row by row; a malformed sample fails here rather than rendering a number. */
export function readEnvelopeSample(capture: unknown): EnvelopeSample {
  const candidate = capture as
    | { at?: unknown; population?: unknown; sample?: unknown; method?: unknown; tally?: unknown; results?: unknown }
    | null;
  if (!candidate || typeof candidate !== "object") throw new Error("envelope-class: the capture is not an object");
  if (typeof candidate.at !== "string" || Number.isNaN(Date.parse(candidate.at))) {
    throw new Error("envelope-class: the capture has no readable date");
  }
  const date = candidate.at.slice(0, 10);
  if (!DATE.test(date)) throw new Error(`envelope-class: the capture date "${candidate.at}" is not YYYY-MM-DD`);
  if (!Number.isInteger(candidate.population) || (candidate.population as number) <= 0) {
    throw new Error("envelope-class: the capture has no census 402 population");
  }
  if (!Array.isArray(candidate.results) || candidate.results.length === 0) {
    throw new Error("envelope-class: results[] is missing or empty");
  }
  if (candidate.sample !== candidate.results.length) {
    throw new Error(`envelope-class: sample ${String(candidate.sample)} != rows ${candidate.results.length}`);
  }
  const tally: Record<string, number> = {};
  const rows: EnvelopeSampleRow[] = [];
  const hosts = new Set<string>();
  for (const raw of candidate.results as Array<Record<string, unknown>>) {
    if (!raw || typeof raw.host !== "string" || raw.host.trim() === "") throw new Error("envelope-class: a row has no host");
    if (hosts.has(raw.host)) throw new Error(`envelope-class: duplicate host ${raw.host}`);
    hosts.add(raw.host);
    if (typeof raw.class !== "string") throw new Error(`envelope-class: ${raw.host} has no class`);
    tally[raw.class] = (tally[raw.class] ?? 0) + 1;
    rows.push({
      host: raw.host,
      method: typeof raw.method === "string" ? raw.method : "GET",
      path: typeof raw.path === "string" ? raw.path : "/",
      status: typeof raw.status === "number" ? raw.status : null,
      envelope: mapRecordedClass(raw.class),
      recordedClass: raw.class,
      payee: typeof raw.payTo === "string" ? raw.payTo : null,
    });
  }
  const stated = candidate.tally as Record<string, number> | undefined;
  if (stated) {
    for (const [key, value] of Object.entries(stated)) {
      if (tally[key] !== value) throw new Error(`envelope-class: tally ${key} ${value} != rows ${tally[key] ?? 0}`);
    }
  }
  return {
    schema: "402board-envelope-sample/v1",
    at: candidate.at,
    date,
    population: candidate.population as number,
    sample: rows.length,
    method: typeof candidate.method === "string" ? candidate.method : CAPTURE.method,
    rows,
    tally,
  };
}

/** The committed R589 sample - the research artefact, copied byte-for-byte and validated row by row. */
export const ENVELOPE_SAMPLE: EnvelopeSample = readEnvelopeSample(SAMPLE);

/** A host's envelope class from the dated sample, or null when it is not one of the 300 sampled. */
export function sampledEnvelope(host: string): EnvelopeClass | null {
  const clean = host.trim().toLowerCase();
  return ENVELOPE_SAMPLE.rows.find((row) => row.host.toLowerCase() === clean)?.envelope ?? null;
}

/** The hosts the sample saw answer 402 with an x402 v1 JSON body and no `PAYMENT-REQUIRED` header. */
export function v1BodyHosts(): EnvelopeSampleRow[] {
  return ENVELOPE_SAMPLE.rows.filter((row) => row.envelope === "v1-body-only");
}

/** The hosts the sample saw answer 402 with neither a header nor a body challenge. */
export function noChallengeHosts(): EnvelopeSampleRow[] {
  return ENVELOPE_SAMPLE.rows.filter((row) => row.envelope === "402-no-challenge");
}

/** The sampled hosts that still answered 402 - the denominator of every 402 share here. */
export function sampled402Count(): number {
  return ENVELOPE_SAMPLE.rows.filter((row) => row.status === 402).length;
}

/** Rows that no longer answer 402 at the swept path, by the status they gave. */
export function sampledNot402(): EnvelopeSampleRow[] {
  return ENVELOPE_SAMPLE.rows.filter((row) => row.envelope === "not-402-today");
}

/** Wilson 95% score interval for a proportion, so a 5-of-275 share carries its uncertainty. */
export function wilson95(successes: number, trials: number): { low: number; high: number } {
  if (trials <= 0) return { low: 0, high: 1 };
  const z = 1.959963984540054;
  const p = successes / trials;
  const denominator = 1 + (z * z) / trials;
  const centre = (p + (z * z) / (2 * trials)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) / denominator;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export interface EnvelopeCompatibility {
  date: string;
  /** 402 answers still standing in the sample. */
  sampled402: number;
  /** Of those, v1 body only. */
  v1Body: number;
  /** Census 402 hosts the sample is drawn from. */
  population: number;
  /** Point estimate of census 402 hosts a v2-only client cannot pay. */
  estimated: number;
  /** Wilson 95% interval of that estimate, in hosts. */
  low: number;
  high: number;
  /** `1.8` - one decimal, the number the copy quotes. */
  share: string;
}

/**
 * The compatibility line, derived from the sample - never typed.
 *
 * "a v2-only client" is a client that reads only the `PAYMENT-REQUIRED` header; the exception is the
 * whole point of the sentence, so it cannot be dropped without failing the test.
 */
export function envelopeCompatibility(): EnvelopeCompatibility {
  const sampled402 = sampled402Count();
  const v1Body = v1BodyHosts().length;
  const interval = wilson95(v1Body, sampled402);
  const share = ((v1Body / sampled402) * 100).toFixed(1);
  const estimated = Math.round((v1Body / sampled402) * ENVELOPE_SAMPLE.population);
  const low = Math.round(interval.low * ENVELOPE_SAMPLE.population);
  const high = Math.round(interval.high * ENVELOPE_SAMPLE.population);
  return {
    date: ENVELOPE_SAMPLE.date,
    sampled402,
    v1Body,
    population: ENVELOPE_SAMPLE.population,
    estimated,
    low,
    high,
    share,
  };
}

/**
 * The compatibility sentence, from the fields above - the sample, the estimate and the date.
 *
 * The unit is host listings on purpose: the sample is one host listing per census host, and the
 * market-count guard refuses a count labelled "sellers" without one of the market's units.
 *
 * The formatter is passed in so the display surface owns the locale: this module carries numbers,
 * not thousands separators, and the sentence is still testable without a component.
 */
export function compatibilitySentence(
  line: EnvelopeCompatibility = envelopeCompatibility(),
  format: (value: number) => string = String,
): string {
  return (
    `a v2-only client cannot pay ~${line.share}% of current 402 sellers ` +
    `(${line.v1Body}/${line.sampled402} sampled host listings; ≈${format(line.estimated)} of ${format(line.population)} census host listings, ` +
    `95% CI ${format(line.low)}–${format(line.high)}), probed ${line.date}`
  );
}


export interface EnvelopeRead {
  class: EnvelopeClass;
  /** The x402 version the readable payload states, or null. */
  version: number | null;
  /** Where the challenge was read from - the header is v2's shape, the body is v1's. */
  source: "header" | "body" | null;
  accepts: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function decodeHeader(value: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(Buffer.from(value, "base64").toString("utf8")));
  } catch {
    try {
      return asRecord(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    } catch {
      return null;
    }
  }
}

/**
 * Classify one 402 answer from the bytes it sent - the probe half of this row.
 *
 * The header is decoded first (v2's shape). A body with `accepts[]` and no header is v1-body-only.
 * A 402 with neither is `402-no-challenge`: the seller said "pay" and never said how.
 */
export function classifyEnvelopeResponse(status: number, headers: Headers, bodyText: string): EnvelopeRead {
  if (status !== 402) return { class: "not-402-today", version: null, source: null, accepts: 0 };
  const headerValue = headers.get("payment-required") ?? headers.get("x-payment-required");
  const header = headerValue ? decodeHeader(headerValue) : null;
  const headerAccepts = header && Array.isArray(header.accepts) ? header.accepts.length : 0;
  const headerVersion = header && typeof header.x402Version === "number" ? header.x402Version : null;

  let body: Record<string, unknown> | null = null;
  try {
    body = asRecord(JSON.parse(bodyText));
  } catch {
    body = null;
  }
  const bodyAccepts = body && Array.isArray(body.accepts) ? body.accepts.length : 0;
  const bodyVersion = body && typeof body.x402Version === "number" ? body.x402Version : null;

  if (header && headerAccepts > 0) {
    return {
      class: headerVersion === 1 ? "v1-header" : "v2-header",
      version: headerVersion,
      source: "header",
      accepts: headerAccepts,
    };
  }
  if (body && bodyAccepts > 0) {
    return {
      class: bodyVersion === 2 ? "v2-body-only" : "v1-body-only",
      version: bodyVersion,
      source: "body",
      accepts: bodyAccepts,
    };
  }
  return { class: "402-no-challenge", version: headerVersion ?? bodyVersion, source: null, accepts: 0 };
}

/**
 * Classify one payee-sweep row - the per-seller half of this row.
 *
 * The sweep stored the version and where the challenge was read (`header` / `body`) per host, so the
 * class is a read of its own record, not a guess: a readable v2 header is `v2-header`, a v1 body with
 * no header is `v1-body-only`, and a 402 the sweep could not read is `402-no-challenge`.
 */
export function envelopeFromSweepRow(row: Pick<PayeeSweepRow, "status" | "x402Version" | "challengeSource" | "challengeClass" | "acceptCount">): EnvelopeClass {
  if (row.status !== 402) return "not-402-today";
  const readable = row.challengeClass === "readable" && row.acceptCount > 0 && row.x402Version !== null;
  if (!readable) return "402-no-challenge";
  if (row.x402Version === 2) return row.challengeSource === "body" ? "v2-body-only" : "v2-header";
  return row.challengeSource === "header" ? "v1-header" : "v1-body-only";
}

export interface HostEnvelope {
  class: EnvelopeClass;
  version: number | null;
  source: "header" | "body" | null;
  url: string;
  /** The sweep's own read time, so a row can date its class. */
  readAt: string;
  sweepDate: string;
}

/** One host's envelope class from the committed dated sweep, or null when the sweep never saw the host. */
export function envelopeForHost(host: string): HostEnvelope | null {
  const clean = host.trim().toLowerCase();
  const row = PAYEE_SWEEP.rows.find((entry) => entry.host.trim().toLowerCase() === clean);
  if (!row) return null;
  return {
    class: envelopeFromSweepRow(row),
    version: row.x402Version,
    source: row.challengeSource,
    url: row.url,
    readAt: row.readAt,
    sweepDate: PAYEE_SWEEP.sweepDate,
  };
}

/** The sweep's tally by class, for the section's counts - re-derived, never typed. */
export function sweepEnvelopeTally(): Record<EnvelopeClass, number> {
  const tally = {
    "v2-header": 0,
    "v1-body-only": 0,
    "v1-header": 0,
    "v2-body-only": 0,
    "402-no-challenge": 0,
    "not-402-today": 0,
  } as Record<EnvelopeClass, number>;
  for (const row of PAYEE_SWEEP.rows) tally[envelopeFromSweepRow(row)] += 1;
  return tally;
}

/** A short human label for a class; the machine key stays in `data-envelope-class`. */
export function envelopeLabel(value: EnvelopeClass): string {
  switch (value) {
    case "v2-header":
      return "v2 header";
    case "v1-body-only":
      return "v1 body only";
    case "v1-header":
      return "v1 header";
    case "v2-body-only":
      return "v2 body only";
    case "402-no-challenge":
      return "402, no challenge";
    case "not-402-today":
      return "not 402 today";
  }
}
