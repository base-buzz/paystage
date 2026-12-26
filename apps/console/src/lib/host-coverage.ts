/**
 * 402board's coverage line (#1299).
 *
 * The board knows hosts only through the sources it actually fetches. Each source has its own date
 * and host count, and the union is the census plus the hosts the sources carry that the census does
 * not. It is **the union of the sources we fetch**, never a market total: x402 is early and the
 * discoverable supply is larger than any union we can fetch.
 *
 * Every figure is derived from `host-coverage.generated.json`; no component types a count. The
 * generator (`scripts/gen-host-coverage.mjs`) re-derives the per-source counts and the union from
 * dated host sets when the source ingests (#1286 CDP/Circle, #1298 x402-list.com) leave their
 * snapshots in the tree.
 */
import GENERATED from "@/lib/host-coverage.generated.json";

export interface HostCoverageCount {
  unit: string;
  value: number;
  note?: string;
}

export interface HostCoverageSource {
  id: string;
  name: string;
  url: string;
  date: string;
  hosts: number;
  hostsOutsideCensus: number;
  /** Distinct lower-cased payTo addresses, or null when the source does not publish a payee field. */
  payees: number | null;
  counts?: HostCoverageCount[];
  license?: string;
  attribution?: string;
}

export interface HostCoverageCensus {
  id: string;
  name: string;
  url: string;
  date: string;
  hosts: number;
  note?: string;
}

