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

/**
 * A "no payee" a seller can still publish, on either chain:
 *   - the EVM zero address, `0x000…0000`;
 *   - the Solana all-ones address, `111…111` (32 ones) — the system program, and what a
 *     Solana challenge names when it has no payee.
 * The strings are lower-cased before the test, so this is the lower-case form only.
 */
export const ZERO_ADDRESS = /^(0x0{40}|1{32})$/;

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
 * Method: a payee is the `payTo` string the challenge published. Each string is trimmed and lower-cased
 * (EVM checksum casing is presentation, not identity), so 1 checksum address and 1 lower-case address
 * are 1 payee. The raw strings are counted as published and stored beside the distinct-address count;
 * their difference is case-only duplicates plus the non-payees: the zero address (EVM or Solana) and
 * the known Solana program/mint IDs.
 */
export const PAYEE_COUNT_METHOD =
  "Distinct payees are case-normalised: every payTo string in the sweep's own rows is trimmed and lower-cased, " +
  "so an address published once in checksum casing and once in lower case is one payee, not two. " +
  "Raw payee strings are counted as published and reported beside the distinct-address count; the difference " +
  "is case-only duplicates plus the non-payees: the zero address (EVM 0x000…0000 or Solana 111…111) and the " +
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
  const address = value.trim().toLowerCase();
  if (address === "") return null;
  if (nonPayeeCauseOf(address) !== null) return null;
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
 * Chain and address type for a payee (#1737, R684).
 *
 * A non-EVM `payTo` used to be one bucket: the sweep had no chain field, so it could not tell a Solana
 * wallet from a mint or a program. The shape classifier below labels each non-EVM address with its chain
 * (solana / stellar / algorand / xrp / hedera / near / other); the Solana class comes from a batched
 * `getMultipleAccounts` read (`jsonParsed`), and a program, mint, token account or PDA is a `non_wallet`
 * — a payee that cannot receive a payment. A no-account address is unknown, not inactive: when it has
 * signature history it is explicitly not reported as inactive.
 */
export const SOLANA_ADDRESS_CLASSES = Object.freeze([
  "wallet",
  "no-account",
  "mint",
  "program",
  "token-account",
  "pda",
]);

export const SOLANA_SYSTEM_PROGRAM = "11111111111111111111111111111111";

const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Decode a base58 string to its bytes, or null when it is not base58. Used only to test the Solana shape. */
export function decodeBase58(value) {
  if (typeof value !== "string" || value.length === 0 || !/^[1-9A-HJ-NP-Za-km-z]+$/.test(value)) return null;
  let big = 0n;
  for (const character of value) big = big * 58n + BigInt(BASE58_ALPHABET.indexOf(character));
  let hex = big === 0n ? "" : big.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  let leadingZeros = 0;
  for (const character of value) {
    if (character !== "1") break;
    leadingZeros += 1;
  }
  return Buffer.concat([Buffer.alloc(leadingZeros), Buffer.from(hex, "hex")]);
}

/** The chain a payee address belongs to, from its shape alone. Never guesses beyond the documented forms. */
export function chainOfPayee(address) {
  const value = String(address ?? "").trim();
  if (value === "") return "other";
  if (/^0x[0-9a-fA-F]{40}$/.test(value)) return "evm";
  if (/^G[A-Z2-7]{55}$/.test(value)) return "stellar";
  if (/^[A-Z2-7]{58}$/.test(value)) return "algorand";
  if (/^r[1-9A-HJ-NP-Za-km-z]{33}$/.test(value)) return "xrp";
  if (/^\d+\.\d+\.\d+$/.test(value)) return "hedera";
  if (/^[a-z0-9._-]+\.near$/.test(value)) return "near";
  const bytes = decodeBase58(value);
  if (bytes !== null && bytes.length === 32) return "solana";
  return "other";
}

/**
 * The Solana address class from one `getMultipleAccounts` (`jsonParsed`) entry: null is `no-account`,
 * an executable account is a `program`, a parsed mint or token account is `mint` / `token-account`, a
 * System-Program-owned account is a `wallet`, and any other program-owned account is a `pda` (a
 * program-derived address account).
 */
export function solanaAddressClassFromAccount(account) {
  if (account === null || account === undefined) return "no-account";
  if (typeof account !== "object") return "no-account";
  const owner = String(account.owner ?? "");
  const parsed = account.data && typeof account.data === "object" ? account.data.parsed : null;
  if (account.executable === true) return "program";
  if (parsed && parsed.type === "mint") return "mint";
  if (parsed && parsed.type === "account") return "token-account";
  if (owner === SOLANA_SYSTEM_PROGRAM) return "wallet";
  return "pda";
}

/** A mint, program, token account or PDA cannot receive a payment — it is not a wallet. */
export function isNonWalletSolanaClass(addressClass) {
  return addressClass === "mint" || addressClass === "program" || addressClass === "token-account" || addressClass === "pda";
}

/** One payee's type record: the chain always, and the address class + non_wallet flag for Solana. */
export function payeeTypeOf(address, solanaAccount) {
  const chain = chainOfPayee(address);
  if (chain !== "solana") return { address, chain };
  const addressClass = solanaAddressClassFromAccount(solanaAccount);
  const nonWallet = isNonWalletSolanaClass(addressClass);
  /** `non_wallet` is the published flag; `nonWallet` is kept as the JS camel-case alias. */
  return { address, chain, addressClass, non_wallet: nonWallet, nonWallet };
}

/**
 * A no-account or bare wallet with no signature history is inactive; unknown history is never called
 * inactive, and a mint/program/token account/PDA is not a payee at all rather than an inactive one.
 */
export function solanaPayeeInactive(type) {
  if (!type || type.chain !== "solana") return false;
  if (type.addressClass !== "wallet" && type.addressClass !== "no-account") return false;
  return type.hasSignatureHistory === false;
}

/** Every distinct payee across the swept rows (sorted, normalised). */
export function distinctPayeesOfRows(rows) {
  const found = new Set();
  for (const row of Array.isArray(rows) ? rows : []) for (const payee of rowPayees(row)) found.add(payee);
  return [...found].sort();
}

/**
 * The 12-19 host sweep's non-EVM breakdown, measured 2026-12-20 (R684). Recorded in the summary beside
 * this artefact's own classification so the 12-19 numbers travel with the sweep that quotes them.
 */
export const SWEEP_NON_EVM_12_19 = Object.freeze({
  measuredAt: "2026-12-20",
  source: "docs/research/r684-non-evm-address-types-2026-12-20.json",
  sweep: "docs/state/host-sweep-2026-12-19.json",
  distinctNonEvm: 610,
  solana: Object.freeze({
    valid32Byte: 536,
    wallet: 282,
    noAccount: 254,
    nonWallet: 0,
    non_wallet: 0,
    mint: 0,
    program: 0,
    tokenAccount: 0,
    pda: 0,
    noAccountWithSignatureHistory: 12,
    noAccountWithSignatureHistorySampled: 12,
  }),
  otherChains: Object.freeze({ stellar: 11, algorand: 21, xrp: 25, hedera: 3, near: 2, other: 12 }),
});

/** Count the payee types: per chain for non-EVM, per Solana class, and the non-wallet total. */
export function summarisePayeeTypes(records) {
  const list = Array.isArray(records) ? records : [];
  const byChain = {};
  const solanaByClass = { wallet: 0, "no-account": 0, mint: 0, program: 0, "token-account": 0, pda: 0 };
  let nonWallet = 0;
  let inactive = 0;
  let noAccountWithSignatureHistory = 0;
  let solana = 0;
  for (const record of list) {
    if (!record || typeof record.address !== "string") continue;
    increment(byChain, record.chain);
    if (record.chain !== "solana") continue;
    solana += 1;
    if (record.addressClass && Object.hasOwn(solanaByClass, record.addressClass)) {
      solanaByClass[record.addressClass] += 1;
    }
    if (record.non_wallet === true || record.nonWallet === true) nonWallet += 1;
    if (record.addressClass === "no-account" && record.hasSignatureHistory === true) noAccountWithSignatureHistory += 1;
    if (record.inactive === true) inactive += 1;
  }
  return {
    total: list.length,
    solana: { total: solana, byClass: solanaByClass, nonWallet, non_wallet: nonWallet, noAccountWithSignatureHistory, inactive },
    byChain,
  };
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
  const zeroAddressStrings = [...lowerPayeeStrings].filter((value) => nonPayeeCauseOf(value) === NO_ADDRESS_CAUSES.ZERO_ADDRESS).length;
  /** #1727: known Solana program/mint IDs are published addresses that are not payees. */
  const programOrMintStrings = [...lowerPayeeStrings].filter((value) => nonPayeeCauseOf(value) === NO_ADDRESS_CAUSES.PROGRAM_OR_MINT).length;

  return {
    hostsSwept,
    hostsWithPayTo,
    distinctPayees,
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
   * #1737 (R684): when the artefact carries payee types, they must cover every distinct non-EVM payee,
   * agree with the shape classifier, carry a valid Solana class, and the summary must re-derive from them.
   */
  if (record.payeeTypes !== undefined) {
    if (!Array.isArray(record.payeeTypes)) throw new Error("payee-sweep: payeeTypes is not an array");
    const nonEvm = distinctPayeesOfRows(rows).filter((address) => chainOfPayee(address) !== "evm");
    const typed = record.payeeTypes.map((entry) => (entry && typeof entry.address === "string" ? entry.address : null));
    if (typed.includes(null)) throw new Error("payee-sweep: a payeeTypes entry has no address");
    if (JSON.stringify(typed) !== JSON.stringify(nonEvm)) {
      throw new Error(
        `payee-sweep: payeeTypes covers ${typed.length} non-EVM payee(s), the rows carry ${nonEvm.length} distinct non-EVM payee(s)`,
      );
    }
    for (const entry of record.payeeTypes) {
      /** Solana base58 is case-sensitive: the shape test runs on the raw address the host published. */
      const rawAddress = typeof entry.rawAddress === "string" ? entry.rawAddress : entry.address;
      const chain = chainOfPayee(rawAddress);
      if (chain === "evm") throw new Error(`payee-sweep: payeeTypes lists the EVM address ${entry.address}`);
      if (entry.chain !== chain) {
        throw new Error(`payee-sweep: ${entry.address} is labelled ${String(entry.chain)}, its shape says ${chain}`);
      }
      if (chain !== "solana") {
        if (entry.addressClass !== undefined || entry.nonWallet !== undefined || entry.non_wallet !== undefined) {
          throw new Error(`payee-sweep: only a Solana payee carries an address class (${entry.address})`);
        }
        continue;
      }
      if (!SOLANA_ADDRESS_CLASSES.includes(entry.addressClass)) {
        throw new Error(`payee-sweep: Solana payee ${entry.address} has address class ${String(entry.addressClass)}`);
      }
      const expectedNonWallet = isNonWalletSolanaClass(entry.addressClass);
      if (entry.non_wallet !== undefined && entry.non_wallet !== expectedNonWallet) {
        throw new Error(`payee-sweep: Solana payee ${entry.address} non_wallet flag does not match its class ${entry.addressClass}`);
      }
      if (entry.nonWallet !== undefined && entry.nonWallet !== expectedNonWallet) {
        throw new Error(`payee-sweep: Solana payee ${entry.address} nonWallet flag does not match its class ${entry.addressClass}`);
      }
      if (entry.non_wallet === undefined && entry.nonWallet === undefined) {
        throw new Error(`payee-sweep: Solana payee ${entry.address} has no non_wallet flag`);
      }
      if (entry.addressClass !== "no-account" && entry.hasSignatureHistory !== undefined) {
        throw new Error(`payee-sweep: only a no-account payee carries hasSignatureHistory (${entry.address})`);
      }
      if (entry.addressClass === "no-account" && entry.hasSignatureHistory === true && entry.inactive === true) {
        throw new Error(`payee-sweep: no-account payee ${entry.address} has signature history but is reported inactive`);
      }
    }
    if (JSON.stringify(summary.payeeTypes ?? null) !== JSON.stringify(summarisePayeeTypes(record.payeeTypes))) {
      throw new Error("payee-sweep: summary.payeeTypes does not re-derive from payeeTypes");
    }
  }
  if (summary.nonEvmAddressTypes12_19 !== undefined) {
    if (JSON.stringify(summary.nonEvmAddressTypes12_19) !== JSON.stringify(SWEEP_NON_EVM_12_19)) {
      throw new Error("payee-sweep: summary.nonEvmAddressTypes12_19 does not match the recorded 12-19 measurement (R684)");
    }
  }
  return derived;
}
