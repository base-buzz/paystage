/**
 * The payee half of the sweep: turn per-host `payTo` records into a seller count (#803 / R144).
 *
 * R144: the observatory snapshot carries `payoutAddressShared`, a boolean that never says with
 * whom. The address itself is in the `PAYMENT-REQUIRED` challenge, so the sweep stores the address
 * per host and the published seller count is the number of **distinct payees** — not the number of
 * hosts. The two are wildly different: in a 300-host sample 279 answering hosts were 85 payees.
 *
 * The rules this module enforces, because getting them wrong is how a host count comes back:
 *
 *   - a **payee is an address**, normalised to lower case, and only a non-empty, non-zero address
 *     counts. The zero address is where a seller writes "I take payments nowhere", so it is a
 *     `no address` host, never a seller (R146).
 *   - a host with **no readable `payTo`** is counted in the `no address` line with its cause, and
 *     is never added to the payee count. `hostsWithPayTo + noAddress === hostsSwept` must close.
 *   - the **sample size is a field**, not a sentence: `hostsSwept` and the full population travel
 *     together so a partial sweep cannot be read as complete.
 *
 * Pure and offline: `scripts/sweep-payees.mjs` owns the network, and the page/test read the
 * committed artefact through these functions.
 */

/** A zero EVM address in any case — the "no payee" a seller can still publish. */
export const ZERO_ADDRESS = /^0x0{40}$/;

/**
 * The one statement of how the published payee count is measured. It travels into the artefact so a
 * reader never has to guess whether a checksum address and its lower-case form were two sellers.
 *
 * Method: a payee is the `payTo` string the challenge published. Each string is trimmed and lower-cased
 * (EVM checksum casing is presentation, not identity), so 1 checksum address and 1 lower-case address
 * are 1 payee. The raw strings are counted as published and stored beside the distinct-address count;
 * their difference is EVM case-only duplicates plus the zero address, which is not a payee.
 */
export const PAYEE_COUNT_METHOD =
  "Distinct payees are case-normalised: every payTo string in the sweep's own rows is trimmed and lower-cased, " +
  "so an EVM address published once in checksum casing and once in lower case is one payee, not two. " +
  "Raw payee strings are counted as published and reported beside the distinct-address count; the difference " +
  "is EVM case-only duplicates plus the zero address, which is no payee.";

/** The causes a host can land in `no address`. Named, because they need different fixes. */
export const NO_ADDRESS_CAUSES = Object.freeze({
  ZERO_ADDRESS: "zero_address",
  MISSING_PAYEE: "missing_payee",
  PARSE_FAILURE: "parse_failure",
  STALE_PATH: "stale_path",
  UNREACHABLE: "unreachable",
  WRONG_STATE: "wrong_state",
  /** #1144: a 3xx is not a "no payee" host until the current path is re-swept with redirects followed. */
  REDIRECT_NOT_FOLLOWED: "redirect_not_followed",
});

/** A 3xx status is an instruction to re-fetch elsewhere, never a final answer about a payee. */
export function isRedirectStatus(status) {
  const n = Number(status);
  return Number.isInteger(n) && n >= 300 && n < 400;
}

/**
 * Whether a probe row recorded an address. Works on both the payee sweep shape (`payees`/`payTo`)
 * and the host-sweep shape (`payTo`), so the same guard protects both artefacts.
 */
export function hasRecordedPayee(row) {
  if (Array.isArray(row?.payees)) return row.payees.some((value) => normalisePayee(value) !== null);
  if (typeof row?.payTo === "string") return normalisePayee(row.payTo) !== null;
  if (typeof row?.payee === "string") return normalisePayee(row.payee) !== null;
  return false;
}

/**
 * #1144: the guard the row asks for. A probe result that is still 3xx with its payee recorded as
 * null has not been followed to its current path, so it is neither passed nor published.
 */
