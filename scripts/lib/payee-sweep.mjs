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
  /**
   * #1357 / R436: a host that gave no HTTP answer on the probe date is a dated fact, not a
   * property called "unreachable". The cause key is `no_answer`; the date travels in the summary's
   * `noAnswerOn` and in the row's failure line, so the count can never be read without its day.
   */
  NO_ANSWER: "no_answer",
  WRONG_STATE: "wrong_state",
});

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
      return NO_ADDRESS_CAUSES.NO_ANSWER;
    default:
      return NO_ADDRESS_CAUSES.WRONG_STATE;
  }
}

const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/**
 * Accept payability (#1742, R691). An accept used to be counted as a payee by its `payTo` alone; the
 * 12-19 sweep carries 189 non-Solana non-EVM accepts, 22 of them on 8 namespaces the x402 docs do not
 * list, 12 on spec-only chains, 101 with legacy (non-CAIP-2) network names (`base` 97, `base-sepolia` 2,
 * `polygon`, `arbitrum`), and a `urn:x402:…` payee that is a placeholder, not an address. Every accept is
 * classified: `network_kind` (caip2 / legacy-name / unknown) and `pay_to_kind` (address / urn / name /
 * none); a non-CAIP-2 network or a non-address payee is flagged, never silently dropped. A `0x`-prefixed
 * 64-hex Starknet/Sui payee is an `address`, but of shape `hex32` — never an EVM address (`evm20`).
 */
const CAIP2_SHAPE = /^[-a-z0-9]{3,8}:[-a-zA-Z0-9]{1,32}$/;
const LEGACY_NETWORK_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const EVM_ADDRESS_SHAPE = /^0x[0-9a-fA-F]{40}$/;
const HEX32_ADDRESS_SHAPE = /^0x[0-9a-fA-F]{64}$/;

export function networkKind(network) {
  const value = typeof network === "string" ? network.trim() : "";
  if (value === "") return "unknown";
  if (CAIP2_SHAPE.test(value)) return "caip2";
  if (LEGACY_NETWORK_NAME.test(value)) return "legacy-name";
  return "unknown";
}

/** The address shape: evm20 (a 20-byte EVM address), hex32 (Starknet/Sui 0x+64 hex — not EVM), or other-address. */
export function payToAddressShape(payTo) {
  const value = typeof payTo === "string" ? payTo.trim() : "";
  if (EVM_ADDRESS_SHAPE.test(value)) return "evm20";
  if (HEX32_ADDRESS_SHAPE.test(value)) return "hex32";
  if (/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(value)) return "other-address";
  if (/^[a-z0-9]{2,}1[0-9a-z]{20,}$/i.test(value)) return "other-address";
  if (/^[A-Z2-7]{58}$/.test(value)) return "other-address";
  if (/^0x[0-9a-fA-F]{40,}$/.test(value)) return "other-address";
  return null;
}

export function payToKind(payTo) {
  const value = typeof payTo === "string" ? payTo.trim() : "";
  if (value === "") return "none";
  if (/^urn:/i.test(value)) return "urn";
  if (payToAddressShape(value) !== null) return "address";
  return "name";
}

/** One accept's payability classification. `flagged` marks a legacy/unknown network or a non-address payee. */
export function classifyAcceptPayability(accept) {
  const network_kind = networkKind(accept?.network);
  const pay_to_kind = payToKind(accept?.payTo);
  const address_shape = pay_to_kind === "address" ? payToAddressShape(accept?.payTo) : null;
  return {
    network_kind,
    pay_to_kind,
    address_shape,
    flagged: pay_to_kind !== "address" || network_kind !== "caip2",
  };
}

/**
 * The 12-19 host sweep's accept payability, measured 2026-12-20 (R691). Recorded in the summary beside
 * this artefact's own classification so the 12-19 numbers travel with the sweep that quotes them. The
 * 101 legacy-named accepts are `base` 97 + `base-sepolia` 2 + `polygon` 1 + `arbitrum` 1; the `stripe`
 * name (1) and the bare `solana` name (13) are named separately, never folded into the 101.
 */
export const ACCEPT_PAYABILITY_12_19 = Object.freeze({
  measuredAt: "2026-12-20",
  source: "docs/research/r691-unlisted-chains-2026-12-20.json",
  sweep: "docs/state/host-sweep-2026-12-19.json",
  accepts: 189,
  unlistedNamespace: 22,
  specOnly: 12,
  legacyNamed: 101,
  legacyNames: Object.freeze({ base: 97, "base-sepolia": 2, polygon: 1, arbitrum: 1 }),
  legacyNamedOther: Object.freeze({ stripe: 1, solana: 13 }),
  unlistedNamespaces: Object.freeze({
    "aws:base": 3,
    "icp:1": 10,
    "mvx:1": 1,
    "nano:mainnet": 1,
    "bsv:mainnet": 1,
    "stacks:1": 3,
    "zcash:mainnet": 1,
    "multiversx:1": 1,
    "kadena:mainnet01": 1,
  }),
  specOnlyChains: Object.freeze({ "starknet:SN_MAIN": 9, "sui:mainnet": 2, lnbtc: 1 }),
});

