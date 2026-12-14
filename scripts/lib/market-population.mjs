/**
 * The corrected addressable denominator (#1144 / R339).
 *
 * The 2026-12-06 sweep probed 5,113 host listings. Its denominators were:
 *
 *   probed       5,113   every listing called
 *   answered402  4,250   answered HTTP 402 with an x402 challenge
 *   withPayee    4,122   402 hosts whose challenge decoded any payTo (including two zero addresses)
 *   realPayee    4,120   402 hosts whose challenge decoded a non-zero payTo
 *
 * R339 re-probed all 128 402-without-payee hosts twice, the second time following redirects. **50 were
 * recoverable** (13 had an address present on the first pass, 36 served a correct challenge at the
 * redirected URL, 1 had an address in an error page), so the addressable denominator is:
 *
 *   addressable = withPayee + recoverable = 4,122 + 50 = 4,172
 *
 * The rule this module enforces is the row's: **no host is classified "no payee" while it returns 3xx**.
 * A stored 3xx with a null payee must either be re-probed with redirects followed (and carry the
 * resolved URL) or it is refused. The addressable number is derived from the committed sweep and
 * re-probe records, never typed beside them: a re-sweep that writes a new re-probe record changes the
 * denominator, and no other edit does.
 */
import { hasRecordedPayee, isRedirectStatus } from "./payee-sweep.mjs";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const MARKET_POPULATION_SCHEMA = "market-population/1";

const asStatus = (value) => Number(value);
const isZero = (value) => typeof value === "string" && value.trim().toLowerCase() === ZERO_ADDRESS;
const asPayee = (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);
const day = (at) => (typeof at === "string" && /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : null);
const count = (rows, predicate) => rows.filter(predicate).length;

export const DEFINITIONS = Object.freeze({
  probed: "Every host listing the 2026-12-06 sweep called, whether or not it answered.",
  answered402: "Hosts that answered HTTP 402 with an x402 payment challenge.",
  withPayee: "402-answering hosts whose challenge decoded any payTo, including the two zero addresses.",
  realPayee: "Hosts whose 402 challenge decoded a non-zero payTo; the two zero-address hosts are excluded.",
  addressable:
    "402-answering hosts whose challenge names a payee once the current path is re-swept with redirects followed: the 2026-12-06 withPayee count plus the R339 re-probe's recoverable null-payee hosts.",
  never402: "Host listings that never answered HTTP 402 and therefore never entered the market.",
});

/** A zero-address host is a decoded address, but not a seller payout address. */
export function zeroAddressHosts(rows) {
  return [...new Set(rows.filter((row) => isZero(row.payTo)).map((row) => String(row.host ?? "").trim()).filter(Boolean))].sort();
}

/** Map either an array of resolution rows or a host-keyed object into a host -> resolution map. */
function resolutionMap(resolutions) {
  if (!resolutions) return null;
  if (Array.isArray(resolutions)) return new Map(resolutions.map((row) => [String(row.host ?? "").trim(), row]));
  if (typeof resolutions === "object") {
    if (Array.isArray(resolutions.rows)) return resolutionMap(resolutions.rows);
    return new Map(Object.entries(resolutions));
  }
  return null;
}

/**
 * Every probe row that is 3xx with a null payee and has no recorded redirect resolution. A resolution
 * is only accepted when it records where it landed (`resolvedUrl`), records the redirect boolean,
 * and the final answer is not itself an unresolved 3xx.
 */
export function unresolved3xxProbeProblems(rows, resolutions = null) {
  const list = Array.isArray(rows) ? rows : [];
  const map = resolutionMap(resolutions);
  const problems = [];
  for (const row of list) {
    if (!isRedirectStatus(row?.status) || hasRecordedPayee(row)) continue;
    const host = String(row?.host ?? "<no host>");
    const hostKey = String(row?.host ?? "").trim();
    if (!map) {
      problems.push(`${host}: HTTP ${row.status} with a null payee — follow the redirect and re-sweep the resolved URL before calling it payee-less`);
      continue;
    }
    const resolution = map.get(hostKey);
    if (!resolution) {
      problems.push(`${host}: HTTP ${row.status} with a null payee and no recorded redirect resolution`);
      continue;
    }
    if (typeof resolution.redirected !== "boolean") {
      problems.push(`${host}: resolution does not record whether the response redirected (redirected boolean)`);
    }
    if (typeof resolution.resolvedUrl !== "string" || resolution.resolvedUrl.trim() === "") {
      problems.push(`${host}: resolution does not record the resolved URL`);
    }
    if (isRedirectStatus(resolution.status) && !hasRecordedPayee({ payTo: resolution.payee ?? null })) {
      problems.push(`${host}: still HTTP ${resolution.status} with a null payee after following redirects`);
    }
  }
  return problems;
}

/** Refuse any unresolved 3xx probe row; the pure guard a check and fixture call. */
export function assertNoUnresolved3xxProbes(rows, { label = "probe", resolutions = null } = {}) {
  const problems = unresolved3xxProbeProblems(rows, resolutions);
  if (problems.length > 0) {
    throw new Error(`${label}: ${problems.length} unresolved 3xx probe result(s) — ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? "; …" : ""}`);
  }
  return Array.isArray(rows) ? rows : [];
}

