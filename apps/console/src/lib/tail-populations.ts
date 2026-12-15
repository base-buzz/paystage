/**
 * #919: the tail as three populations, and every observatory field dated by the capture it came from.
 *
 * The row was filed because a single "unmeasured tail" hid three different facts, and because two
 * observatory captures were being read as one series. This module keeps them apart:
 *
 *  - **priced and never called** needs a per-endpoint call outcome (a payer-side call, not our
 *    probe's visit). No committed capture carries one for the 5,073-provider record, so the
 *    population is published as `not measured` with the measurement it is missing — never as a
 *    number borrowed from a different capture.
 *  - **not live** needs a liveness outcome for the same population. Liveness exists in the
 *    listings capture, but that is a 2026-11-30 capture read against a 2026-11-20 record date and a
 *    different row set; joining it to the 2026-12-01 sweep is exactly the two-captures-as-one-series
 *    error this module refuses.
 *  - **never checked** is measured: 350 of 5,073 hostnames in `provider-resources.generated.json`
 *    have no priced path because their per-provider detail answered 404 or published no priced
 *    endpoint. The artefact names the list capture (2026-12-01) and the detail read (2026-12-04).
 *
 * Every field in {@link OBSERVATORY_FIELDS} carries the date it was observed and the artefact it was
 * read from. The probe-vs-sweep sentence names both figures, both dates, and says plainly that the
 * 5,113 vs 5,073 difference is a different-capture disagreement, not drift inside one series.
 */
import observatory from "@/lib/market-observatory.generated.json";
import { PROVIDER_RESOURCES } from "@/lib/provider-resources";

const number = new Intl.NumberFormat("en-US");
const format = (value: number): string => number.format(value);

/** A field value with the date it was observed and the artefact it came from. */
export interface ObservatoryField {
  id: string;
  field: string;
  value: string;
  /** The capture's own date — when the value was observed, never the render date. */
  observedOn: string;
  /** The artefact and the capture that produced the value. */
  source: string;
}

export type PopulationStatus = "measured" | "not-measured";

export interface TailPopulation {
  id: "priced-never-called" | "not-live" | "never-checked";
  label: string;
  status: PopulationStatus;
  /** The published count, already formatted; null when the population is not measured. */
  value: string | null;
  /** The denominator the count is out of, already formatted; null when not measured. */
  denominator: string | null;
  /** What measurement is missing. Required when status is `not-measured`, null when measured. */
  missingMeasurement: string | null;
  /** The date the count was observed. Required when measured. */
  observedOn: string | null;
  /** The artefact and capture behind the count. Required when measured. */
  source: string | null;
}

const observatoryCapture = (observatory as { at: string }).at;
const observatoryProviders = (observatory as { providers: number }).providers;
const providerPopulation = PROVIDER_RESOURCES.population;
const sweepCapturedOn = PROVIDER_RESOURCES.source.capturedOn ?? "an unrecorded date";
const detailReadOn = PROVIDER_RESOURCES.source.detailReadOn ?? "an unrecorded date";

export const SWEEP = {
  providersInSource: providerPopulation.providersInSource,
  withPricedPath: providerPopulation.withPricedPath,
  unresolved: providerPopulation.unresolved,
  capturedOn: sweepCapturedOn,
  detailReadOn,
} as const;

export const OBSERVATORY = {
  providers: observatoryProviders,
  capturedOn: observatoryCapture,
} as const;

/** The three populations, with the measured one carrying its date and artefact and the others saying what is missing. */
export const TAIL_POPULATIONS: readonly TailPopulation[] = [
  {
    id: "priced-never-called",
    label: "priced and never called",
    status: "not-measured",
    value: null,
    denominator: null,
    missingMeasurement:
      "a payer-side call outcome joined per endpoint to the priced hostnames (providers). The committed captures " +
      "carry 7-day transfer totals per host and our own probe visits, and neither records a payer-side " +
      "call against a priced endpoint; with no payer-side call record a host nobody called cannot be told " +
      "from a host nobody could call. Measuring this needs a per-endpoint call capture with a payer and a " +
      "date, published beside the price it was called at",
    observedOn: null,
    source: null,
  },
  {
    id: "not-live",
    label: "not live",
    status: "not-measured",
    value: null,
    denominator: null,
    missingMeasurement:
      "a liveness outcome for the same 5,073-provider record. The committed listings capture carries " +
      "liveness, but it was captured on 2026-11-30 against an observatory record dated 2026-11-20 and " +
      "covers a different row set, so joining it to the 2026-12-01 sweep would read two captures as one " +
      "series. Measuring this needs a liveness check run in the same pass as the provider sweep, with " +
      "the status and the date stored per host",
    observedOn: null,
    source: null,
  },
  {
    id: "never-checked",
    label: "never checked",
    status: "measured",
    value: format(providerPopulation.unresolved),
    denominator: format(providerPopulation.providersInSource),
    missingMeasurement: null,
    observedOn: detailReadOn,
    source:
      `provider-resources.generated.json — provider list captured ${sweepCapturedOn}, ` +
      `per-provider detail read ${detailReadOn}`,
  },
];

/** The one measured population, kept separately so a renderer cannot present an unmeasured count. */
export const NEVER_CHECKED = TAIL_POPULATIONS.find((population) => population.id === "never-checked") as TailPopulation;