/** Count the accept classes across the rows that carry accepts (never typed beside them). */
export function summariseAcceptKinds(rows) {
  const networkKinds = {};
  const payToKinds = {};
  const addressShapes = {};
  let accepts = 0;
  let flagged = 0;
  for (const row of Array.isArray(rows) ? rows : []) {
    for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) {
      accepts += 1;
      increment(networkKinds, accept.network_kind ?? networkKind(accept.network));
      increment(payToKinds, accept.pay_to_kind ?? payToKind(accept.payTo));
      if (accept.address_shape) increment(addressShapes, accept.address_shape);
      if (accept.flagged === true || (accept.flagged === undefined && classifyAcceptPayability(accept).flagged)) flagged += 1;
    }
  }
  return { accepts, flagged, networkKinds, payToKinds, addressShapes };
}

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
      const rawCause = row.noAddressCause ?? noAddressCauseOf(row);
      /** #1357: a legacy row's `unreachable` cause becomes the dated `no_answer` cause. */
      increment(noAddressCause, rawCause === "unreachable" ? NO_ADDRESS_CAUSES.NO_ANSWER : rawCause);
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
  /**
   * #1357: the no-address cause table must re-derive too, and the count of hosts that gave no HTTP
   * answer is labelled with its date — a bare `unreachable` key is refused.
   */
  if (summary.noAddressCause === null || typeof summary.noAddressCause !== "object") {
    throw new Error("payee-sweep: the summary has no noAddressCause table");
  }
  if (Object.hasOwn(summary.noAddressCause, "unreachable")) {
    throw new Error("payee-sweep: a bare `unreachable` count is refused — label it `no_answer` with `noAnswerOn`");
  }
  const derivedCauses = Object.entries(derived.noAddressCause).sort(([a], [b]) => a.localeCompare(b));
  const publishedCauses = Object.entries(summary.noAddressCause).filter(([, value]) => value > 0).sort(([a], [b]) => a.localeCompare(b));
  if (JSON.stringify(derivedCauses) !== JSON.stringify(publishedCauses)) {
    throw new Error(
      `payee-sweep: noAddressCause published ${JSON.stringify(summary.noAddressCause)}, re-derived ${JSON.stringify(derived.noAddressCause)}`,
    );
  }
  const expectedNoAnswerOn = record.reprobe?.on ?? record.sweepDate;
  if (expectedNoAnswerOn !== undefined && summary.noAnswerOn !== expectedNoAnswerOn) {
    throw new Error(`payee-sweep: summary.noAnswerOn is ${String(summary.noAnswerOn)}, expected ${String(expectedNoAnswerOn)}`);
  }
  if (summary.noAnswerLabel !== undefined && summary.noAnswerLabel !== `no answer on ${summary.noAnswerOn}`) {
    throw new Error(`payee-sweep: summary.noAnswerLabel ${JSON.stringify(summary.noAnswerLabel)} does not match noAnswerOn ${JSON.stringify(summary.noAnswerOn)}`);
  }
  if (record.reprobe !== undefined) {
    const reprobe = record.reprobe;
    if (!reprobe || typeof reprobe !== "object" || !/^\d{4}-\d{2}-\d{2}$/.test(String(reprobe.on))) {
      throw new Error("payee-sweep: a reprobe record must carry its `on` date");
    }
    const reprobed = rows.filter((row) => row?.reprobedOn === reprobe.on);
    const answered = reprobed.filter((row) => Number.isInteger(row?.status)).length;
    const noAnswer = reprobed.length - answered;
    if (reprobe.rowsProbed !== reprobed.length || reprobe.answered !== answered || reprobe.noAnswer !== noAnswer) {
      throw new Error(
        `payee-sweep: reprobe says ${reprobe.rowsProbed} probed / ${reprobe.answered} answered / ${reprobe.noAnswer} no answer, ` +
          `the rows carry ${reprobed.length} / ${answered} / ${noAnswer}`,
      );
    }
    const rate = reprobed.length === 0 ? 0 : answered / reprobed.length;
    if (typeof reprobe.answerRate !== "number" || Math.abs(reprobe.answerRate - rate) > 1e-12) {
      throw new Error(`payee-sweep: reprobe answerRate ${String(reprobe.answerRate)} does not re-derive from ${answered}/${reprobed.length}`);
    }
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
  /**
   * #1742 (R691): when rows carry `accepts`, every accept's payability class must re-derive from its
   * network and payTo, and the summary must carry the same counts. The recorded 12-19 block must match.
   */
  const acceptsPresent = rows.some((row) => Array.isArray(row?.accepts) && row.accepts.length > 0);
  if (acceptsPresent) {
    for (const row of rows) {
      for (const accept of Array.isArray(row?.accepts) ? row.accepts : []) {
        const expected = classifyAcceptPayability(accept);
        for (const key of ["network_kind", "pay_to_kind", "flagged"]) {
          if (accept[key] !== expected[key]) {
            throw new Error(
              `payee-sweep: accept ${String(accept.payTo)} on ${row?.host ?? "no host"} has ${key} ${String(accept[key])}, re-derived ${String(expected[key])}`,
            );
          }
        }
        if (accept.address_shape !== expected.address_shape) {
          throw new Error(`payee-sweep: accept ${String(accept.payTo)} has address_shape ${String(accept.address_shape)}, re-derived ${String(expected.address_shape)}`);
        }
      }
    }
    if (JSON.stringify(summary.acceptKinds ?? null) !== JSON.stringify(summariseAcceptKinds(rows))) {
      throw new Error("payee-sweep: summary.acceptKinds does not re-derive from the rows' accepts");
    }
  }
  if (summary.acceptPayability12_19 !== undefined) {
    if (JSON.stringify(summary.acceptPayability12_19) !== JSON.stringify(ACCEPT_PAYABILITY_12_19)) {
      throw new Error("payee-sweep: summary.acceptPayability12_19 does not match the recorded 12-19 measurement (R691)");
    }
  }
  return derived;
}