/**
 * Read the re-probe record. The committed R339 record is summary-only; a future re-sweep may carry
 * per-host `rows`, in which case those rows are the source and the summary must agree with them.
 */
export function readReprobeCounts(reprobe) {
  if (!reprobe || typeof reprobe !== "object") throw new Error("market-population: the re-probe record is missing");
  let reprobed, recoverable, stillWithoutPayee, noLonger402;
  if (Array.isArray(reprobe.rows)) {
    assertNoUnresolved3xxProbes(reprobe.rows, { label: "null-reprobe" });
    reprobed = reprobe.rows.length;
    recoverable = count(reprobe.rows, (row) => hasRecordedPayee(row));
    stillWithoutPayee = count(reprobe.rows, (row) => asStatus(row.status) === 402 && !hasRecordedPayee(row));
    noLonger402 = count(reprobe.rows, (row) => asStatus(row.status) !== 402);
    for (const [key, value] of Object.entries({ reprobed, recoverable, stillWithoutPayee, noLonger402 })) {
      if (reprobe[key] !== undefined && reprobe[key] !== value) {
        throw new Error(`market-population: the re-probe record says ${key}=${reprobe[key]}, its rows give ${value}`);
      }
    }
  } else {
    ({ reprobed, recoverable, stillWithoutPayee, noLonger402 } = reprobe);
  }
  for (const [key, value] of Object.entries({ reprobed, recoverable, stillWithoutPayee, noLonger402 })) {
    if (!Number.isInteger(value) || value < 0) throw new Error(`market-population: reprobe.${key} is not a non-negative integer`);
  }
  if (recoverable + stillWithoutPayee + noLonger402 !== reprobed) {
    throw new Error(
      `market-population: re-probe classes do not close — ${recoverable} recoverable + ${stillWithoutPayee} still without payee + ${noLonger402} no longer 402 != ${reprobed} reprobed`,
    );
  }
  const breakdown = reprobe.breakdown && typeof reprobe.breakdown === "object" ? reprobe.breakdown : null;
  if (breakdown) {
    const parts = ["addressPresentOnFirstPass", "recoveredAfterRedirect", "recoveredFromErrorPage"]
      .map((key) => (Number.isInteger(breakdown[key]) ? breakdown[key] : 0));
    if (parts.some((n) => n > 0) && parts.reduce((a, b) => a + b, 0) !== recoverable) {
      throw new Error(
        `market-population: reprobe breakdown ${parts.join(" + ")} != recoverable ${recoverable} — the recovered host split must not invent or drop a host`,
      );
    }
  }
  return { reprobed, recoverable, stillWithoutPayee, noLonger402, breakdown };
}

/**
 * Build the published market population from the committed sweep, the re-probe record and the redirect
 * resolutions. Pure: every number re-derives; nothing is typed beside the inputs.
 */
export function buildMarketPopulation(sweep, reprobe, redirects = null, { source = "docs/state/host-sweep-2026-12-06.json", reprobeSource = "docs/state/null-reprobe-2026-12-13.json" } = {}) {
  if (!sweep || !Array.isArray(sweep.rows)) throw new Error("market-population: the sweep index has no rows array");
  if (sweep.complete !== true) throw new Error("market-population: the sweep index is not marked complete; a partial sweep is not the market population");
  const rows = sweep.rows;
  const declared = Number(sweep.sourceTotal ?? rows.length);
  const fetched = Number(sweep.fetched ?? rows.length);
  if (declared !== rows.length || fetched !== rows.length) {
    throw new Error(`market-population: the sweep declares ${declared} hosts and fetched ${fetched}, but holds ${rows.length} rows`);
  }
  const redirectProblems = unresolved3xxProbeProblems(rows, redirects);
  if (redirectProblems.length > 0) {
    throw new Error(`market-population: ${redirectProblems.length} unresolved 3xx probe result(s) — ${redirectProblems.slice(0, 5).join("; ")}`);
  }

  const answered = rows.filter((row) => asStatus(row.status) === 402);
  const withPayeeRows = answered.filter((row) => asPayee(row.payTo) !== null);
  const realRows = withPayeeRows.filter((row) => !isZero(row.payTo));
  const never402Rows = rows.filter((row) => asStatus(row.status) !== 402);
  const zeroAddresses = zeroAddressHosts(rows);
  const reprobeCounts = readReprobeCounts(reprobe);

  const population = {
    schema: MARKET_POPULATION_SCHEMA,
    source,
    reprobeSource,
    sweep: {
      at: sweep.at ?? null,
      sourceTotal: Number(sweep.sourceTotal ?? 0),
      fetched: Number(sweep.fetched ?? rows.length),
      complete: sweep.complete === true,
      snapshot: sweep.snapshot ?? null,
    },
    window: day(sweep.at),
    reprobeWindow: day(reprobe.measuredAt),
    probed: rows.length,
    answered402: answered.length,
    withPayee: withPayeeRows.length,
    realPayee: realRows.length,
    addressable: withPayeeRows.length + reprobeCounts.recoverable,
    never402: never402Rows.length,
    null402: answered.length - withPayeeRows.length,
    zeroAddresses,
    addressableBasis: {
      sweepWithPayee: withPayeeRows.length,
      reprobed: reprobeCounts.reprobed,
      recoverable: reprobeCounts.recoverable,
      stillWithoutPayee: reprobeCounts.stillWithoutPayee,
      noLonger402: reprobeCounts.noLonger402,
      breakdown: reprobeCounts.breakdown ?? null,
    },
    caveat: typeof reprobe.caveat === "string" && reprobe.caveat.trim() !== ""
      ? reprobe.caveat
      : "The remaining 402-without-address hosts are a floor on the unfixable class, not a ceiling — they were probed with no body.",
    definitions: {
      ...DEFINITIONS,
      addressable:
        `${DEFINITIONS.addressable} ${withPayeeRows.length.toLocaleString("en-US")} (2026-12-06 withPayee) + ` +
        `${reprobeCounts.recoverable.toLocaleString("en-US")} recovered of ${reprobeCounts.reprobed.toLocaleString("en-US")} null-payee 402 hosts ` +
        `on ${day(reprobe.measuredAt) ?? "the re-probe date"} = ${(withPayeeRows.length + reprobeCounts.recoverable).toLocaleString("en-US")}.`,
    },
  };
  const problems = populationProblems(population, rows, reprobeCounts);
  if (problems.length > 0) throw new Error(`market-population: the record contradicts itself — ${problems.join("; ")}`);
  return population;
}