/**
 * Every observatory-derived field the coverage block rests on, with its own observation date.
 *
 * Two captures, two dates: the observatory's provider probe (2026-12-06) and our provider-resource
 * sweep (list 2026-12-01, detail read 2026-12-04). `observedOn` is the capture's date, never today's.
 */
export const OBSERVATORY_FIELDS: readonly ObservatoryField[] = [
  {
    id: "observatory-providers",
    field: "observatory hostname count (providers)",
    value: format(observatoryProviders),
    observedOn: observatoryCapture,
    source: "market-observatory.generated.json — the observatory's provider probe",
  },
  {
    id: "sweep-providers",
    field: "our sweep hostname count",
    value: format(providerPopulation.providersInSource),
    observedOn: sweepCapturedOn,
    source: "provider-resources.generated.json — provider list capture",
  },
  {
    id: "sweep-priced-paths",
    field: "our sweep hostnames with a priced path",
    value: format(providerPopulation.withPricedPath),
    observedOn: detailReadOn,
    source: "provider-resources.generated.json — per-provider detail read",
  },
  {
    id: "sweep-unresolved",
    field: "our sweep unresolved hostnames (never checked)",
    value: format(providerPopulation.unresolved),
    observedOn: detailReadOn,
    source: "provider-resources.generated.json — per-provider detail read",
  },
  {
    id: "observatory-record",
    field: "observatory liveness and checkedAt record date",
    value: "2026-11-20",
    observedOn: "2026-11-20",
    source: "listings.generated.json — capture 2026-11-30, observatory record date",
  },
];

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The render contract, as a check rather than a memory: a measured population must carry a count,
 * a denominator, an observation date and an artefact; an unmeasured one must carry no count and must
 * say what measurement is missing. A count without its date or source is a published number with no
 * provenance, so it is returned as a problem instead of rendered.
 */
export function populationProvenanceProblems(populations: readonly TailPopulation[]): string[] {
  const problems: string[] = [];
  for (const population of populations) {
    const hasNumber = population.value !== null && /\d/.test(population.value);
    if (population.label.trim() === "") problems.push(`${population.id}: no population label`);
    if (population.status === "measured") {
      if (!hasNumber) problems.push(`${population.id}: measured without a count`);
      if (population.denominator === null || !/\d/.test(population.denominator)) {
        problems.push(`${population.id}: measured without a denominator`);
      }
      if (population.observedOn === null || !DATE_ONLY.test(population.observedOn)) {
        problems.push(`${population.id}: measured without an observation date`);
      }
      if (population.source === null || population.source.trim() === "") {
        problems.push(`${population.id}: measured without a source`);
      }
      if (population.missingMeasurement !== null) {
        problems.push(`${population.id}: measured but claims a missing measurement`);
      }
    } else {
      if (hasNumber) problems.push(`${population.id}: not measured but carries a count`);
      if (population.missingMeasurement === null || population.missingMeasurement.trim() === "") {
        problems.push(`${population.id}: not measured without saying what measurement is missing`);
      }
      if (population.observedOn !== null || population.source !== null) {
        problems.push(`${population.id}: not measured but claims an observation date or source`);
      }
    }
  }
  return problems;
}

/** Every observatory-derived field must carry the date it was observed and the artefact it came from. */
export function fieldProvenanceProblems(fields: readonly ObservatoryField[]): string[] {
  const problems: string[] = [];
  for (const field of fields) {
    if (!DATE_ONLY.test(field.observedOn)) problems.push(`${field.id}: field "${field.field}" has no observation date`);
    if (field.source.trim() === "") problems.push(`${field.id}: field "${field.field}" has no source`);
    if (field.value.trim() === "") problems.push(`${field.id}: field "${field.field}" has no value`);
  }
  return problems;
}

/** The population's count line, e.g. `350 of 5,073` or `not measured`. */
export function populationValueLabel(population: TailPopulation): string {
  if (population.status === "not-measured" || population.value === null) return "not measured";
  return population.denominator === null ? population.value : `${population.value} of ${population.denominator}`;
}

/**
 * The probe-vs-sweep agreement, stated as the disagreement between two captures rather than a trend.
 *
 * The observatory counted 5,113 hostnames (providers) on 2026-12-06; our sweep counted 5,073 in the list it
 * captured on 2026-12-01 (detail read 2026-12-04), of which 350 are unresolved. They are different
 * captures on different dates, so the 40-provider gap is not drift within one series.
 */
export function probeVsSweepSentence(): string {
  const probe = format(observatoryProviders);
  const sweep = format(providerPopulation.providersInSource);
  const unresolved = format(providerPopulation.unresolved);
  const gap = format(Math.abs(observatoryProviders - providerPopulation.providersInSource));
  return (
    `Probe vs sweep, as evidence rather than one number: the observatory's probe counted ${probe} hostnames (providers) on ` +
    `${observatoryCapture}, while our sweep counted ${sweep} hostnames in the list it captured on ${sweepCapturedOn} ` +
    `(per-provider detail read ${detailReadOn}), ${unresolved} of which are unresolved. These are different captures ` +
    `on different dates, not one series read twice, so the ${gap}-provider difference is a disagreement between two ` +
    `probes and not a drift within one series. Neither figure is adjusted to the other, and the ${unresolved} ` +
    `unresolved belong to the sweep's denominator, never the probe's.`
  );
}
