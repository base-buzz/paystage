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

/**
 * The seller cluster rule (#1786): a seller is a connected component of payees that co-occur on a host.
 * One operator can publish several addresses (an EVM address and a Solana address on the same host);
 * counting addresses would count that operator twice. Conversely one address on many hosts is still
 * one seller. The rule travels into the artefact so the seller count is never read without it.
 */
export const SELLER_CLUSTER_RULE =
  "A seller is a co-occurrence cluster of payees: payees named on the same host are one seller, " +
  "transitively (connected components of the host-payee graph), so an operator's EVM and Solana addresses " +
  "on one host count as one seller, and one payee appearing on many hosts is still one seller. " +
  "Payees whose hosts never share an address stay separate sellers.";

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
  /** #1786: union-find over payees that co-occur on the same host. */
  const clusterParent = new Map();
  const clusterFind = (address) => {
    let root = address;
    while (clusterParent.get(root) !== root) root = clusterParent.get(root);
    let current = address;
    while (clusterParent.get(current) !== root) {
      const next = clusterParent.get(current);
      clusterParent.set(current, root);
      current = next;
    }
    return root;
  };
  const clusterUnion = (a, b) => {
    const rootA = clusterFind(a);
    const rootB = clusterFind(b);
    if (rootA !== rootB) clusterParent.set(rootA, rootB);
  };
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
      if (!clusterParent.has(payee)) clusterParent.set(payee, payee);
    }
    if (payees.length > 1) {
      for (const payee of payees.slice(1)) clusterUnion(payees[0], payee);
    }
  }

  const distinctPayees = addressHosts.size;
  /** #1786: one seller per connected component of co-occurring payees. */
  const sellers = new Set([...clusterParent.keys()].map((address) => clusterFind(address))).size;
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
    /** #1786: co-occurrence clusters of payees — one seller, even when it publishes several addresses. */
    sellers,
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

  if (typeof record.sellerClusterRule !== "string" || record.sellerClusterRule.trim() !== SELLER_CLUSTER_RULE) {
    throw new Error("payee-sweep: the artefact must carry the seller cluster rule (sellerClusterRule)");
  }

  const derived = derivePayeeSummary(rows);
  if (derived.distinctPayees !== summary.distinctPayees) {
    throw new Error(
      `payee-sweep: ${summary.distinctPayees} published payees, ${derived.distinctPayees} re-derived from the rows — a host is not a seller`,
    );
  }
  if (!Number.isInteger(summary.sellers) || summary.sellers !== derived.sellers) {
    throw new Error(
      `payee-sweep: ${summary.sellers} published sellers, ${derived.sellers} re-derived from co-occurrence clusters of the rows`,
    );
  }
  if (summary.sellers > summary.distinctPayees) {
    throw new Error("payee-sweep: more sellers than distinct payees — clustering cannot increase the count");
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
  return derived;
}