export function assertNoUnresolvedRedirects(rows, label = "probe") {
  const list = Array.isArray(rows) ? rows : [];
  const bad = list.filter((row) => isRedirectStatus(row?.status) && !hasRecordedPayee(row));
  if (bad.length > 0) {
    const sample = bad.slice(0, 5).map((row) => `${row?.host ?? "<no host>"} HTTP ${row.status}`).join(", ");
    throw new Error(
      `${label}: ${bad.length} probe result(s) are 3xx with a null payee — follow the redirect and re-sweep the resolved URL before calling a host payee-less (${sample}${bad.length > 5 ? ", …" : ""})`,
    );
  }
  return list;
}

/**
 * Normalise one advertised payee. Returns null for anything that is not an address we can count:
 * empty, a non-string, or the zero address. Never a placeholder, never "unknown".
 */
export function normalisePayee(value) {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  if (address === "") return null;
  if (ZERO_ADDRESS.test(address)) return null;
  return address;
}

/** Every distinct non-zero payee in one challenge's `accepts[]`, sorted so the artefact is stable. */
export function payeesOfAccepts(accepts) {
  const found = new Set();
  for (const accept of Array.isArray(accepts) ? accepts : []) {
    const payee = normalisePayee(accept?.payTo);
    if (payee !== null) found.add(payee);
  }
  return [...found].sort();
}

/**
 * The distinct payees one swept row advertises. The artefact stores them in `payees`; a fixture may
 * pass `accepts` instead. This is the row-level half of the published count: the column is derived
 * from the row, never typed beside it.
 */
export function rowPayees(row) {
  if (Array.isArray(row?.payees)) {
    return [...new Set(row.payees.map(normalisePayee).filter((value) => value !== null))];
  }
  return payeesOfAccepts(row?.accepts ?? []);
}

/** The distinct-payee count for one row — the "distinct payees" column of the sweep output. */
export function payeeCountOf(row) {
  return rowPayees(row).length;
}

/**
 * The raw payee strings one row published, exactly as written and deduplicated by exact bytes. A row
 * with several `accepts[]` entries that repeat an address in two casings carries both strings here,
 * which is what makes the raw-vs-normalised gap measurable from the artefact rather than remembered.
 */
export function rowRawPayeeStrings(row) {
  let raw = [];
  if (Array.isArray(row?.payToAll)) raw = row.payToAll;
  else if (Array.isArray(row?.payees)) raw = row.payees;
  else raw = (Array.isArray(row?.accepts) ? row.accepts : []).map((accept) => accept?.payTo);
  const trimmed = raw.filter((value) => typeof value === "string").map((value) => value.trim()).filter((value) => value !== "");
  if (trimmed.length === 0 && Array.isArray(row?.payees)) {
    return row.payees.filter((value) => typeof value === "string").map((value) => value.trim()).filter(Boolean);
  }
  return trimmed;
}

/** Why a host with no payee landed there — the probe's own class, never a guess. */
export function noAddressCauseOf(row) {
  if (isRedirectStatus(row?.status)) return NO_ADDRESS_CAUSES.REDIRECT_NOT_FOLLOWED;
  if (Array.isArray(row?.payToAll) && row.payToAll.some((value) => normalisePayee(value) === null && typeof value === "string")) {
    return NO_ADDRESS_CAUSES.ZERO_ADDRESS;
  }
  switch (row?.challengeClass) {
    case "readable":
      /** A readable challenge that named an amount but no `payTo` — the seller published no address. */
      return NO_ADDRESS_CAUSES.MISSING_PAYEE;
    case "parse_failure":
      return NO_ADDRESS_CAUSES.PARSE_FAILURE;
    case "stale_path":
      return NO_ADDRESS_CAUSES.STALE_PATH;
    case "unreachable":
      return NO_ADDRESS_CAUSES.UNREACHABLE;
    default:
      return NO_ADDRESS_CAUSES.WRONG_STATE;
  }
}

const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/**
 * Derive every published figure from the swept rows. The page reads only this function, and the
 * guard re-derives the same numbers from the raw artefact, so a filter added to either side is red
 * rather than a quietly smaller seller count.
 *
 * `distinctPayees` counts addresses, not hosts: a host that advertises two payees is two sellers,
 * and `hostsPerPayee` still closes to `hostsWithPayTo`. The largest payee is reported by host count
 * so the concentration (R144's 29 halowerk subdomains on one address) is visible.
 */