export interface HostCoverageSnapshot {
  schema: string;
  at: string;
  census: HostCoverageCensus;
  sources: HostCoverageSource[];
  union: { hosts: number; hostsOutsideCensus: number };
  method: string;
  note: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SCHEMA = "paystage-host-coverage/v1";

function readCount(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** Validate the committed snapshot. A missing date, link or consistent union fails here rather than rendering. */
export function readHostCoverage(record: unknown = GENERATED): HostCoverageSnapshot {
  const candidate = record as Partial<HostCoverageSnapshot> | null;
  if (!candidate || typeof candidate !== "object") throw new Error("host-coverage: the committed snapshot is not an object");
  if (candidate.schema !== SCHEMA) throw new Error(`host-coverage: schema is "${candidate.schema}", expected ${SCHEMA}`);
  if (!DATE.test(String(candidate.at ?? ""))) throw new Error("host-coverage: the snapshot has no YYYY-MM-DD date");
  const census = candidate.census;
  if (!census || typeof census !== "object") throw new Error("host-coverage: the census block is missing");
  if (typeof census.name !== "string" || census.name.trim() === "") throw new Error("host-coverage: the census has no name");
  if (!/^https:\/\//.test(String(census.url ?? ""))) throw new Error("host-coverage: the census has no https URL");
  if (!DATE.test(String(census.date ?? ""))) throw new Error("host-coverage: the census has no YYYY-MM-DD date");
  const censusHosts = readCount(census.hosts);
  if (censusHosts === null || censusHosts <= 0) throw new Error("host-coverage: census.hosts must be a positive integer");
  if (!Array.isArray(candidate.sources) || candidate.sources.length === 0) throw new Error("host-coverage: no sources in the snapshot");

  const ids = new Set<string>();
  for (const source of candidate.sources) {
    if (!source || typeof source !== "object") throw new Error("host-coverage: a source entry is not an object");
    const label = typeof source.id === "string" && source.id ? source.id : "(unnamed source)";
    if (typeof source.id !== "string" || source.id.trim() === "") throw new Error("host-coverage: a source has no id");
    if (ids.has(source.id)) throw new Error(`host-coverage: duplicate source id "${source.id}"`);
    ids.add(source.id);
    if (typeof source.name !== "string" || source.name.trim() === "") throw new Error(`host-coverage: ${label} has no name`);
    if (!/^https:\/\//.test(String(source.url ?? ""))) throw new Error(`host-coverage: ${label} has no https URL`);
    if (!DATE.test(String(source.date ?? ""))) throw new Error(`host-coverage: ${label} has no YYYY-MM-DD date`);
    const hosts = readCount(source.hosts);
    const outside = readCount(source.hostsOutsideCensus);
    if (hosts === null || hosts <= 0) throw new Error(`host-coverage: ${label} has no positive host count`);
    if (outside === null || outside > hosts) throw new Error(`host-coverage: ${label} outside-census count is invalid`);
    if (!("payees" in source)) throw new Error(`host-coverage: ${label} has no payees field`);
    if (source.payees !== null && (readCount(source.payees) === null || source.payees <= 0)) {
      throw new Error(`host-coverage: ${label} payees must be a positive integer or null`);
    }
    if (source.counts !== undefined) {
      if (!Array.isArray(source.counts)) throw new Error(`host-coverage: ${label} counts is not a list`);
      for (const entry of source.counts) {
        if (!entry || typeof entry.unit !== "string" || entry.unit.trim() === "") throw new Error(`host-coverage: ${label} has a count with no unit`);
        if (readCount(entry.value) === null) throw new Error(`host-coverage: ${label} has a non-integer count`);
      }
    }
    if (source.id === "x402-list" && !/x402-list\.com/i.test(String(source.attribution ?? ""))) {
      throw new Error("host-coverage: x402-list.com's CC BY 4.0 attribution is missing");
    }
  }

  const union = candidate.union;
  if (!union || typeof union !== "object") throw new Error("host-coverage: the union block is missing");
  const unionHosts = readCount(union.hosts);
  const outside = readCount(union.hostsOutsideCensus);
  if (unionHosts === null || unionHosts <= 0) throw new Error("host-coverage: union.hosts must be a positive integer");
  if (outside === null) throw new Error("host-coverage: union.hostsOutsideCensus must be a non-negative integer");
  if (unionHosts !== censusHosts + outside) {
    throw new Error(`host-coverage: union hosts ${unionHosts} != census ${censusHosts} + ${outside} outside`);
  }
  for (const source of candidate.sources) {
    if (source.hosts > unionHosts) throw new Error(`host-coverage: ${source.id} hosts exceed the union`);
    if (source.hostsOutsideCensus > outside) throw new Error(`host-coverage: ${source.id} outside count exceeds the union outside count`);
  }
  if (typeof candidate.method !== "string" || candidate.method.trim().length < 20) throw new Error("host-coverage: method is missing");
  if (typeof candidate.note !== "string" || candidate.note.trim().length < 20) throw new Error("host-coverage: note is missing");
  return candidate as HostCoverageSnapshot;
}

export const HOST_COVERAGE_SNAPSHOT: HostCoverageSnapshot = readHostCoverage();

/** `7,449` — a count, formatted in one place. */
export function formatHostCoverageCount(value: number): string {
  return value.toLocaleString("en-US");
}

export interface HostCoverageHeadlineSegment {
  separator: "·" | null;
  text: string;
}

/** The phrases of the coverage line, each with its separator, so a wrapped line never starts or ends with one. */
export function coverageHeadlineSegments(snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): HostCoverageHeadlineSegment[] {
  return [
    {
      separator: null,
      text: `${formatHostCoverageCount(snapshot.union.hosts)} hostnames known across ${snapshot.sources.length} sources on ${snapshot.at}`,
    },
    { separator: "·", text: `the census covers ${formatHostCoverageCount(snapshot.census.hosts)} hostnames` },
    { separator: "·", text: `${formatHostCoverageCount(snapshot.union.hostsOutsideCensus)} hostnames outside it` },
  ];
}

/** The three phrases of the coverage line, with their separators, for display and tests. */
export function coverageHeadlineParts(snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): [string, string, string] {
  const [lead, censusPart, outsidePart] = coverageHeadlineSegments(snapshot);
  return [lead.text, `${censusPart.separator} ${censusPart.text}`, `${outsidePart.separator} ${outsidePart.text}`];
}

/** The exact coverage line the board shows. Every value comes from the snapshot. */
export function coverageHeadline(snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): string {
  return coverageHeadlineSegments(snapshot)
    .map((segment) => (segment.separator ? `${segment.separator} ${segment.text}` : segment.text))
    .join(" ");
}

/** The sentence under the line: what the union is, and what it is not. */
export function coverageCaveat(snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): string {
  return snapshot.note;
}

/**
 * One source's three units in one sentence: hostnames, every resource-unit count it publishes, and payees.
 * A source with no payee field says so instead of inventing a zero.
 */
export function sourceUnitsSentence(source: HostCoverageSource): string {
  const otherUnits = (source.counts ?? []).map(
    (count) => `${formatHostCoverageCount(count.value)} ${count.unit}`,
  );
  const payees =
    source.payees === null
      ? "payees not reported by this source"
      : `${formatHostCoverageCount(source.payees)} payees`;
  return `${formatHostCoverageCount(source.hosts)} hostnames (${[...otherUnits, payees].join("; ")})`;
}

/** One source's counts: hostnames, outside-census count, resource totals, payees and its own date. */
export function sourceSummary(source: HostCoverageSource): string {
  return `${sourceUnitsSentence(source)} · ${formatHostCoverageCount(source.hostsOutsideCensus)} hostnames outside the census · ${source.date}`;
}

/** The sources whose own capture date differs from the headline date, named so the headline cannot be misread. */
export function coverageDatesNote(snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): string | null {
  const different = snapshot.sources.filter((source) => source.date !== snapshot.at);
  if (different.length === 0) return null;
  return (
    `The headline date is the census date; each source carries its own capture date: ` +
    `${different.map((source) => `${source.name} ${source.date}`).join(", ")}.`
  );
}

export function hostCoverageSource(id: string, snapshot: HostCoverageSnapshot = HOST_COVERAGE_SNAPSHOT): HostCoverageSource {
  const source = snapshot.sources.find((entry) => entry.id === id);
  if (!source) throw new Error(`host-coverage: no source "${id}" in the committed snapshot`);
  return source;
}
