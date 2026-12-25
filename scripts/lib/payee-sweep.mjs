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
 *   - a **payee is an address**, normalised to lower case for EVM-40 and kept as published for
 *     non-EVM, and only a non-empty, non-zero address counts. The zero address is where a seller
 *     writes "I take payments nowhere", so it is a `no address` host, never a seller (R146).
 *   - the payee set is the **union of `accepts[].payTo` and the top-level `payTo`** (#1749 / R694):
 *     a row with `accepts: []` can still publish its payee at the top level, so counting `accepts`
 *     alone undercounts the market.
 *   - a host with **no readable `payTo`** is counted in the `no address` line with its cause, and
 *     is never added to the payee count. `hostsWithPayTo + noAddress === hostsSwept` must close.
 *   - the **sample size is a field**, not a sentence: `hostsSwept` and the full population travel
 *     together so a partial sweep cannot be read as complete.
 *
 * Pure and offline: `scripts/sweep-payees.mjs` owns the network, and the page/test read the
 * committed artefact through these functions.
 */

/**
 * A "no payee" a seller can still publish, on either chain:
 *   - the EVM zero address, `0x000…0000`;
 *   - the Solana all-ones address, `111…111` (32 ones) — the system program, and what a
 *     Solana challenge names when it has no payee.
 * The strings are lower-cased before the test, so this is the lower-case form only.
 */
export const ZERO_ADDRESS = /^(0x0{40}|1{32})$/;

/** An EVM-40 address in any casing: the only payee form whose case is presentation, not identity. */
export const EVM_ADDRESS = /^0x[0-9a-f]{40}$/i;

/**
 * Well-known Solana program and mint addresses. They are never payees: a challenge that
 * publishes one names a program or a token, not a wallet that can receive a transfer, so
 * counting it would invent a seller. Keys are the lower-case base58 form, because
 * `normalisePayee` lower-cases before it looks.
 *
 * The list is deliberately small and named: the system program is here for completeness
 * even though `ZERO_ADDRESS` catches it first.
 */
export const SOLANA_PROGRAM_OR_MINT_IDS = Object.freeze({
  systemProgram: "11111111111111111111111111111111",
  computeBudget: "ComputeBudget111111111111111111111111111111",
  tokenProgram: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  token2022: "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  associatedTokenAccount: "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  bpfLoaderUpgradeable: "BPFLoaderUpgradeab1e11111111111111111111111",
  rentSysvar: "SysvarRent111111111111111111111111111111111",
  voteProgram: "Vote111111111111111111111111111111111111111",
  stakeProgram: "Stake11111111111111111111111111111111111111",
  metaplexMetadata: "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  wrappedSolMint: "So11111111111111111111111111111111111111112",
  usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  usdtMint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
});

/** The lower-case set the classifier tests against; the named record above is the readable form. */
const PROGRAM_OR_MINT = new Set(Object.values(SOLANA_PROGRAM_OR_MINT_IDS).map((value) => value.toLowerCase()));

/**
 * Why a published string is not a payee, or null when it is one. The zero address is
 * checked first: `111…111` is both the Solana all-ones address and a program ID, and it is
 * reported as `zero_address` so one string has one cause.
 */
export function nonPayeeCauseOf(value) {
  if (typeof value !== "string") return null;
  const address = value.trim().toLowerCase();
  if (address === "") return null;
  if (ZERO_ADDRESS.test(address)) return NO_ADDRESS_CAUSES.ZERO_ADDRESS;
  if (PROGRAM_OR_MINT.has(address)) return NO_ADDRESS_CAUSES.PROGRAM_OR_MINT;
  return null;
}

/**
 * The one statement of how the published payee count is measured. It travels into the artefact so a
 * reader never has to guess whether a checksum address and its lower-case form were two sellers.
 *
 * Method (#1749 / R694): a payee is a `payTo` string the challenge published, either in an
 * `accepts[]` entry or at the top level of the challenge. The two are a union, not alternatives:
 * rows that answer 402 with `accepts: []` still carry a top-level `payTo`, and counting only
 * `accepts` undercounts. Each string is trimmed; EVM-40 casing is normalised to lower case (checksum
 * casing is presentation, not identity), while non-EVM addresses keep their published case. The raw
 * strings are counted as published and stored beside the distinct-address count; their difference is
 * EVM case-only duplicates plus the zero address and known Solana program/mint IDs, which are not payees.
 */
export const PAYEE_COUNT_METHOD =
  "Distinct payees are case-normalised and are the union of accepts[].payTo and the top-level payTo: every payTo " +
  "string in the sweep's own rows is trimmed, EVM-40 addresses are lower-cased so a checksum address and its " +
  "lower-case form are one payee, and non-EVM addresses keep their published case. The union addition is reported " +
  "as payToOnly. Raw payee strings are counted as published and reported beside the distinct-address count; the " +
  "difference is case-only duplicates plus the non-payees: the zero address (EVM 0x000…0000 or Solana 111…111) and the " +
  "known Solana program/mint IDs, neither of which is a wallet that can receive a payment.";

/** The causes a host can land in `no address`. Named, because they need different fixes. */
export const NO_ADDRESS_CAUSES = Object.freeze({
  ZERO_ADDRESS: "zero_address",
  /**
   * #1727: the challenge published a known Solana program or mint ID. It is an address but
   * not a payee, so the host lands in the no-address line with this cause rather than
   * becoming a seller.
   */
  PROGRAM_OR_MINT: "program_or_mint",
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
 * empty, a non-string, the zero address (EVM or Solana) or a known Solana program/mint ID.
 * Never a placeholder, never "unknown".
 */
export function normalisePayee(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  /** EVM-40 casing is presentation; a non-EVM address (Solana, Stellar, …) is case-preserved. */
  const address = EVM_ADDRESS.test(trimmed) ? trimmed.toLowerCase() : trimmed;
  if (nonPayeeCauseOf(address) !== null) return null;
  return address;
}

/** The address form used for the raw-string audit: zero included, EVM-40 lower-cased, else as published. */
function normaliseRawPayee(value) {
  const trimmed = value.trim();
  return EVM_ADDRESS.test(trimmed) ? trimmed.toLowerCase() : trimmed;
}

/** Is this payee an EVM-40 address? The split the sweep summary publishes beside the union. */
export function isEvmPayee(address) {
  return EVM_ADDRESS.test(String(address ?? ""));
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
 * The addresses a row publishes in its `accepts[]` (or, for a pre-#1749 probe artefact row, in its
 * stored `payees`, which were derived from `accepts[]`). The accepts-only helper
 * `payeesOfAccepts` deliberately still misses a top-level `payTo`; this keeps the accepts-only
 * reading available for the `payToOnly` comparison.
 */
export function acceptsPayeesOfRow(row) {
  const found = new Set(payeesOfAccepts(row?.accepts ?? []));
  const stored = Array.isArray(row?.acceptsPayees) ? row.acceptsPayees : Array.isArray(row?.payees) ? row.payees : [];
  for (const value of stored) {
    const payee = normalisePayee(value);
    if (payee !== null) found.add(payee);
  }
  return [...found];
}

/**
 * The distinct payees one swept row advertises: `accepts[].payTo` ∪ the top-level `payTo` (#1749).
 * The artefact stores them in `payees`; a fixture may pass `accepts` instead. This is the row-level
 * half of the published count: the column is derived from the row, never typed beside it.
 */
export function rowPayees(row) {
  const found = new Set(acceptsPayeesOfRow(row));
  const topLevel = normalisePayee(row?.payTo);
  if (topLevel !== null) found.add(topLevel);
  return [...found];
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
  const hasPayToAll =
    Array.isArray(row?.payToAll) && row.payToAll.some((value) => typeof value === "string" && value.trim() !== "");
  let raw = [];
  if (hasPayToAll) raw = [...row.payToAll];
  else if (Array.isArray(row?.payees)) raw = [...row.payees];
  else raw = (Array.isArray(row?.accepts) ? row.accepts : []).map((accept) => accept?.payTo);
  const trimmed = raw.filter((value) => typeof value === "string").map((value) => value.trim()).filter((value) => value !== "");
  /**
   * #1749: the top-level `payTo` is a published payee too, not only an `accepts[]` entry. A probe
   * row's `payToAll` already records it verbatim; for a fixture without that list, add the stored
   * `payTo` when no raw string already normalises to it.
   */
  if (!hasPayToAll && typeof row?.payTo === "string" && row.payTo.trim() !== "") {
    const normalised = new Set(trimmed.map(normaliseRawPayee));
    if (!normalised.has(normaliseRawPayee(row.payTo))) trimmed.push(row.payTo.trim());
  }
  if (trimmed.length === 0 && Array.isArray(row?.payees)) {
    return row.payees.filter((value) => typeof value === "string").map((value) => value.trim()).filter(Boolean);
  }
  return trimmed;
}

/** Why a host with no payee landed there — the probe's own class, never a guess. */
export function noAddressCauseOf(row) {
  /**
   * A row that published addresses but no countable payee names the reason: the zero address
   * first (one string, one cause), then a known Solana program/mint ID.
   */
  if (Array.isArray(row?.payToAll)) {
    const causes = new Set(row.payToAll.map(nonPayeeCauseOf).filter((cause) => cause !== null));
    if (causes.has(NO_ADDRESS_CAUSES.ZERO_ADDRESS)) return NO_ADDRESS_CAUSES.ZERO_ADDRESS;
    if (causes.has(NO_ADDRESS_CAUSES.PROGRAM_OR_MINT)) return NO_ADDRESS_CAUSES.PROGRAM_OR_MINT;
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
 * list, 12 on spec-only chains, 101 with legacy (non-CAIP-2) network names (`base` 97, `base-sepolia`
 * 2, `polygon`, `arbitrum`), and a `urn:x402:…` payee that is a placeholder, not an address. Every
 * accept is classified: `network_kind` (caip2 / legacy-name / unknown) and `pay_to_kind` (address /
 * urn / name / none); a non-CAIP-2 network or a non-address payee is flagged, never silently dropped.
 * A `0x`-prefixed 64-hex Starknet/Sui payee is an `address`, but of shape `hex32` — never an EVM
 * address (`evm20`).
 */
const CAIP2_SHAPE = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/;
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

/**
 * The address shape: evm20 (a 20-byte EVM address), hex32 (Starknet/Sui 0x+64 hex — not EVM), or
 * other-address (a recognised non-EVM address: Solana/XRP base58, bech32, Stellar/Algorand base32,
 * Nano, or another long 0x hex). Null when the string is not an address shape at all.
 */
export function payToAddressShape(payTo) {
  const value = typeof payTo === "string" ? payTo.trim() : "";
  if (EVM_ADDRESS_SHAPE.test(value)) return "evm20";
  if (HEX32_ADDRESS_SHAPE.test(value)) return "hex32";
  if (/^[1-9A-HJ-NP-Za-km-z]{32,64}$/.test(value)) return "other-address";
  if (/^[a-z0-9]{2,}1[0-9a-z]{20,}$/i.test(value)) return "other-address";
  if (/^[A-Z2-7]{55,60}={0,2}$/.test(value)) return "other-address";
  if (/^nano_[0-9a-z]{60}$/i.test(value)) return "other-address";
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
      /** Real rows carry raw `network` / `payTo`; a fixture may pass an already-classified accept. */
      const classified =
        accept && (Object.hasOwn(accept, "network") || Object.hasOwn(accept, "payTo"))
          ? classifyAcceptPayability(accept)
          : {
              network_kind: accept?.network_kind ?? "unknown",
              pay_to_kind: accept?.pay_to_kind ?? "none",
              address_shape: accept?.address_shape ?? null,
              flagged: accept?.flagged === true,
            };
      increment(networkKinds, classified.network_kind);
      increment(payToKinds, classified.pay_to_kind);
      if (classified.address_shape) increment(addressShapes, classified.address_shape);
      if (classified.flagged) flagged += 1;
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
  const acceptsPayees = new Set();
  const topLevelPayees = new Set();
  const rawPayeeStrings = new Set();
  const normalisedRawPayeeStrings = new Set();
  const noAddressCause = Object.create(null);
  let hostsWithPayTo = 0;
  let hostsSwept = 0;

  for (const row of swept) {
    if (!row || typeof row !== "object" || typeof row.host !== "string") continue;
    hostsSwept += 1;
    /** The artefact stores the addresses themselves (`payees`); a fixture may pass `accepts` instead. */
    const payees = rowPayees(row);
    for (const payee of acceptsPayeesOfRow(row)) acceptsPayees.add(payee);
    const topLevel = normalisePayee(row?.payTo);
    if (topLevel !== null) topLevelPayees.add(topLevel);
    for (const raw of rowRawPayeeStrings(row)) {
      rawPayeeStrings.add(raw);
      normalisedRawPayeeStrings.add(normaliseRawPayee(raw));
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
   * #1749 / R694: `payToOnly` is the union addition — a distinct payee that appears as the row's
   * top-level `payTo` but never in any `accepts[]` anywhere. It is the count that was missing while
   * the sweep read only `accepts`.
   */
  const payToOnlyPayees = [...topLevelPayees].filter((payee) => !acceptsPayees.has(payee));
  const payToOnly = payToOnlyPayees.length;
  const payToOnlyEvm = payToOnlyPayees.filter(isEvmPayee).length;
  const payToOnlyNonEvm = payToOnly - payToOnlyEvm;
  const evmPayees = [...addressHosts.keys()].filter(isEvmPayee).length;

  /**
   * The raw-vs-normalised audit (#943). `distinctPayeeStrings` is what the rows literally published;
   * `distinctPayees` is the normalised address count. Their difference decomposes into EVM case-only
   * duplicates and the non-payees (zero address and known Solana program/mint IDs), never a silent adjustment.
   */
  const distinctPayeeStrings = rawPayeeStrings.size;
  const caseOnlyDuplicates = distinctPayeeStrings - normalisedRawPayeeStrings.size;
  const zeroAddressStrings = [...normalisedRawPayeeStrings].filter((value) => nonPayeeCauseOf(value) === NO_ADDRESS_CAUSES.ZERO_ADDRESS).length;
  /** #1727: known Solana program/mint IDs are published addresses that are not payees. */
  const programOrMintStrings = [...normalisedRawPayeeStrings].filter((value) => nonPayeeCauseOf(value) === NO_ADDRESS_CAUSES.PROGRAM_OR_MINT).length;

  return {
    hostsSwept,
    hostsWithPayTo,
    distinctPayees,
    /** The EVM-40 / not-EVM-40 split of `distinctPayees` (#1749). */
    evmPayees,
    nonEvmPayees: distinctPayees - evmPayees,
    /** Distinct payees that appear only as a top-level `payTo`, never in `accepts[]`. */
    payToOnly,
    payToOnlyEvm,
    payToOnlyNonEvm,
    /** Raw payee strings exactly as published, before case normalisation. */
    distinctPayeeStrings,
    /** Addresses that appeared more than once only because EVM checksum casing differs. */
    caseOnlyDuplicates,
    /** The zero address (EVM or Solana) in raw form: published, but not a payee. */
    zeroAddressStrings,
    /** Known Solana program/mint IDs in raw form: published, but not payees. */
    programOrMintStrings,
    /** The raw count must decompose into the payees, the case-only duplicates and the non-payees. */
    rawCloses: distinctPayees + caseOnlyDuplicates + zeroAddressStrings + programOrMintStrings === distinctPayeeStrings,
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
  /**
   * #1749 / R694: the union addition and its EVM split are published figures too. A count that
   * stops being derived from the rows — or a `payToOnly` typed beside the union — is red.
   */
  for (const field of ["evmPayees", "nonEvmPayees", "payToOnly", "payToOnlyEvm", "payToOnlyNonEvm"]) {
    if (derived[field] !== summary[field]) {
      throw new Error(`payee-sweep: ${summary[field]} ${field} published, ${derived[field]} re-derived from the rows`);
    }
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
  if (derived.programOrMintStrings !== summary.programOrMintStrings) {
    throw new Error(
      `payee-sweep: ${summary.programOrMintStrings} Solana program/mint strings published, ${derived.programOrMintStrings} re-derived from the rows`,
    );
  }
  if (derived.rawCloses !== true) {
    throw new Error("payee-sweep: raw payee strings do not decompose into payees + case-only duplicates + zero address + Solana program/mint IDs");
  }
  /**
   * #1727: a program or mint ID is not a seller. If one is in the payee count, the rows and the
   * summary disagree about what an address is, and the count is refused rather than published.
   */
  for (const payee of derived.payees) {
    if (nonPayeeCauseOf(payee.address) !== null) {
      throw new Error(`payee-sweep: ${payee.address} is a ${nonPayeeCauseOf(payee.address)}, not a payee`);
    }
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