export function derivePayeeSummary(rows) {
  const swept = Array.isArray(rows) ? rows : [];
  const addressHosts = new Map();
  const rawPayeeStrings = new Set();
  const lowerPayeeStrings = new Set();
  const noAddressCause = Object.create(null);
  let hostsWithPayTo = 0;
  let hostsSwept = 0;

  for (const row of swept) {
    if (!row || typeof row !== "object" || typeof row.host !== "string") continue;
    hostsSwept += 1;
    /** The artefact stores the addresses themselves (`payees`); a fixture may pass `accepts` instead. */
    const payees = rowPayees(row);
    for (const raw of rowRawPayeeStrings(row)) {
      rawPayeeStrings.add(raw);
      lowerPayeeStrings.add(raw.toLowerCase());
    }
    if (payees.length === 0) {
      increment(noAddressCause, row.noAddressCause ?? noAddressCauseOf(row));
      continue;
    }
    hostsWithPayTo += 1;
    for (const payee of payees) {
      if (!addressHosts.has(payee)) addressHosts.set(payee, new Set());
      addressHosts.get(payee).add(row.host);
    }
  }

  const distinctPayees = addressHosts.size;
  const noAddress = hostsSwept - hostsWithPayTo;
  const largest = [...addressHosts.entries()]
    .map(([address, hosts]) => ({ address, hosts: hosts.size }))
    .sort((a, b) => b.hosts - a.hosts || a.address.localeCompare(b.address))[0] ?? null;

  /**
   * The raw-vs-normalised audit (#943). `distinctPayeeStrings` is what the rows literally published;
   * `distinctPayees` is the case-normalised address count. Their difference decomposes into EVM
   * case-only duplicates and the zero address, never a silent adjustment.
   */
  const distinctPayeeStrings = rawPayeeStrings.size;
  const caseOnlyDuplicates = distinctPayeeStrings - lowerPayeeStrings.size;
  const zeroAddressStrings = [...lowerPayeeStrings].filter((value) => ZERO_ADDRESS.test(value)).length;

  return {
    hostsSwept,
    hostsWithPayTo,
    distinctPayees,
    /** Raw payee strings exactly as published, before case normalisation. */
    distinctPayeeStrings,
    /** Addresses that appeared more than once only because EVM checksum casing differs. */
    caseOnlyDuplicates,
    /** The zero address in raw form: published, but not a payee. */
    zeroAddressStrings,
    /** The raw count must decompose into the payees, the case-only duplicates and the zero address. */
    rawCloses: distinctPayees + caseOnlyDuplicates + zeroAddressStrings === distinctPayeeStrings,
    noAddress,
    /** The closure a page and a guard both check: every swept host is either a payee host or no-address. */
    closes: hostsWithPayTo + noAddress === hostsSwept,
    noAddressCause: { ...noAddressCause },
    largestPayee: largest,
    /** Hosts per payee, one decimal — the collapse R144 measured, derived rather than typed. */
    hostsPerPayee: distinctPayees === 0 ? null : Math.round((hostsWithPayTo / distinctPayees) * 10) / 10,
    /** Payee rows, largest first, for the page's concentration line. */
    payees: [...addressHosts.entries()]
      .map(([address, hosts]) => ({ address, hosts: hosts.size }))
      .sort((a, b) => b.hosts - a.hosts || a.address.localeCompare(b.address)),
  };
}

/**
 * Refuse an artefact whose published numbers do not re-derive. Called by `sweep-payees.mjs --check`
 * and by the test, so the guard is one function rather than two copies of the same arithmetic.
 *
 * The refusals are the row's promises:
 *   1. distinct payees, raw strings, case-only duplicates and per-row payee counts all re-derive from the rows;
 *   2. the sample size is present and the population is present beside it;
 *   3. a host without an address is in the `no address` count and cannot be in the payee count.
 */