/** The arithmetic every published market population must satisfy. */
export function populationProblems(population, rows = null, reprobeCounts = null) {
  const problems = [];
  const n = (key) => Number(population?.[key]);
  for (const key of ["probed", "answered402", "withPayee", "realPayee", "addressable", "never402", "null402"]) {
    if (!Number.isInteger(n(key)) || n(key) < 0) problems.push(`${key} is not a non-negative integer`);
  }
  if (n("answered402") + n("never402") !== n("probed")) {
    problems.push(`answered402 ${n("answered402")} + never402 ${n("never402")} != probed ${n("probed")}`);
  }
  if (n("withPayee") + n("null402") !== n("answered402")) {
    problems.push(`withPayee ${n("withPayee")} + null402 ${n("null402")} != answered402 ${n("answered402")}`);
  }
  if (n("realPayee") > n("withPayee")) problems.push(`realPayee ${n("realPayee")} exceeds withPayee ${n("withPayee")}`);
  const zeros = Array.isArray(population?.zeroAddresses) ? population.zeroAddresses : null;
  if (!zeros) problems.push("zeroAddresses is not an array");
  else {
    if (zeros.length === 0 && n("realPayee") !== n("withPayee")) {
      problems.push(`withPayee ${n("withPayee")} and realPayee ${n("realPayee")} differ with no zero address recorded`);
    }
    if (zeros.length > 0 && n("realPayee") + zeros.length !== n("withPayee")) {
      problems.push(`realPayee ${n("realPayee")} + ${zeros.length} zero-address host(s) != withPayee ${n("withPayee")}`);
    }
    if (Array.isArray(rows)) {
      const inSweep = new Set(zeroAddressHosts(rows));
      for (const host of zeros) if (!inSweep.has(host)) problems.push(`zeroAddresses names ${host}, which has no zero payTo in the sweep`);
      for (const host of inSweep) if (!zeros.includes(host)) problems.push(`the sweep's zero payTo on ${host} is missing from zeroAddresses`);
    }
  }
  if (!population?.window || !/^\d{4}-\d{2}-\d{2}$/.test(population.window)) problems.push("window is not a calendar day");
  if (reprobeCounts) {
    if (reprobeCounts.reprobed !== n("null402")) {
      problems.push(`reprobed ${reprobeCounts.reprobed} != null402 ${n("null402")} — the re-probe does not cover the sweep's null-payee 402 set`);
    }
    if (n("addressable") !== n("withPayee") + reprobeCounts.recoverable) {
      problems.push(`addressable ${n("addressable")} != withPayee ${n("withPayee")} + recoverable ${reprobeCounts.recoverable}`);
    }
  } else if (population?.addressableBasis && typeof population.addressableBasis === "object") {
    const b = population.addressableBasis;
    if (n("addressable") !== n("withPayee") + Number(b.recoverable ?? NaN)) {
      problems.push(`addressable ${n("addressable")} != withPayee ${n("withPayee")} + recoverable ${b.recoverable}`);
    }
  }
  return problems;
}

export const STABLE_KEYS = [
  "schema",
  "source",
  "reprobeSource",
  "window",
  "reprobeWindow",
  "probed",
  "answered402",
  "withPayee",
  "realPayee",
  "addressable",
  "never402",
  "null402",
  "zeroAddresses",
  "addressableBasis",
  "definitions",
  "caveat",
];

export function populationDrift(committed, recomputed) {
  const drift = [];
  for (const key of STABLE_KEYS) {
    if (JSON.stringify(committed?.[key]) !== JSON.stringify(recomputed?.[key])) drift.push(key);
  }
  return drift;
}
