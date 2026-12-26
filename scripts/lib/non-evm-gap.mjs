/**
 * #1578 — the non-EVM payee gap, labelled instead of collected.
 *
 * The 2026-12-16 clean pass carries 107 payees that are not Base-EVM: 106 Solana base58 keys and
 * one Stellar `G…` key, spread over 127 hosts. The Base-EVM collector reads the EVM payee on those
 * hosts; it has no Solana or Stellar reader in this store snapshot, so the non-EVM addresses are
 * recorded as `skipped_non_evm` with their chain split rather than dropped or called "no payee".
 *
 * Two facts travel together and neither may be dropped:
 *
 *   1. **107 non-EVM addresses on 127 hosts.** A host is not its address: several non-EVM payees
 *      share a host and several hosts share a payee, so a reader who counts addresses as sellers
 *      undercounts the hosts and one who counts hosts as addresses overcounts the payees.
 *   2. **The hosts also speak EVM.** The 2026-12-17 sample of 20 hosts found 19 also advertising an
 *      `eip155:` payee (only sol.blockrun.ai answered Solana alone); the 2026-12-25 full read of all
 *      127 found 69 of the 122 that answered also advertising an EVM payee. So the non-EVM address
 *      is an additional accept, not the host's only payment surface, and a second collector is not
 *      what covers the hosts.
 *
 * The trap this module exists to avoid: "the collector covers Solana" is false (no Solana row is in
 * the store), and "107 sellers have no payee" is false (they have a non-EVM payee on a host that
 * usually also takes EVM). The gap is labelled, not collected, and the page says exactly that.
 */

/** The label the store uses for a non-EVM payee the Base-EVM collector does not read. */
export const NON_EVM_LABEL = "skipped_non_evm";

/** Stellar keys are `G` plus 55 base32 characters; Solana keys are base58, 32–44 characters. */
export const STELLAR_ADDRESS_RE = /^G[A-Z2-7]{55}$/;
export const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** EVM payees are the `0x` + 40 hex shape the Base collector reads. */
export const EVM_ADDRESS_RE = /^0x[0-9a-f]{40}$/i;

/**
 * The chain of a non-EVM payee by shape, or null when it is neither Solana nor Stellar.
 * Stellar is tested first: its `G…` alphabet is a subset of base58's.
 */
export function nonEvmChainOf(address) {
  const raw = String(address ?? "").trim();
  if (STELLAR_ADDRESS_RE.test(raw)) return "stellar";
  if (SOLANA_ADDRESS_RE.test(raw)) return "solana";
  return null;
}

/**
 * Read the non-EVM side of one clean pass: the distinct non-EVM payees, their chain split, the
 * hosts they appear on and the payee-to-host pairs.
 *
 * Only `status === 402` rows with a payee count, exactly as `derivePayeesFromCleanPass` reads the
 * set: a host that did not answer 402 did not advertise a payee to read.
 */
export function deriveNonEvmGap(sweep) {
  if (!sweep || typeof sweep !== "object" || !Array.isArray(sweep.rows)) {
    throw new Error("non-evm-gap: clean pass has no rows[] array");
  }
  const payeeHosts = new Map();
  let rows402 = 0;
  for (const row of sweep.rows) {
    if (Number(row?.status) !== 402) continue;
    const raw = String(row?.payTo ?? "").trim();
    if (!raw || EVM_ADDRESS_RE.test(raw)) continue;
    rows402 += 1;
    if (!payeeHosts.has(raw)) payeeHosts.set(raw, new Set());
    payeeHosts.get(raw).add(String(row.host));
  }
  const hosts = new Set();
  for (const set of payeeHosts.values()) for (const host of set) hosts.add(host);
  const chains = { solana: 0, stellar: 0, other: 0 };
  const other = [];
  for (const payee of payeeHosts.keys()) {
    const chain = nonEvmChainOf(payee);
    chains[chain ?? "other"] += 1;
    if (chain === null) other.push(payee);
  }
  return {
    payees: payeeHosts.size,
    chains,
    otherChainPayees: other,
    hosts: hosts.size,
    hostsSorted: [...hosts].sort(),
    rows402,
    payeeHostPairs: [...payeeHosts].map(([payee, set]) => ({ payee, chain: nonEvmChainOf(payee), hosts: [...set].sort() })),
  };
}

/** The one-line statement the page and the store both carry. */
export function nonEvmGapSentence(gap) {
  return (
    `${gap.payees} non-EVM payee${gap.payees === 1 ? "" : "s"} on ${gap.hosts} host${gap.hosts === 1 ? "" : "s"} ` +
    `(${gap.chains.solana} Solana, ${gap.chains.stellar} Stellar) are labelled ${NON_EVM_LABEL}, not collected.`
  );
}

/**
 * The committed record must re-derive from its own inputs and keep both facts. Returns the list of
 * problems, empty when the record is publishable.
 */
export function nonEvmGapProblems(record, derived) {
  const problems = [];
  if (!record || typeof record !== "object") return ["the non-EVM gap record is not an object"];
  if (record.label !== NON_EVM_LABEL) problems.push(`label is ${JSON.stringify(record.label)}, expected ${NON_EVM_LABEL}`);
  if (record.collected !== false) problems.push("collected must be false: the gap is labelled, not collected");
  if (record.payees !== derived.payees) problems.push(`payees ${record.payees} does not match the clean pass's ${derived.payees}`);
  if (record.hosts !== derived.hosts) problems.push(`hosts ${record.hosts} does not match the clean pass's ${derived.hosts}`);
  for (const chain of ["solana", "stellar"]) {
    if (record.chains?.[chain] !== derived.chains[chain]) {
      problems.push(`${chain} count ${record.chains?.[chain]} does not match the clean pass's ${derived.chains[chain]}`);
    }
  }
  if (derived.chains.other > 0) problems.push(`${derived.chains.other} non-EVM payee(s) are neither Solana nor Stellar`);
  if (!(record.hostsDate ?? "").match(/^\d{4}-\d{2}-\d{2}$/)) problems.push("the host count has no capture date");
  if (!(record.sample?.date ?? "").match(/^\d{4}-\d{2}-\d{2}$/)) problems.push("the 19-of-20 sample has no date");
  if (record.sample?.sampled !== 20 || record.sample?.alsoEvm !== 19 || record.sample?.onlyNonEvm !== 1) {
    problems.push("the recorded sample is not the 20-host read of 19 also-EVM + 1 non-EVM-only");
  }
  if (record.sample?.alsoEvm + record.sample?.onlyNonEvm !== record.sample?.sampled) {
    problems.push("the sample's also-EVM and non-EVM-only counts do not add up to its size");
  }
  return problems;
}