export function assertPayeeArtefact(record) {
  if (record === null || typeof record !== "object") throw new Error("payee-sweep: the artefact is not an object");
  const rows = Array.isArray(record.rows) ? record.rows : null;
  if (rows === null) throw new Error("payee-sweep: the artefact has no rows");
  const summary = record.summary;
  if (summary === null || typeof summary !== "object") throw new Error("payee-sweep: the artefact has no summary");

  const population = record.population;
  if (population === null || typeof population !== "object" || !Number.isInteger(population.withListedPath)) {
    throw new Error("payee-sweep: the population (withListedPath) is missing — a count with no denominator is a claim");
  }
  if (!Number.isInteger(summary.hostsSwept) || summary.hostsSwept !== rows.length) {
    throw new Error(
      `payee-sweep: the artefact says ${summary.hostsSwept} hosts swept, its rows carry ${rows.length} — the sample size must re-derive`,
    );
  }
  const sampled = summary.hostsSwept < population.withListedPath;
  if (sampled && (population.sampled !== true || typeof record.reason !== "string" || record.reason.trim() === "")) {
    throw new Error("payee-sweep: a partial sweep must be labelled — sampled:true and a written reason are required");
  }
  if (!sampled && record.complete !== true) {
    throw new Error("payee-sweep: a full sweep must carry complete:true");
  }

  /**
   * #1144: every sweep follows redirects and records the resolved URL. A stored 3xx with no payee is
   * refused, and a row that does not say which URL answered is refused too.
   */
  assertNoUnresolvedRedirects(rows, "payee-sweep");
  for (const [index, row] of rows.entries()) {
    if (typeof row?.resolvedUrl !== "string" || row.resolvedUrl.trim() === "") {
      throw new Error(
        `payee-sweep: row ${index} (${row?.host ?? "no host"}) does not record the resolved URL — every sweep must follow redirects and record where it landed`,
      );
    }
  }

  const derived = derivePayeeSummary(rows);
  if (derived.distinctPayees !== summary.distinctPayees) {
    throw new Error(
      `payee-sweep: ${summary.distinctPayees} published payees, ${derived.distinctPayees} re-derived from the rows — a host is not a seller`,
    );
  }
  if (derived.noAddress !== summary.noAddress) {
    throw new Error(`payee-sweep: ${summary.noAddress} no-address hosts published, ${derived.noAddress} re-derived`);
  }
  if (derived.hostsWithPayTo !== summary.hostsWithPayTo) {
    throw new Error(`payee-sweep: ${summary.hostsWithPayTo} payee hosts published, ${derived.hostsWithPayTo} re-derived`);
  }
  /**
   * #943: the raw count and its decomposition are published figures too. A count that stops being
   * derived from the rows — or a raw-vs-normalised gap that is retyped instead of measured — is red.
   */
  if (derived.distinctPayeeStrings !== summary.distinctPayeeStrings) {
    throw new Error(
      `payee-sweep: ${summary.distinctPayeeStrings} raw payee strings published, ${derived.distinctPayeeStrings} re-derived from the rows`,
    );
  }
  if (derived.caseOnlyDuplicates !== summary.caseOnlyDuplicates) {
    throw new Error(
      `payee-sweep: ${summary.caseOnlyDuplicates} case-only duplicates published, ${derived.caseOnlyDuplicates} re-derived from the rows`,
    );
  }
  if (derived.zeroAddressStrings !== summary.zeroAddressStrings) {
    throw new Error(
      `payee-sweep: ${summary.zeroAddressStrings} zero-address strings published, ${derived.zeroAddressStrings} re-derived from the rows`,
    );
  }
  if (derived.rawCloses !== true) {
    throw new Error("payee-sweep: raw payee strings do not decompose into payees + case-only duplicates + zero address");
  }
  for (const [index, row] of rows.entries()) {
    const expected = payeeCountOf(row);
    if (!Number.isInteger(row?.payeeCount) || row.payeeCount !== expected) {
      throw new Error(
        `payee-sweep: row ${index} (${row?.host ?? "no host"}) publishes payeeCount ${row?.payeeCount}, ${expected} re-derived from the row`,
      );
    }
  }
  if (derived.closes !== true) {
    throw new Error("payee-sweep: payee hosts + no-address hosts do not close to the swept count");
  }
  if (summary.hostsWithPayTo > summary.hostsSwept) {
    throw new Error("payee-sweep: more payee hosts than swept hosts — the rows were counted twice");
  }
  return derived;
}
